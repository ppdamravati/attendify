-- Attendify 2.0 Enterprise Enhancement Migration (Non-Destructive)
-- Preserves all existing users, attendance sessions, attendance records, and settings.

-- 1. Expand roles & profile security attributes
alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('admin', 'teacher', 'student', 'hod', 'parent'));

alter table public.profiles
  add column if not exists must_change_password boolean not null default false,
  add column if not exists last_login_at timestamptz;

-- 2. Extend institution_settings for enterprise policies & optional portals
alter table public.institution_settings
  add column if not exists min_subject_attendance_percentage numeric(5,2) not null default 75.00,
  add column if not exists min_theory_percentage numeric(5,2) not null default 75.00,
  add column if not exists min_practical_percentage numeric(5,2) not null default 75.00,
  add column if not exists attendance_edit_window_minutes integer not null default 60,
  add column if not exists attendance_lock_hours integer not null default 24,
  add column if not exists grace_attendance_percentage numeric(5,2) not null default 0.00,
  add column if not exists enable_parent_portal boolean not null default true,
  add column if not exists enable_hod_portal boolean not null default true,
  add column if not exists enable_qr_attendance boolean not null default true,
  add column if not exists enable_fine_module boolean not null default true,
  add column if not exists date_format text not null default 'DD/MM/YYYY',
  add column if not exists report_header_text text default 'Institutional Attendance Report';

-- 3. Practical Batches
create table if not exists public.batches (
  id uuid primary key default gen_random_uuid(),
  division_id uuid not null references public.divisions(id) on delete cascade,
  name text not null,
  capacity integer not null default 25 check (capacity > 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (division_id, name)
);

drop trigger if exists trg_batches_updated_at on public.batches;
create trigger trg_batches_updated_at
  before update on public.batches
  for each row execute function public.set_updated_at();

alter table public.students
  add column if not exists batch_id uuid references public.batches(id) on delete set null,
  add column if not exists graduation_status text not null default 'enrolled' check (graduation_status in ('enrolled', 'graduated', 'archived'));

alter table public.teachers
  add column if not exists can_approve_leaves boolean not null default true,
  add column if not exists can_edit_within_window boolean not null default true;

alter table public.timetable_entries
  add column if not exists batch_id uuid references public.batches(id) on delete set null,
  add column if not exists substitute_teacher_id uuid references public.teachers(id) on delete set null,
  add column if not exists is_extra_lecture boolean not null default false;

alter table public.attendance_sessions
  add column if not exists batch_id uuid references public.batches(id) on delete set null,
  add column if not exists last_edited_at timestamptz,
  add column if not exists last_edited_by uuid references public.profiles(id) on delete set null;

alter table public.attendance_drafts
  add column if not exists batch_id uuid references public.batches(id) on delete set null;

-- Update unique session constraint to support practical batches without allowing duplicates
alter table public.attendance_sessions
  drop constraint if exists attendance_sessions_subject_id_division_id_session_date_time__key;

drop index if exists idx_unique_attendance_session_scope;
create unique index idx_unique_attendance_session_scope
  on public.attendance_sessions (
    subject_id,
    division_id,
    coalesce(batch_id, '00000000-0000-0000-0000-000000000000'::uuid),
    session_date,
    time_slot_id
  );

-- 4. Login Activity History
create table if not exists public.login_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  email text not null,
  event_type text not null default 'login' check (event_type in ('login', 'logout', 'password_reset', 'mfa_verified')),
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

-- 5. HOD Department Assignments
create table if not exists public.hod_departments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  unique (profile_id, department_id)
);

-- 6. Parent & Guardian Verified Student Links
create table if not exists public.parent_student_links (
  id uuid primary key default gen_random_uuid(),
  parent_profile_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  relationship text not null default 'Guardian',
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'revoked')),
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  unique (parent_profile_id, student_id)
);

-- 7. Leave Applications
create table if not exists public.leave_applications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  leave_type text not null check (leave_type in ('medical', 'personal', 'emergency', 'college_event', 'sports_cultural')),
  start_date date not null,
  end_date date not null,
  reason text not null check (length(trim(reason)) >= 5),
  document_url text,
  status text not null default 'pending' check (status in ('pending', 'under_review', 'approved', 'rejected', 'cancelled')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewer_remarks text,
  reviewed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (end_date >= start_date)
);

