-- Attendify: Row Level Security (RLS), Auth Triggers, Atomic RPCs, and Views

-- Helper functions (SECURITY DEFINER avoids recursive RLS evaluation)
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and status = 'active' limit 1;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active'
  );
$$;

create or replace function public.current_teacher_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select t.id
  from public.teachers t
  join public.profiles p on p.id = t.profile_id
  where t.profile_id = auth.uid()
    and p.role = 'teacher'
    and p.status = 'active'
    and t.approval_status = 'approved'
    and t.is_active = true
  limit 1;
$$;

create or replace function public.current_student_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select s.id
  from public.students s
  join public.profiles p on p.id = s.profile_id
  where s.profile_id = auth.uid()
    and p.role = 'student'
    and p.status = 'active'
    and s.verification_status = 'verified'
    and s.is_active = true
  limit 1;
$$;

-- Trigger: auto-create profile + pending teacher/student record when a user signs up via Supabase Auth
-- SECURITY: Users can NEVER self-assign 'admin' role via signup metadata.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_requested_role text;
  v_full_name text;
  v_existing_student_id uuid;
begin
  v_requested_role := coalesce(new.raw_user_meta_data->>'requested_role', 'student');
  if v_requested_role not in ('teacher', 'student') then
    v_requested_role := 'student';
  end if;

  v_full_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));

  insert into public.profiles (id, email, full_name, role, status)
  values (new.id, lower(new.email), v_full_name, v_requested_role, 'active')
  on conflict (id) do nothing;

  if v_requested_role = 'teacher' and (new.raw_user_meta_data->>'faculty_id') is not null then
    insert into public.teachers (profile_id, faculty_id, department_id, approval_status)
    values (
      new.id,
      trim(new.raw_user_meta_data->>'faculty_id'),
      (new.raw_user_meta_data->>'department_id')::uuid,
      'pending'
    )
    on conflict (profile_id) do nothing;

    -- Notify all admins about pending teacher approval
    insert into public.notifications (user_id, title, message, category, link)
    select p.id,
      'New Teacher Registration Pending',
      format('%s (%s) requested teacher access.', v_full_name, trim(new.raw_user_meta_data->>'faculty_id')),
      'approval',
      '/admin/teachers'
    from public.profiles p
    where p.role = 'admin' and p.status = 'active';

  elsif v_requested_role = 'student' and (new.raw_user_meta_data->>'prn_number') is not null then
    -- Link to existing admin-enrolled student record if PRN + Roll match and not yet claimed
    select id into v_existing_student_id
    from public.students
    where prn_number = trim(new.raw_user_meta_data->>'prn_number')
      and roll_number = trim(new.raw_user_meta_data->>'roll_number')
      and profile_id is null
    limit 1;

    if v_existing_student_id is not null then
      update public.students
      set profile_id = new.id,
          email = lower(new.email),
          full_name = v_full_name,
          verification_status = case
            when lower(email) = lower(new.email) then 'verified'
            else 'pending'
          end
      where id = v_existing_student_id;
    else
      insert into public.students (
        profile_id, full_name, email, roll_number, prn_number,
        course_id, academic_year_id, semester_id, division_id, verification_status
      )
      values (
        new.id,
        v_full_name,
        lower(new.email),
        trim(new.raw_user_meta_data->>'roll_number'),
        trim(new.raw_user_meta_data->>'prn_number'),
        (new.raw_user_meta_data->>'course_id')::uuid,
        (new.raw_user_meta_data->>'academic_year_id')::uuid,
        (new.raw_user_meta_data->>'semester_id')::uuid,
        (new.raw_user_meta_data->>'division_id')::uuid,
        'pending'
      )
      on conflict (email) do nothing;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Idempotent teacher registration RPC (used when immediate session is returned)
