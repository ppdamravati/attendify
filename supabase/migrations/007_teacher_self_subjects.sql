-- Attendify: Allow Approved Teachers to Add/Claim Their Own Subjects & Allocations
-- Administrators retain full visibility and control to edit, reassign, or delete any subject/allocation.

alter table public.subjects
  add column if not exists created_by_teacher_id uuid references public.teachers(id) on delete set null;

-- RLS Policies for Teachers managing their own subjects & allocations
drop policy if exists "Approved teacher insert subjects" on public.subjects;
create policy "Approved teacher insert subjects" on public.subjects
  for insert with check (
    public.is_admin()
    or (
      public.current_teacher_id() is not null
      and (created_by_teacher_id is null or created_by_teacher_id = public.current_teacher_id())
    )
  );

drop policy if exists "Teacher update own created subjects" on public.subjects;
create policy "Teacher update own created subjects" on public.subjects
  for update using (
    public.is_admin()
    or created_by_teacher_id = public.current_teacher_id()
  )
  with check (
    public.is_admin()
    or created_by_teacher_id = public.current_teacher_id()
  );

drop policy if exists "Teacher insert own allocations" on public.teacher_subject_assignments;
create policy "Teacher insert own allocations" on public.teacher_subject_assignments
  for insert with check (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
  );

drop policy if exists "Teacher update own allocations" on public.teacher_subject_assignments;
create policy "Teacher update own allocations" on public.teacher_subject_assignments
  for update using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
  )
  with check (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
  );

drop policy if exists "Teacher delete own allocations" on public.teacher_subject_assignments;
create policy "Teacher delete own allocations" on public.teacher_subject_assignments
  for delete using (
    public.is_admin()
    or teacher_id = public.current_teacher_id()
  );

-- Atomic RPC for an approved teacher to claim an existing subject or create a new one and link division students
create or replace function public.teacher_add_own_subject_allocation(
  p_division_id uuid,
  p_academic_year_id uuid,
  p_semester_id uuid,
  p_existing_subject_id uuid default null,
  p_department_id uuid default null,
  p_course_id uuid default null,
  p_code text default null,
  p_name text default null,
  p_credits integer default 4,
  p_lecture_type text default 'Theory',
  p_total_planned_lectures integer default 40
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid;
  v_teacher_dept uuid;
  v_subject_id uuid := p_existing_subject_id;
  v_assignment_id uuid;
  v_course_id uuid := p_course_id;
  v_dept_id uuid := p_department_id;
begin
  v_teacher_id := public.current_teacher_id();
  if v_teacher_id is null then
    raise exception 'Only approved active teachers can add subject allocations';
  end if;

  if v_subject_id is null then
    select department_id into v_teacher_dept from public.teachers where id = v_teacher_id;
    v_dept_id := coalesce(v_dept_id, v_teacher_dept);
    if v_course_id is null then
      select course_id into v_course_id from public.semesters where id = p_semester_id;
    end if;

    if trim(coalesce(p_code, '')) = '' or trim(coalesce(p_name, '')) = '' then
      raise exception 'Subject code and subject name are required';
    end if;

    insert into public.subjects (
      department_id,
      course_id,
      semester_id,
      code,
      name,
      credits,
      lecture_type,
      total_planned_lectures,
      created_by_teacher_id
    )
    values (
      v_dept_id,
      v_course_id,
      p_semester_id,
      upper(trim(p_code)),
      trim(p_name),
      coalesce(p_credits, 4),
      coalesce(p_lecture_type, 'Theory'),
      p_total_planned_lectures,
      v_teacher_id
    )
    returning id into v_subject_id;
  end if;

  insert into public.teacher_subject_assignments (
    teacher_id,
    subject_id,
    division_id,
    academic_year_id,
    semester_id
  )
  values (
    v_teacher_id,
    v_subject_id,
    p_division_id,
    p_academic_year_id,
    p_semester_id
  )
  on conflict (teacher_id, subject_id, division_id, academic_year_id)
  do update set semester_id = excluded.semester_id
  returning id into v_assignment_id;

  -- Ensure active students in the selected division are enrolled so dashboards calculate percentages accurately
  insert into public.student_enrollments (
    student_id,
    subject_id,
    division_id,
    academic_year_id,
    semester_id,
    status
  )
  select
    s.id,
    v_subject_id,
    p_division_id,
    p_academic_year_id,
    p_semester_id,
    'active'
  from public.students s
  where s.division_id = p_division_id
    and s.is_active = true
  on conflict (student_id, subject_id, academic_year_id, semester_id) do nothing;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    'teacher',
    'TEACHER_SELF_ASSIGNED_SUBJECT',
    'teacher_subject_assignment',
    v_assignment_id,
    jsonb_build_object('teacher_id', v_teacher_id, 'subject_id', v_subject_id, 'division_id', p_division_id)
  );

  return v_assignment_id;
end;
$$;

grant execute on function public.teacher_add_own_subject_allocation(
  uuid, uuid, uuid, uuid, uuid, uuid, text, text, integer, text, integer
) to authenticated;