drop trigger if exists trg_leave_applications_updated_at on public.leave_applications;
create trigger trg_leave_applications_updated_at
  before update on public.leave_applications
  for each row execute function public.set_updated_at();

-- 8. Fine Policies, Assessments & Payments
create table if not exists public.fine_policies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  calculation_method text not null check (calculation_method in ('fixed_per_missed', 'per_percentage_below', 'subject_fixed', 'slab')),
  amount_per_unit numeric(10,2) not null default 0 check (amount_per_unit >= 0),
  slabs jsonb not null default '[]'::jsonb,
  max_fine_limit numeric(10,2) check (max_fine_limit is null or max_fine_limit >= 0),
  grace_percentage numeric(5,2) not null default 0 check (grace_percentage >= 0 and grace_percentage <= 25),
  is_active boolean not null default false,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_fine_policies_updated_at on public.fine_policies;
create trigger trg_fine_policies_updated_at
  before update on public.fine_policies
  for each row execute function public.set_updated_at();

create table if not exists public.fine_assessments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  policy_id uuid references public.fine_policies(id) on delete set null,
  required_percentage numeric(5,2) not null,
  actual_percentage numeric(5,2) not null,
  shortage_lectures integer not null default 0,
  estimated_amount numeric(10,2) not null default 0 check (estimated_amount >= 0),
  assessed_amount numeric(10,2) not null default 0 check (assessed_amount >= 0),
  waived_amount numeric(10,2) not null default 0 check (waived_amount >= 0),
  paid_amount numeric(10,2) not null default 0 check (paid_amount >= 0),
  status text not null default 'estimated' check (status in ('estimated', 'approved', 'partially_paid', 'paid', 'waived', 'disputed', 'rejected')),
  waiver_reason text,
  dispute_reason text,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_fine_assessments_updated_at on public.fine_assessments;
create trigger trg_fine_assessments_updated_at
  before update on public.fine_assessments
  for each row execute function public.set_updated_at();

create table if not exists public.fine_payments (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.fine_assessments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  payment_method text not null default 'manual_cash' check (payment_method in ('manual_cash', 'manual_upi', 'manual_bank', 'waiver')),
  receipt_number text not null unique,
  recorded_by uuid references public.profiles(id) on delete set null,
  notes text,
  paid_at timestamptz not null default timezone('utc', now())
);

-- 9. Announcements
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  target_scope text not null default 'all' check (target_scope in ('all', 'students', 'teachers', 'department', 'course', 'semester', 'division', 'individual')),
  target_department_id uuid references public.departments(id) on delete cascade,
  target_course_id uuid references public.courses(id) on delete cascade,
  target_semester_id uuid references public.semesters(id) on delete cascade,
  target_division_id uuid references public.divisions(id) on delete cascade,
  target_user_id uuid references public.profiles(id) on delete cascade,
  publish_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