create or replace function public.register_teacher_profile(
  p_full_name text,
  p_faculty_id text,
  p_department_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.profiles (id, email, full_name, role, status)
  values (v_uid, lower(v_email), trim(p_full_name), 'teacher', 'active')
  on conflict (id) do update set full_name = excluded.full_name;

  insert into public.teachers (profile_id, faculty_id, department_id, approval_status)
  values (v_uid, trim(p_faculty_id), p_department_id, 'pending')
  on conflict (profile_id) do nothing;
end;
$$;

-- Idempotent student registration RPC
create or replace function public.register_student_profile(
  p_full_name text,
  p_roll_number text,
  p_prn_number text,
  p_course_id uuid,
  p_academic_year_id uuid,
  p_semester_id uuid,
  p_division_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_existing_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.profiles (id, email, full_name, role, status)
  values (v_uid, lower(v_email), trim(p_full_name), 'student', 'active')
  on conflict (id) do update set full_name = excluded.full_name;

  select id into v_existing_id
  from public.students
  where prn_number = trim(p_prn_number)
    and roll_number = trim(p_roll_number)
    and profile_id is null
  limit 1;

  if v_existing_id is not null then
    update public.students
    set profile_id = v_uid,
        full_name = trim(p_full_name),
        verification_status = case when lower(email) = lower(v_email) then 'verified' else 'pending' end
    where id = v_existing_id;
  else
    insert into public.students (
      profile_id, full_name, email, roll_number, prn_number,
      course_id, academic_year_id, semester_id, division_id, verification_status
    )
    values (
      v_uid, trim(p_full_name), lower(v_email), trim(p_roll_number), trim(p_prn_number),
      p_course_id, p_academic_year_id, p_semester_id, p_division_id, 'pending'
    )
    on conflict (prn_number) do nothing;
  end if;
end;
$$;

-- Atomic attendance submission RPC
create or replace function public.submit_attendance_atomic(
  p_subject_id uuid,
  p_division_id uuid,
  p_academic_year_id uuid,
  p_semester_id uuid,
  p_session_date date,
  p_time_slot_id uuid,
  p_lecture_type text,
  p_topic_covered text,
  p_records jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid;
  v_session_id uuid;
  v_rec jsonb;
  v_student_id uuid;
  v_status text;
  v_subject_name text;
  v_min_pct numeric;
begin
  v_teacher_id := public.current_teacher_id();
  if v_teacher_id is null and not public.is_admin() then
    raise exception 'Only approved active teachers can submit attendance';
  end if;

  if v_teacher_id is not null then
    if not exists (
      select 1 from public.teacher_subject_assignments
      where teacher_id = v_teacher_id
        and subject_id = p_subject_id
        and division_id = p_division_id
        and academic_year_id = p_academic_year_id
        and semester_id = p_semester_id
    ) then
      raise exception 'You are not assigned to this subject and division';
    end if;
  end if;

  if jsonb_array_length(p_records) = 0 then
    raise exception 'Attendance records cannot be empty';
  end if;

  -- Create session (unique constraint protects against duplicates)
  insert into public.attendance_sessions (
    teacher_id, subject_id, division_id, academic_year_id, semester_id,
    session_date, time_slot_id, lecture_type, topic_covered, submission_status
  )
  values (
    v_teacher_id, p_subject_id, p_division_id, p_academic_year_id, p_semester_id,
    p_session_date, p_time_slot_id, p_lecture_type, nullif(trim(p_topic_covered), ''), 'submitted'
  )
  returning id into v_session_id;

  -- Insert every student attendance record atomically
  for v_rec in select * from jsonb_array_elements(p_records)
  loop
    v_student_id := (v_rec->>'student_id')::uuid;
    v_status := v_rec->>'status';
    if v_status not in ('present', 'absent', 'late') then
      raise exception 'Invalid attendance status: %', v_status;
    end if;

    insert into public.attendance_records (session_id, student_id, status, remarks)
    values (v_session_id, v_student_id, v_status, nullif(trim(v_rec->>'remarks'), ''));
  end loop;

  select name into v_subject_name from public.subjects where id = p_subject_id;
  select coalesce(min_attendance_percentage, 75) into v_min_pct from public.institution_settings limit 1;

  -- Send in-app notifications to students who have profiles
  insert into public.notifications (user_id, title, message, category, link)
  select
    s.profile_id,
    case
      when ar.status = 'absent' then format('Marked Absent — %s', v_subject_name)
      else format('Attendance Recorded — %s', v_subject_name)
    end,
    format('Your attendance on %s was marked as %s.', to_char(p_session_date, 'DD Mon YYYY'), upper(ar.status)),
    case when ar.status = 'absent' then 'shortage' else 'attendance' end,
    '/student/history'
  from public.attendance_records ar
  join public.students s on s.id = ar.student_id
  where ar.session_id = v_session_id and s.profile_id is not null;

  -- Audit log
  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    coalesce(public.current_user_role(), 'teacher'),
    'ATTENDANCE_SUBMITTED',
    'attendance_session',
    v_session_id,
    jsonb_build_object(
      'subject_id', p_subject_id,
      'division_id', p_division_id,
      'session_date', p_session_date,
      'record_count', jsonb_array_length(p_records)
    )
  );

  return v_session_id;
end;
$$;

-- Review or apply attendance correction atomically
create or replace function public.review_attendance_correction(
  p_correction_id uuid,
  p_decision text,
  p_review_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_corr public.attendance_corrections%rowtype;
  v_student_profile_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only administrators can approve or reject correction requests';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid decision';
  end if;

  select * into v_corr from public.attendance_corrections where id = p_correction_id for update;
  if not found then
    raise exception 'Correction request not found';
  end if;

  if v_corr.approval_status <> 'pending' then
    raise exception 'Correction request has already been reviewed';
  end if;

  update public.attendance_corrections
  set approval_status = p_decision,
      reviewed_by = auth.uid(),
      reviewed_at = timezone('utc', now()),
      review_notes = nullif(trim(p_review_notes), '')
  where id = p_correction_id;

  if p_decision = 'approved' then
    update public.attendance_records
    set status = v_corr.updated_status
    where id = v_corr.record_id;
  end if;

  select profile_id into v_student_profile_id from public.students where id = v_corr.student_id;

  if v_student_profile_id is not null then
    insert into public.notifications (user_id, title, message, category, link)
    values (
      v_student_profile_id,
      format('Attendance Correction %s', initcap(p_decision)),
      format('Your correction request (%s -> %s) was %s.', upper(v_corr.original_status), upper(v_corr.updated_status), p_decision),
      'correction',
      '/student/corrections'
    );
  end if;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    'admin',
    format('CORRECTION_%s', upper(p_decision)),
    'attendance_correction',
    p_correction_id,
    jsonb_build_object('record_id', v_corr.record_id, 'new_status', v_corr.updated_status)
  );
end;
$$;

-- Teacher direct/requested correction RPC (respects institution_settings.require_correction_approval)
create or replace function public.submit_teacher_correction(
  p_record_id uuid,
  p_updated_status text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid;
  v_rec public.attendance_records%rowtype;
  v_sess public.attendance_sessions%rowtype;
  v_require_approval boolean;
  v_corr_id uuid;
  v_student_profile_id uuid;
begin
  v_teacher_id := public.current_teacher_id();
  if v_teacher_id is null and not public.is_admin() then
    raise exception 'Only approved teachers can modify or request corrections';
  end if;

  select * into v_rec from public.attendance_records where id = p_record_id;
  if not found then
    raise exception 'Attendance record not found';
  end if;

  select * into v_sess from public.attendance_sessions where id = v_rec.session_id;

  if v_teacher_id is not null and v_sess.teacher_id <> v_teacher_id then
    raise exception 'You can only request corrections for your own sessions';
  end if;

  if v_rec.status = p_updated_status then
    raise exception 'Updated status must differ from original status';
  end if;

  select coalesce(require_correction_approval, true) into v_require_approval from public.institution_settings limit 1;

  insert into public.attendance_corrections (
    record_id, session_id, student_id, teacher_id, requested_by,
    original_status, updated_status, reason,
    approval_status, reviewed_by, reviewed_at
  )
  values (
    v_rec.id, v_rec.session_id, v_rec.student_id, v_sess.teacher_id, auth.uid(),
    v_rec.status, p_updated_status, trim(p_reason),
    case when (not v_require_approval or public.is_admin()) then 'approved' else 'pending' end,
    case when (not v_require_approval or public.is_admin()) then auth.uid() else null end,
    case when (not v_require_approval or public.is_admin()) then timezone('utc', now()) else null end
  )
  returning id into v_corr_id;

  if not v_require_approval or public.is_admin() then
    update public.attendance_records set status = p_updated_status where id = v_rec.id;

    select profile_id into v_student_profile_id from public.students where id = v_rec.student_id;
    if v_student_profile_id is not null then
      insert into public.notifications (user_id, title, message, category, link)
      values (
        v_student_profile_id,
        'Attendance Updated',
        format('Attendance changed from %s to %s (%s).', upper(v_rec.status), upper(p_updated_status), trim(p_reason)),
        'correction',
        '/student/history'
      );
    end if;
  else
    insert into public.notifications (user_id, title, message, category, link)
    select p.id,
      'Attendance Correction Approval Required',
      format('A teacher requested changing attendance from %s to %s.', upper(v_rec.status), upper(p_updated_status)),
      'correction',
      '/admin/corrections'
    from public.profiles p where p.role = 'admin' and p.status = 'active';
  end if;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    coalesce(public.current_user_role(), 'teacher'),
    'CORRECTION_SUBMITTED',
    'attendance_correction',
    v_corr_id,
    jsonb_build_object('original', v_rec.status, 'updated', p_updated_status, 'auto_approved', (not v_require_approval or public.is_admin()))
  );

  return v_corr_id;
end;
$$;

-- Student subject statistics RPC (respects late_policy from institution_settings)
create or replace function public.get_student_subject_stats(p_student_id uuid)
returns table (
  subject_id uuid,
  subject_code text,
  subject_name text,
  teacher_name text,
  total_conducted bigint,
  present_count bigint,
  absent_count bigint,
  late_count bigint,
  effective_attended numeric,
  percentage numeric,
  total_planned_lectures integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_late_policy text;
begin
  if not public.is_admin()
     and public.current_student_id() <> p_student_id
     and public.current_teacher_id() is null then
    raise exception 'Unauthorized access to student statistics';
  end if;

  select coalesce(late_policy, 'count_as_present') into v_late_policy from public.institution_settings limit 1;

  return query
  select
    sub.id as subject_id,
    sub.code as subject_code,
    sub.name as subject_name,
    coalesce(string_agg(distinct tp.full_name, ', '), 'TBA') as teacher_name,
    count(ar.id) as total_conducted,
    count(ar.id) filter (where ar.status = 'present') as present_count,
    count(ar.id) filter (where ar.status = 'absent') as absent_count,
    count(ar.id) filter (where ar.status = 'late') as late_count,
    (
      count(ar.id) filter (where ar.status = 'present')::numeric +
      case
        when v_late_policy = 'count_as_present' then count(ar.id) filter (where ar.status = 'late')::numeric
        when v_late_policy = 'count_as_half' then count(ar.id) filter (where ar.status = 'late')::numeric * 0.5
        else 0
      end
    ) as effective_attended,
    case
      when count(ar.id) = 0 then 0::numeric
      else round((
        (
          count(ar.id) filter (where ar.status = 'present')::numeric +
          case
            when v_late_policy = 'count_as_present' then count(ar.id) filter (where ar.status = 'late')::numeric
            when v_late_policy = 'count_as_half' then count(ar.id) filter (where ar.status = 'late')::numeric * 0.5
            else 0
          end
        ) / count(ar.id)::numeric
      ) * 100, 2)
    end as percentage,
    sub.total_planned_lectures
  from public.student_enrollments se
  join public.subjects sub on sub.id = se.subject_id
  left join public.teacher_subject_assignments tsa
    on tsa.subject_id = sub.id and tsa.division_id = se.division_id and tsa.semester_id = se.semester_id
  left join public.teachers t on t.id = tsa.teacher_id
  left join public.profiles tp on tp.id = t.profile_id
  left join public.attendance_sessions sess
    on sess.subject_id = sub.id and sess.division_id = se.division_id and sess.semester_id = se.semester_id
  left join public.attendance_records ar
    on ar.session_id = sess.id and ar.student_id = se.student_id
  where se.student_id = p_student_id and se.status = 'active'
  group by sub.id, sub.code, sub.name, sub.total_planned_lectures
  order by sub.code;
end;
$$;

-- Enable RLS on all 20 tables
alter table public.profiles enable row level security;
alter table public.departments enable row level security;
alter table public.courses enable row level security;
alter table public.academic_years enable row level security;
alter table public.semesters enable row level security;
alter table public.divisions enable row level security;
alter table public.teachers enable row level security;
alter table public.students enable row level security;
alter table public.subjects enable row level security;
alter table public.teacher_subject_assignments enable row level security;
alter table public.student_enrollments enable row level security;
alter table public.time_slots enable row level security;
alter table public.timetable_entries enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_records enable row level security;
alter table public.attendance_corrections enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;
alter table public.institution_settings enable row level security;
alter table public.academic_calendar enable row level security;

-- Public catalog / institutional structure read access for signup dropdowns (no PII exposed)
create policy "Public read departments" on public.departments for select using (true);
create policy "Admin manage departments" on public.departments for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read courses" on public.courses for select using (true);
create policy "Admin manage courses" on public.courses for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read academic_years" on public.academic_years for select using (true);
create policy "Admin manage academic_years" on public.academic_years for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read semesters" on public.semesters for select using (true);
create policy "Admin manage semesters" on public.semesters for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read divisions" on public.divisions for select using (true);
create policy "Admin manage divisions" on public.divisions for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read institution_settings" on public.institution_settings for select using (true);
create policy "Admin manage institution_settings" on public.institution_settings for all using (public.is_admin()) with check (public.is_admin());

-- Profiles policies
create policy "Read own or related profiles" on public.profiles
  for select using (
    id = auth.uid()
    or public.is_admin()
    or (public.current_teacher_id() is not null)
    or (role = 'teacher' and auth.uid() is not null)
  );
create policy "Update own non-role profile fields" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and role = (select role from public.profiles where id = auth.uid()));
create policy "Admin manage profiles" on public.profiles
  for all using (public.is_admin()) with check (public.is_admin());

-- Teachers policies
create policy "Read teachers" on public.teachers
  for select using (
    profile_id = auth.uid()
    or public.is_admin()
    or auth.uid() is not null
  );
create policy "Admin manage teachers" on public.teachers
  for all using (public.is_admin()) with check (public.is_admin());

-- Students policies (strict privacy: students see only self; teachers see students in their assigned divisions)
create policy "Student read own record" on public.students
  for select using (
    profile_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.teacher_subject_assignments tsa
      where tsa.teacher_id = public.current_teacher_id()
        and tsa.division_id = students.division_id
    )
  );
create policy "Admin manage students" on public.students
  for all using (public.is_admin()) with check (public.is_admin());

-- Subjects, Time Slots, Calendar
create policy "Authenticated read subjects" on public.subjects for select using (auth.uid() is not null);
create policy "Admin manage subjects" on public.subjects for all using (public.is_admin()) with check (public.is_admin());

create policy "Authenticated read time_slots" on public.time_slots for select using (auth.uid() is not null);
create policy "Admin manage time_slots" on public.time_slots for all using (public.is_admin()) with check (public.is_admin());

create policy "Authenticated read calendar" on public.academic_calendar for select using (auth.uid() is not null);
create policy "Admin manage calendar" on public.academic_calendar for all using (public.is_admin()) with check (public.is_admin());

-- Teacher subject assignments
create policy "Read teacher assignments" on public.teacher_subject_assignments
  for select using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
    or exists (select 1 from public.students s where s.id = public.current_student_id() and s.division_id = teacher_subject_assignments.division_id)
  );
