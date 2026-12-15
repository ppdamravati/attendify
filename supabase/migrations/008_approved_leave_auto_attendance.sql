-- Attendify: Automatic Approved Leave Sync Across All Subjects for Leave Date Range
-- 1. Approving a leave application updates all existing attendance records in [start_date, end_date] to 'approved_leave'.
-- 2. Submitting new attendance on any date within an approved leave automatically marks that student 'approved_leave'.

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
  v_updated_count integer := 0;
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

  -- Automatically set all existing subject attendance records within the leave dates to 'approved_leave'
  if p_decision = 'approved' then
    update public.attendance_records ar
    set status = 'approved_leave',
        remarks = coalesce(nullif(trim(ar.remarks), ''), format('Auto-marked from approved %s leave', replace(v_leave.leave_type, '_', ' '))),
        updated_at = timezone('utc', now())
    from public.attendance_sessions sess
    where ar.session_id = sess.id
      and ar.student_id = v_leave.student_id
      and sess.session_date between v_leave.start_date and v_leave.end_date
      and ar.status <> 'approved_leave';

    get diagnostics v_updated_count = row_count;
  end if;

  select profile_id into v_student_profile from public.students where id = v_leave.student_id;
  if v_student_profile is not null then
    insert into public.notifications (user_id, title, message, category, link)
    values (
      v_student_profile,
      format('Leave Request %s', initcap(replace(p_decision, '_', ' '))),
      case
        when p_decision = 'approved' and v_updated_count > 0 then
          format(
            'Your %s leave (%s to %s) was approved and %s recorded lecture(s) were automatically marked Approved Leave.',
            replace(v_leave.leave_type, '_', ' '), v_leave.start_date, v_leave.end_date, v_updated_count
          )
        else
          format(
            'Your %s leave (%s to %s) is now %s.',
            replace(v_leave.leave_type, '_', ' '), v_leave.start_date, v_leave.end_date, replace(p_decision, '_', ' ')
          )
      end,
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
    jsonb_build_object('student_id', v_leave.student_id, 'auto_updated_records', v_updated_count)
  );
end;
$$;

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
  v_remark text;
  v_has_approved_leave boolean;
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
    v_remark := nullif(trim(v_rec->>'remarks'), '');

    if v_status not in ('present', 'absent', 'late', 'approved_leave') then
      raise exception 'Invalid attendance status: %', v_status;
    end if;

    -- Automatically mark as 'approved_leave' if student has an approved leave covering p_session_date
    select exists (
      select 1 from public.leave_applications la
      where la.student_id = v_student_id
        and la.status = 'approved'
        and p_session_date between la.start_date and la.end_date
    ) into v_has_approved_leave;

    if v_has_approved_leave then
      v_status := 'approved_leave';
      v_remark := coalesce(v_remark, 'Auto-marked from approved leave');
    end if;

    insert into public.attendance_records (session_id, student_id, status, remarks)
    values (v_session_id, v_student_id, v_status, v_remark);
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