-- 10. Optional QR Attendance Tokens & Check-ins
create table if not exists public.qr_attendance_tokens (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  division_id uuid not null references public.divisions(id) on delete cascade,
  batch_id uuid references public.batches(id) on delete set null,
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  session_date date not null,
  time_slot_id uuid not null references public.time_slots(id) on delete cascade,
  lecture_type text not null check (lecture_type in ('Theory', 'Practical', 'Tutorial')),
  token_code text not null unique default encode(gen_random_bytes(16), 'hex'),
  short_pin text not null,
  expires_at timestamptz not null,
  is_active boolean not null default true,
  finalized_session_id uuid references public.attendance_sessions(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.qr_checkins (
  id uuid primary key default gen_random_uuid(),
  qr_token_id uuid not null references public.qr_attendance_tokens(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  checked_in_at timestamptz not null default timezone('utc', now()),
  unique (qr_token_id, student_id)
);

-- 11. Public Demo Requests & Backup Audit Logs
create table if not exists public.demo_requests (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  institution_name text,
  role_title text,
  message text not null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.backup_logs (
  id uuid primary key default gen_random_uuid(),
  triggered_by uuid references public.profiles(id) on delete set null,
  backup_type text not null default 'manual_json' check (backup_type in ('manual_json', 'scheduled', 'archive')),
  record_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

-- Indexes
create index if not exists idx_login_history_user on public.login_history(user_id, created_at desc);
create index if not exists idx_leave_student_status on public.leave_applications(student_id, status);
create index if not exists idx_fine_student_status on public.fine_assessments(student_id, status);
create index if not exists idx_announcements_publish on public.announcements(publish_at desc);
create index if not exists idx_qr_tokens_code on public.qr_attendance_tokens(token_code);

-- Security-definer role helpers (prevent RLS recursion)
create or replace function public.is_hod()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'hod' and status = 'active'
  );
$$;

create or replace function public.is_hod_for_department(p_dept_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.hod_departments hd
    join public.profiles p on p.id = hd.profile_id
    where hd.profile_id = auth.uid()
      and hd.department_id = p_dept_id
      and p.role = 'hod'
      and p.status = 'active'
  );
$$;

create or replace function public.is_verified_parent_of(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.parent_student_links l
    join public.profiles p on p.id = l.parent_profile_id
    where l.parent_profile_id = auth.uid()
      and l.student_id = p_student_id
      and l.verification_status = 'verified'
      and p.role = 'parent'
      and p.status = 'active'
  );
$$;

create or replace function public.student_belongs_to_department(p_student_id uuid, p_dept_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.students s
    join public.courses c on c.id = s.course_id
    where s.id = p_student_id and c.department_id = p_dept_id
  );
$$;

-- Updated atomic attendance submission supporting optional practical batch_id
create or replace function public.submit_attendance_atomic(
  p_subject_id uuid,
  p_division_id uuid,
  p_academic_year_id uuid,
  p_semester_id uuid,
  p_session_date date,
  p_time_slot_id uuid,
  p_lecture_type text,
  p_topic_covered text,
  p_records jsonb,
  p_batch_id uuid default null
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

  insert into public.attendance_sessions (
    teacher_id, subject_id, division_id, batch_id, academic_year_id, semester_id,
    session_date, time_slot_id, lecture_type, topic_covered, submission_status
  )
  values (
    v_teacher_id, p_subject_id, p_division_id, p_batch_id, p_academic_year_id, p_semester_id,
    p_session_date, p_time_slot_id, p_lecture_type, nullif(trim(p_topic_covered), ''), 'submitted'
  )
  returning id into v_session_id;

  for v_rec in select * from jsonb_array_elements(p_records)
  loop
    v_student_id := (v_rec->>'student_id')::uuid;
    v_status := v_rec->>'status';
    if v_status not in ('present', 'absent', 'late', 'approved_leave') then
      raise exception 'Invalid attendance status: %', v_status;
    end if;

    insert into public.attendance_records (session_id, student_id, status, remarks)
    values (v_session_id, v_student_id, v_status, nullif(trim(v_rec->>'remarks'), ''));
  end loop;

  if v_teacher_id is not null then
    delete from public.attendance_drafts
    where teacher_id = v_teacher_id
      and subject_id = p_subject_id
      and division_id = p_division_id
      and session_date = p_session_date
      and time_slot_id = p_time_slot_id;
  end if;

  select name into v_subject_name from public.subjects where id = p_subject_id;

  insert into public.notifications (user_id, title, message, category, link)
  select
    s.profile_id,
    case
      when ar.status = 'absent' then format('Marked Absent — %s', v_subject_name)
      else format('Attendance Recorded — %s', v_subject_name)
    end,
    format('Your attendance on %s was marked as %s.', to_char(p_session_date, 'DD Mon YYYY'), upper(replace(ar.status, '_', ' '))),
    case when ar.status = 'absent' then 'shortage' else 'attendance' end,
    '/student/history'
  from public.attendance_records ar
  join public.students s on s.id = ar.student_id
  where ar.session_id = v_session_id and s.profile_id is not null;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    coalesce(public.current_user_role(), 'teacher'),
    'ATTENDANCE_SUBMITTED',
    'attendance_session',
    v_session_id,
    jsonb_build_object('subject_id', p_subject_id, 'division_id', p_division_id, 'batch_id', p_batch_id, 'session_date', p_session_date)
  );

  return v_session_id;
end;
$$;

-- Teacher edit submitted attendance within admin-configured time window
create or replace function public.update_session_attendance_within_window(
  p_record_id uuid,
  p_new_status text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid;
  v_rec public.attendance_records%rowtype;
  v_sess public.attendance_sessions%rowtype;
  v_window_mins integer;
begin
  v_teacher_id := public.current_teacher_id();
  if v_teacher_id is null and not public.is_admin() then
    raise exception 'Unauthorized';
  end if;

  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Modification reason must be at least 5 characters';
  end if;

  if p_new_status not in ('present', 'absent', 'late', 'approved_leave') then
    raise exception 'Invalid status';
  end if;

  select * into v_rec from public.attendance_records where id = p_record_id for update;
  if not found then
    raise exception 'Record not found';
  end if;

  select * into v_sess from public.attendance_sessions where id = v_rec.session_id;
  if not public.is_admin() and v_sess.teacher_id <> v_teacher_id then
    raise exception 'You can only edit your own session records';
  end if;

  if v_sess.submission_status = 'locked' and not public.is_admin() then
    raise exception 'Session is locked; submit a correction request instead';
  end if;

  select coalesce(attendance_edit_window_minutes, 60) into v_window_mins from public.institution_settings limit 1;
  if not public.is_admin() and timezone('utc', now()) > (v_sess.submitted_at + make_interval(mins => v_window_mins)) then
    raise exception 'Direct edit window (% minutes) has expired; submit a correction request instead', v_window_mins;
  end if;

  if v_rec.status = p_new_status then
    return;
  end if;

  update public.attendance_records set status = p_new_status where id = v_rec.id;
  update public.attendance_sessions set last_edited_at = timezone('utc', now()), last_edited_by = auth.uid() where id = v_sess.id;

  insert into public.attendance_corrections (
    record_id, session_id, student_id, teacher_id, requested_by,
    original_status, updated_status, reason, approval_status, reviewed_by, reviewed_at, review_notes
  )
  values (
    v_rec.id, v_sess.id, v_rec.student_id, v_sess.teacher_id, auth.uid(),
    v_rec.status, p_new_status, trim(p_reason), 'approved', auth.uid(), timezone('utc', now()), 'Edited within allowed window'
  );

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    coalesce(public.current_user_role(), 'teacher'),
    'ATTENDANCE_EDITED_IN_WINDOW',
    'attendance_record',
    v_rec.id,
    jsonb_build_object('old_status', v_rec.status, 'new_status', p_new_status, 'reason', trim(p_reason))
  );
end;
$$;

-- Review leave application RPC
create or replace function public.review_leave_application(
  p_leave_id uuid,
  p_decision text,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_leave public.leave_applications%rowtype;
  v_teacher_id uuid;
  v_student_profile uuid;
begin
  v_teacher_id := public.current_teacher_id();
  if not public.is_admin() and not public.is_hod() and v_teacher_id is null then
    raise exception 'Unauthorized to review leave requests';
  end if;

  if p_decision not in ('under_review', 'approved', 'rejected') then
    raise exception 'Invalid decision';
  end if;

  select * into v_leave from public.leave_applications where id = p_leave_id for update;
  if not found then
    raise exception 'Leave application not found';
  end if;

  update public.leave_applications
  set status = p_decision,
      reviewed_by = auth.uid(),
      reviewer_remarks = nullif(trim(p_remarks), ''),
      reviewed_at = timezone('utc', now())
  where id = p_leave_id;

  select profile_id into v_student_profile from public.students where id = v_leave.student_id;
  if v_student_profile is not null then
    insert into public.notifications (user_id, title, message, category, link)
    values (
      v_student_profile,
      format('Leave Request %s', initcap(replace(p_decision, '_', ' '))),
      format('Your %s leave (%s to %s) is now %s.', replace(v_leave.leave_type, '_', ' '), v_leave.start_date, v_leave.end_date, replace(p_decision, '_', ' ')),
      'system',
      '/student/leaves'
    );
  end if;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    coalesce(public.current_user_role(), 'teacher'),
    format('LEAVE_%s', upper(p_decision)),
    'leave_application',
    p_leave_id,
    jsonb_build_object('student_id', v_leave.student_id)
  );
end;
$$;

-- Student QR Check-in RPC (server-side expiry & enrollment validation)
create or replace function public.student_qr_checkin(p_token_or_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_id uuid;
  v_div_id uuid;
  v_qr public.qr_attendance_tokens%rowtype;
  v_clean text := trim(coalesce(p_token_or_pin, ''));
begin
  v_student_id := public.current_student_id();
  if v_student_id is null then
    raise exception 'Only verified active students can check in via QR';
  end if;

  select division_id into v_div_id from public.students where id = v_student_id;

  select * into v_qr
  from public.qr_attendance_tokens
  where (token_code = v_clean or short_pin = v_clean)
    and is_active = true
    and expires_at > timezone('utc', now())
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'QR code or PIN is invalid or has expired';
  end if;

  if v_qr.division_id <> v_div_id then
    raise exception 'You are not enrolled in the target division for this lecture';
  end if;

  insert into public.qr_checkins (qr_token_id, student_id)
  values (v_qr.id, v_student_id);

  return jsonb_build_object('ok', true, 'qr_token_id', v_qr.id, 'subject_id', v_qr.subject_id, 'session_date', v_qr.session_date);
exception
  when unique_violation then
    raise exception 'You have already checked in for this lecture session';
end;
$$;

-- Record manual fine payment RPC
create or replace function public.record_fine_payment(
  p_assessment_id uuid,
  p_amount numeric,
  p_method text,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assess public.fine_assessments%rowtype;
  v_new_paid numeric;
  v_due numeric;
  v_receipt text;
  v_pay_id uuid;
  v_student_profile uuid;
begin
  if not public.is_admin() then
    raise exception 'Only administrators can record fine payments';
  end if;

  select * into v_assess from public.fine_assessments where id = p_assessment_id for update;
  if not found then
    raise exception 'Fine assessment not found';
  end if;

  v_due := greatest(0, v_assess.assessed_amount - v_assess.waived_amount - v_assess.paid_amount);
  if p_amount <= 0 or p_amount > v_due then
    raise exception 'Payment amount must be between 0.01 and outstanding balance (%)', v_due;
  end if;

  v_receipt := format('RCPT-%s-%s', to_char(timezone('Asia/Kolkata', now()), 'YYYYMMDD'), upper(substr(encode(gen_random_bytes(3), 'hex'), 1, 6)));

  insert into public.fine_payments (assessment_id, student_id, amount, payment_method, receipt_number, recorded_by, notes)
  values (p_assessment_id, v_assess.student_id, p_amount, p_method, v_receipt, auth.uid(), nullif(trim(p_notes), ''))
  returning id into v_pay_id;

  v_new_paid := v_assess.paid_amount + p_amount;
  update public.fine_assessments
  set paid_amount = v_new_paid,
      status = case
        when (v_assess.assessed_amount - v_assess.waived_amount - v_new_paid) <= 0 then 'paid'
        else 'partially_paid'
      end
  where id = p_assessment_id;

  select profile_id into v_student_profile from public.students where id = v_assess.student_id;
  if v_student_profile is not null then
    insert into public.notifications (user_id, title, message, category, link)
    values (
      v_student_profile,
      'Fine Payment Recorded',
      format('Payment of ₹%s recorded (Receipt: %s).', p_amount, v_receipt),
      'system',
      '/student/fines'
    );
  end if;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'admin', 'FINE_PAYMENT_RECORDED', 'fine_payment', v_pay_id, jsonb_build_object('amount', p_amount, 'receipt', v_receipt));

  return v_pay_id;
end;
$$;

-- Allow parent & HOD statistics lookup safely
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
  approved_leave_count bigint,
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
  v_leave_policy text;
begin
  if not public.is_admin()
     and not public.is_hod()
     and not public.is_verified_parent_of(p_student_id)
     and public.current_student_id() <> p_student_id
     and public.current_teacher_id() is null then
    raise exception 'Unauthorized access to student statistics';
  end if;

  select
    coalesce(late_policy, 'count_as_present'),
    coalesce(approved_leave_policy, 'count_as_present')
  into v_late_policy, v_leave_policy
  from public.institution_settings
  limit 1;

  return query
  select
    sub.id as subject_id,
    sub.code as subject_code,
    sub.name as subject_name,
    coalesce(string_agg(distinct tp.full_name, ', '), 'TBA') as teacher_name,
    (
      count(ar.id) -
      case when v_leave_policy = 'exclude_from_total' then count(ar.id) filter (where ar.status = 'approved_leave') else 0 end
    ) as total_conducted,
    count(ar.id) filter (where ar.status = 'present') as present_count,
    count(ar.id) filter (where ar.status = 'absent') as absent_count,
    count(ar.id) filter (where ar.status = 'late') as late_count,
    count(ar.id) filter (where ar.status = 'approved_leave') as approved_leave_count,
    (
      count(ar.id) filter (where ar.status = 'present')::numeric +
      case when v_leave_policy = 'count_as_present' then count(ar.id) filter (where ar.status = 'approved_leave')::numeric else 0 end +
      case
        when v_late_policy = 'count_as_present' then count(ar.id) filter (where ar.status = 'late')::numeric
        when v_late_policy = 'count_as_half' then count(ar.id) filter (where ar.status = 'late')::numeric * 0.5
        else 0
      end
    ) as effective_attended,
    case
      when (
        count(ar.id) -
        case when v_leave_policy = 'exclude_from_total' then count(ar.id) filter (where ar.status = 'approved_leave') else 0 end
      ) <= 0 then 0::numeric
      else round((
        (
          count(ar.id) filter (where ar.status = 'present')::numeric +
          case when v_leave_policy = 'count_as_present' then count(ar.id) filter (where ar.status = 'approved_leave')::numeric else 0 end +
          case
            when v_late_policy = 'count_as_present' then count(ar.id) filter (where ar.status = 'late')::numeric
            when v_late_policy = 'count_as_half' then count(ar.id) filter (where ar.status = 'late')::numeric * 0.5
            else 0
          end
        ) / (
          count(ar.id) -
          case when v_leave_policy = 'exclude_from_total' then count(ar.id) filter (where ar.status = 'approved_leave') else 0 end
        )::numeric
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

-- Enable RLS on all new tables
alter table public.batches enable row level security;
alter table public.login_history enable row level security;
alter table public.hod_departments enable row level security;
alter table public.parent_student_links enable row level security;
alter table public.leave_applications enable row level security;
alter table public.fine_policies enable row level security;
alter table public.fine_assessments enable row level security;
alter table public.fine_payments enable row level security;
alter table public.announcements enable row level security;
alter table public.qr_attendance_tokens enable row level security;
alter table public.qr_checkins enable row level security;
alter table public.demo_requests enable row level security;
alter table public.backup_logs enable row level security;

-- Policies
drop policy if exists "Read batches" on public.batches;
create policy "Read batches" on public.batches for select using (auth.uid() is not null);
drop policy if exists "Admin manage batches" on public.batches;
create policy "Admin manage batches" on public.batches for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read own login history" on public.login_history;
create policy "Read own login history" on public.login_history for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "Insert own login history" on public.login_history;
create policy "Insert own login history" on public.login_history for insert with check (user_id = auth.uid());

drop policy if exists "Read hod departments" on public.hod_departments;
create policy "Read hod departments" on public.hod_departments for select using (profile_id = auth.uid() or public.is_admin());
drop policy if exists "Admin manage hod departments" on public.hod_departments;
create policy "Admin manage hod departments" on public.hod_departments for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read parent links" on public.parent_student_links;
create policy "Read parent links" on public.parent_student_links for select using (parent_profile_id = auth.uid() or public.is_admin());
drop policy if exists "Admin manage parent links" on public.parent_student_links;
create policy "Admin manage parent links" on public.parent_student_links for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read leave applications" on public.leave_applications;
create policy "Read leave applications" on public.leave_applications
  for select using (
    public.is_admin()
    or public.is_hod()
    or student_id = public.current_student_id()
    or public.is_verified_parent_of(student_id)
    or public.current_teacher_id() is not null
  );
drop policy if exists "Student create own leave" on public.leave_applications;
create policy "Student create own leave" on public.leave_applications
  for insert with check (student_id = public.current_student_id());
drop policy if exists "Student cancel pending leave" on public.leave_applications;
create policy "Student cancel pending leave" on public.leave_applications
  for update using (student_id = public.current_student_id() and status = 'pending')
  with check (student_id = public.current_student_id() and status = 'cancelled');
drop policy if exists "Admin manage leaves" on public.leave_applications;
create policy "Admin manage leaves" on public.leave_applications for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read active fine policies" on public.fine_policies;
create policy "Read active fine policies" on public.fine_policies for select using (auth.uid() is not null);
drop policy if exists "Admin manage fine policies" on public.fine_policies;
create policy "Admin manage fine policies" on public.fine_policies for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read fine assessments" on public.fine_assessments;
create policy "Read fine assessments" on public.fine_assessments
  for select using (
    public.is_admin()
    or public.is_hod()
    or student_id = public.current_student_id()
    or public.is_verified_parent_of(student_id)
  );
drop policy if exists "Student dispute fine" on public.fine_assessments;
create policy "Student dispute fine" on public.fine_assessments
  for update using (student_id = public.current_student_id() and status in ('approved', 'partially_paid'))
  with check (student_id = public.current_student_id() and status = 'disputed');
drop policy if exists "Admin manage fine assessments" on public.fine_assessments;
create policy "Admin manage fine assessments" on public.fine_assessments for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read fine payments" on public.fine_payments;
create policy "Read fine payments" on public.fine_payments
  for select using (
    public.is_admin()
    or student_id = public.current_student_id()
    or public.is_verified_parent_of(student_id)
  );
drop policy if exists "Admin manage fine payments" on public.fine_payments;
create policy "Admin manage fine payments" on public.fine_payments for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Read announcements" on public.announcements;
create policy "Read announcements" on public.announcements for select using (auth.uid() is not null);
drop policy if exists "Admin or HOD manage announcements" on public.announcements;
create policy "Admin or HOD manage announcements" on public.announcements
  for all using (public.is_admin() or public.is_hod()) with check (public.is_admin() or public.is_hod());

drop policy if exists "Teacher manage own QR tokens" on public.qr_attendance_tokens;
create policy "Teacher manage own QR tokens" on public.qr_attendance_tokens
  for all using (public.is_admin() or teacher_id = public.current_teacher_id())
  with check (public.is_admin() or teacher_id = public.current_teacher_id());

drop policy if exists "Read QR checkins" on public.qr_checkins;
create policy "Read QR checkins" on public.qr_checkins
  for select using (
    public.is_admin()
    or student_id = public.current_student_id()
    or exists (
      select 1 from public.qr_attendance_tokens t
      where t.id = qr_checkins.qr_token_id and t.teacher_id = public.current_teacher_id()
    )
  );

drop policy if exists "Public insert demo requests" on public.demo_requests;
create policy "Public insert demo requests" on public.demo_requests for insert with check (true);
drop policy if exists "Admin read demo requests" on public.demo_requests;
create policy "Admin read demo requests" on public.demo_requests for select using (public.is_admin());

drop policy if exists "Admin manage backup logs" on public.backup_logs;
create policy "Admin manage backup logs" on public.backup_logs for all using (public.is_admin()) with check (public.is_admin());

-- Allow verified parents and HODs to read relevant student, enrollment, and attendance records
drop policy if exists "Parent or HOD read students" on public.students;
create policy "Parent or HOD read students" on public.students
  for select using (
    public.is_verified_parent_of(id)
    or public.is_hod()
  );

drop policy if exists "Parent or HOD read attendance records" on public.attendance_records;
create policy "Parent or HOD read attendance records" on public.attendance_records
  for select using (
    public.is_verified_parent_of(student_id)
    or public.is_hod()
  );

drop policy if exists "Parent or HOD read attendance sessions" on public.attendance_sessions;
create policy "Parent or HOD read attendance sessions" on public.attendance_sessions
  for select using (
    public.is_hod()
    or exists (
      select 1 from public.attendance_records ar
      where ar.session_id = attendance_sessions.id
        and public.is_verified_parent_of(ar.student_id)
    )
  );

-- Grants
grant insert on public.demo_requests to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- Realtime for QR checkins, leaves, announcements
alter publication supabase_realtime add table public.qr_checkins;
alter publication supabase_realtime add table public.leave_applications;
alter publication supabase_realtime add table public.announcements;