create policy "Admin manage teacher assignments" on public.teacher_subject_assignments
  for all using (public.is_admin()) with check (public.is_admin());

-- Student enrollments
create policy "Read enrollments" on public.student_enrollments
  for select using (
    public.is_admin()
    or student_id = public.current_student_id()
    or exists (
      select 1 from public.teacher_subject_assignments tsa
      where tsa.teacher_id = public.current_teacher_id()
        and tsa.subject_id = student_enrollments.subject_id
        and tsa.division_id = student_enrollments.division_id
    )
  );
create policy "Admin manage enrollments" on public.student_enrollments
  for all using (public.is_admin()) with check (public.is_admin());

-- Timetable entries
create policy "Read timetable" on public.timetable_entries
  for select using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
    or exists (select 1 from public.students s where s.id = public.current_student_id() and s.division_id = timetable_entries.division_id)
  );
create policy "Admin manage timetable" on public.timetable_entries
  for all using (public.is_admin()) with check (public.is_admin());

-- Attendance sessions
create policy "Read attendance_sessions" on public.attendance_sessions
  for select using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
    or exists (
      select 1 from public.attendance_records ar
      where ar.session_id = attendance_sessions.id
        and ar.student_id = public.current_student_id()
    )
  );
create policy "Approved teacher insert assigned session" on public.attendance_sessions
  for insert with check (
    public.is_admin()
    or (
      teacher_id = public.current_teacher_id()
      and exists (
        select 1 from public.teacher_subject_assignments tsa
        where tsa.teacher_id = public.current_teacher_id()
          and tsa.subject_id = attendance_sessions.subject_id
          and tsa.division_id = attendance_sessions.division_id
      )
    )
  );
