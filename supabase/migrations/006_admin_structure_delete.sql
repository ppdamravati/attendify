-- Attendify: Authorized Admin Structure Cascade Delete Helper
-- Run in Supabase Dashboard -> SQL Editor (optional if you want Force Delete across linked records).

create or replace function public.admin_cascade_delete_structure(
  p_entity text,
  p_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entity text := lower(trim(coalesce(p_entity, '')));
begin
  if not public.is_admin() then
    raise exception 'Only administrators can delete institutional structures';
  end if;

  if v_entity = 'department' then
    delete from public.attendance_sessions
    where subject_id in (select id from public.subjects where department_id = p_id)
       or teacher_id in (select id from public.teachers where department_id = p_id)
       or semester_id in (
         select s.id from public.semesters s
         join public.courses c on c.id = s.course_id
         where c.department_id = p_id
       );

    delete from public.students
    where course_id in (select id from public.courses where department_id = p_id);

    delete from public.subjects where department_id = p_id;
    delete from public.teacher_invitations where department_id = p_id;
    delete from public.teachers where department_id = p_id;
    delete from public.courses where department_id = p_id;
    delete from public.departments where id = p_id;

  elsif v_entity = 'course' then
    delete from public.attendance_sessions
    where subject_id in (select id from public.subjects where course_id = p_id)
       or semester_id in (select id from public.semesters where course_id = p_id);

    delete from public.students where course_id = p_id;
    delete from public.subjects where course_id = p_id;
    delete from public.semesters where course_id = p_id;
    delete from public.courses where id = p_id;

  elsif v_entity = 'academic_year' then
    delete from public.attendance_sessions
    where academic_year_id = p_id
       or semester_id in (select id from public.semesters where academic_year_id = p_id);

    delete from public.students where academic_year_id = p_id;
    delete from public.semesters where academic_year_id = p_id;
    delete from public.academic_years where id = p_id;

  elsif v_entity = 'semester' then
    delete from public.attendance_sessions where semester_id = p_id;
    delete from public.students where semester_id = p_id;
    delete from public.subjects where semester_id = p_id;
    delete from public.semesters where id = p_id;

  elsif v_entity = 'division' then
    delete from public.attendance_sessions where division_id = p_id;
    delete from public.students where division_id = p_id;
    delete from public.divisions where id = p_id;

  elsif v_entity = 'batch' then
    update public.students set batch_id = null where batch_id = p_id;
    update public.timetable_entries set batch_id = null where batch_id = p_id;
    update public.attendance_sessions set batch_id = null where batch_id = p_id;
    delete from public.batches where id = p_id;

  elsif v_entity = 'subject' then
    delete from public.attendance_sessions where subject_id = p_id;
    delete from public.subjects where id = p_id;

  elsif v_entity = 'time_slot' then
    delete from public.attendance_sessions where time_slot_id = p_id;
    delete from public.timetable_entries where time_slot_id = p_id;
    delete from public.time_slots where id = p_id;

  else
    raise exception 'Unsupported structure entity: %', v_entity;
  end if;

  insert into public.activity_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    'admin',
    'STRUCTURE_CASCADE_DELETED',
    v_entity,
    p_id,
    jsonb_build_object('entity', v_entity)
  );
end;
$$;

grant execute on function public.admin_cascade_delete_structure(text, uuid) to authenticated;
