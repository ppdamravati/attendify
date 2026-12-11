-- Attendify: Initial Normalized PostgreSQL Schema (20 Tables)
-- Run in Supabase SQL Editor or via `supabase db push`

create extension if not exists "pgcrypto";

-- Shared updated_at trigger function
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  role text not null check (role in ('admin', 'teacher', 'student')),
  avatar_url text,
  phone text,
  status text not null default 'active' check (status in ('active', 'inactive', 'suspended')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 2. departments
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  head_name text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 3. courses
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  code text not null unique,
  name text not null,
  duration_years integer not null default 4 check (duration_years between 1 and 6),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 4. academic_years
create table if not exists public.academic_years (
  id uuid primary key default gen_random_uuid(),
  label text not null unique,
  start_date date not null,
  end_date date not null,
  is_current boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (end_date > start_date)
);

-- 5. semesters
create table if not exists public.semesters (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  semester_number integer not null check (semester_number between 1 and 12),
  name text not null,
  start_date date,
  end_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (course_id, academic_year_id, semester_number)
);

-- 6. divisions
create table if not exists public.divisions (
  id uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters(id) on delete cascade,
  name text not null,
  capacity integer not null default 60 check (capacity > 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (semester_id, name)
);

-- 7. teachers
create table if not exists public.teachers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  faculty_id text not null unique,
  department_id uuid not null references public.departments(id) on delete restrict,
  designation text default 'Assistant Professor',
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 8. students
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete set null,
  full_name text not null,
  email text not null unique,
  roll_number text not null,
  prn_number text not null unique,
  course_id uuid not null references public.courses(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  division_id uuid not null references public.divisions(id) on delete restrict,
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'rejected')),
  is_active boolean not null default true,
  avatar_url text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (division_id, roll_number)
);

-- 9. subjects
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  course_id uuid not null references public.courses(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  code text not null unique,
  name text not null,
  credits integer not null default 4 check (credits between 1 and 10),
  lecture_type text not null default 'Theory' check (lecture_type in ('Theory', 'Practical', 'Tutorial')),
  total_planned_lectures integer check (total_planned_lectures is null or total_planned_lectures >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 10. teacher_subject_assignments
create table if not exists public.teacher_subject_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  division_id uuid not null references public.divisions(id) on delete cascade,
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (teacher_id, subject_id, division_id, academic_year_id)
);

-- 11. student_enrollments
create table if not exists public.student_enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  division_id uuid not null references public.divisions(id) on delete cascade,
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'dropped')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (student_id, subject_id, academic_year_id, semester_id)
);

-- 12. time_slots
create table if not exists public.time_slots (
  id uuid primary key default gen_random_uuid(),
  label text not null unique,
  start_time time not null,
  end_time time not null,
  sort_order integer not null default 1,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (end_time > start_time)
);

-- 13. timetable_entries
create table if not exists public.timetable_entries (
  id uuid primary key default gen_random_uuid(),
  division_id uuid not null references public.divisions(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  time_slot_id uuid not null references public.time_slots(id) on delete restrict,
  day_of_week integer not null check (day_of_week between 1 and 6),
  room_number text not null,
  lecture_type text not null default 'Theory' check (lecture_type in ('Theory', 'Practical', 'Tutorial')),
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled', 'rescheduled')),
  rescheduled_date date,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (division_id, day_of_week, time_slot_id)
);

-- 14. attendance_sessions
create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete restrict,
  subject_id uuid not null references public.subjects(id) on delete restrict,
  division_id uuid not null references public.divisions(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  session_date date not null,
  time_slot_id uuid not null references public.time_slots(id) on delete restrict,
  lecture_type text not null check (lecture_type in ('Theory', 'Practical', 'Tutorial')),
  topic_covered text,
  submission_status text not null default 'submitted' check (submission_status in ('submitted', 'locked')),
  submitted_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Duplicate session prevention at database level
  unique (subject_id, division_id, session_date, time_slot_id)
);

-- 15. attendance_records
create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null check (status in ('present', 'absent', 'late')),
  remarks text,
  marked_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Duplicate student record prevention per session
  unique (session_id, student_id)
);

-- 16. attendance_corrections
create table if not exists public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.attendance_records(id) on delete cascade,
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  teacher_id uuid not null references public.teachers(id) on delete restrict,
  requested_by uuid not null references public.profiles(id) on delete restrict,
  original_status text not null check (original_status in ('present', 'absent', 'late')),
  updated_status text not null check (updated_status in ('present', 'absent', 'late')),
  reason text not null check (length(trim(reason)) >= 5),
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (original_status <> updated_status)
);

-- 17. notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  message text not null,
  category text not null default 'system' check (category in ('attendance', 'shortage', 'correction', 'timetable', 'approval', 'system')),
  link text,
  is_read boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

-- 18. activity_logs
create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('admin', 'teacher', 'student', 'system')),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

-- 19. institution_settings
create table if not exists public.institution_settings (
  id uuid primary key default gen_random_uuid(),
  institution_name text not null default 'Attendify Institute of Technology',
  institution_code text not null default 'AIT-01',
  min_attendance_percentage numeric(5,2) not null default 75.00 check (min_attendance_percentage between 0 and 100),
  warning_threshold_percentage numeric(5,2) not null default 80.00 check (warning_threshold_percentage between 0 and 100),
  late_policy text not null default 'count_as_present' check (late_policy in ('count_as_present', 'count_as_half', 'count_as_absent')),
  require_correction_approval boolean not null default true,
  allow_student_self_registration boolean not null default true,
  timezone text not null default 'Asia/Kolkata',
  updated_at timestamptz not null default timezone('utc', now())
);

-- 20. academic_calendar
create table if not exists public.academic_calendar (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  event_date date not null,
  title text not null,
  event_type text not null default 'holiday' check (event_type in ('holiday', 'exam', 'working_day', 'event')),
  affects_attendance boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  unique (academic_year_id, event_date, title)
);

-- Performance indexes
create index if not exists idx_students_division on public.students(division_id);
create index if not exists idx_students_profile on public.students(profile_id);
create index if not exists idx_teachers_profile on public.teachers(profile_id);
create index if not exists idx_assignments_teacher on public.teacher_subject_assignments(teacher_id);
create index if not exists idx_enrollments_student on public.student_enrollments(student_id);
create index if not exists idx_enrollments_subject_div on public.student_enrollments(subject_id, division_id);
create index if not exists idx_timetable_division_day on public.timetable_entries(division_id, day_of_week);
create index if not exists idx_timetable_teacher_day on public.timetable_entries(teacher_id, day_of_week);
create index if not exists idx_sessions_teacher_date on public.attendance_sessions(teacher_id, session_date);
create index if not exists idx_sessions_div_sub_date on public.attendance_sessions(division_id, subject_id, session_date);
create index if not exists idx_records_session on public.attendance_records(session_id);
create index if not exists idx_records_student on public.attendance_records(student_id);
create index if not exists idx_corrections_status on public.attendance_corrections(approval_status);
create index if not exists idx_notifications_user_read on public.notifications(user_id, is_read, created_at desc);
create index if not exists idx_activity_logs_created on public.activity_logs(created_at desc);

-- Updated_at triggers
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'departments', 'courses', 'academic_years', 'semesters', 'divisions',
    'teachers', 'students', 'subjects', 'teacher_subject_assignments', 'student_enrollments',
    'time_slots', 'timetable_entries', 'attendance_sessions', 'attendance_records',
    'attendance_corrections', 'institution_settings'
  ]
  loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format(
      'create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      t, t
    );
  end loop;
end $$;