create policy "Admin manage attendance_sessions" on public.attendance_sessions
  for all using (public.is_admin()) with check (public.is_admin());

-- Attendance records (students strictly read own; never write)
create policy "Read attendance_records" on public.attendance_records
  for select using (
    public.is_admin()
    or student_id = public.current_student_id()
    or exists (
      select 1 from public.attendance_sessions sess
      where sess.id = attendance_records.session_id
        and sess.teacher_id = public.current_teacher_id()
    )
  );
create policy "Approved teacher insert session records" on public.attendance_records
  for insert with check (
    public.is_admin()
    or exists (
      select 1 from public.attendance_sessions sess
      where sess.id = attendance_records.session_id
        and sess.teacher_id = public.current_teacher_id()
    )
  );
create policy "Admin manage attendance_records" on public.attendance_records
  for all using (public.is_admin()) with check (public.is_admin());

-- Attendance corrections
create policy "Read corrections" on public.attendance_corrections
  for select using (
    public.is_admin()
    or requested_by = auth.uid()
    or teacher_id = public.current_teacher_id()
    or student_id = public.current_student_id()
  );
create policy "Student or teacher create correction request" on public.attendance_corrections
  for insert with check (
    requested_by = auth.uid()
    and (
      student_id = public.current_student_id()
      or teacher_id = public.current_teacher_id()
      or public.is_admin()
    )
  );
create policy "Admin manage corrections" on public.attendance_corrections
  for all using (public.is_admin()) with check (public.is_admin());

-- Notifications
create policy "Read own notifications" on public.notifications
  for select using (user_id = auth.uid() or public.is_admin());
create policy "Update own notifications" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Admin manage notifications" on public.notifications
  for all using (public.is_admin()) with check (public.is_admin());

-- Activity logs
create policy "Admin read activity logs" on public.activity_logs
  for select using (public.is_admin());
create policy "Authenticated insert own activity log" on public.activity_logs
  for insert with check (actor_id = auth.uid() or public.is_admin());

-- Enable Realtime on notifications and attendance_records/sessions
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.attendance_records;
alter publication supabase_realtime add table public.attendance_sessions;
alter publication supabase_realtime add table public.attendance_corrections;
