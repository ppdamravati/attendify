-- Attendify 2.0: Break Cross-Table RLS Recursion Cycles & Ensure Default Institution Settings

-- Security-definer helpers so RLS policies never trigger mutual table recursion (42P17)
create or replace function public.current_student_division_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select s.division_id
  from public.students s
  join public.profiles p on p.id = s.profile_id
  where s.profile_id = auth.uid()
    and p.role = 'student'
    and p.status = 'active'
    and s.verification_status = 'verified'
    and s.is_active = true
  limit 1;
$$;

create or replace function public.teacher_teaches_division(p_division_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.teacher_subject_assignments tsa
    where tsa.teacher_id = public.current_teacher_id()
      and tsa.division_id = p_division_id
  );
$$;

create or replace function public.teacher_teaches_subject_division(p_subject_id uuid, p_division_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.teacher_subject_assignments tsa
    where tsa.teacher_id = public.current_teacher_id()
      and tsa.subject_id = p_subject_id
      and tsa.division_id = p_division_id
  );
$$;

create or replace function public.student_has_session_record(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.attendance_records ar
    where ar.session_id = p_session_id
      and ar.student_id = public.current_student_id()
  );
$$;

create or replace function public.teacher_owns_session(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.attendance_sessions sess
    where sess.id = p_session_id
      and sess.teacher_id = public.current_teacher_id()
  );
$$;

-- Replace recursive policies with cycle-free policies
drop policy if exists "Student read own record" on public.students;
create policy "Student read own record" on public.students
  for select using (
    profile_id = auth.uid()
    or public.is_admin()
    or public.teacher_teaches_division(students.division_id)
  );

drop policy if exists "Read teacher assignments" on public.teacher_subject_assignments;
create policy "Read teacher assignments" on public.teacher_subject_assignments
  for select using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
    or division_id = public.current_student_division_id()
  );

drop policy if exists "Read enrollments" on public.student_enrollments;
create policy "Read enrollments" on public.student_enrollments
  for select using (
    public.is_admin()
    or student_id = public.current_student_id()
    or public.teacher_teaches_subject_division(student_enrollments.subject_id, student_enrollments.division_id)
  );

drop policy if exists "Read timetable" on public.timetable_entries;
create policy "Read timetable" on public.timetable_entries
  for select using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
    or division_id = public.current_student_division_id()
  );

drop policy if exists "Read attendance_sessions" on public.attendance_sessions;
create policy "Read attendance_sessions" on public.attendance_sessions
  for select using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
    or public.student_has_session_record(attendance_sessions.id)
  );

drop policy if exists "Read attendance_records" on public.attendance_records;
create policy "Read attendance_records" on public.attendance_records
  for select using (
    public.is_admin()
    or student_id = public.current_student_id()
    or public.teacher_owns_session(attendance_records.session_id)
  );

drop policy if exists "Approved teacher insert session records" on public.attendance_records;
create policy "Approved teacher insert session records" on public.attendance_records
  for insert with check (
    public.is_admin()
    or public.teacher_owns_session(attendance_records.session_id)
  );

-- Ensure default institution_settings row exists for fresh production databases
insert into public.institution_settings (
  institution_name, institution_code, min_attendance_percentage, warning_threshold_percentage,
  late_policy, approved_leave_policy, require_correction_approval, allow_student_self_registration, timezone
)
select
  'Attendify Institute of Technology', 'AIT-01', 75.00, 80.00,
  'count_as_present', 'count_as_present', true, true, 'Asia/Kolkata'
where not exists (select 1 from public.institution_settings);

grant execute on all functions in schema public to authenticated;
