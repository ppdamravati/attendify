-- Attendify Development & Testing Seed Data
-- NOTE: Keep separate from production! Do NOT run this in a live production database unless setting up a sandbox.
-- Uses fictional @example.edu records for development & verification testing.

-- Default institution settings (safe to run once)
insert into public.institution_settings (
  institution_name, institution_code, min_attendance_percentage, warning_threshold_percentage,
  late_policy, require_correction_approval, allow_student_self_registration, timezone
)
select
  'Attendify Institute of Technology', 'AIT-2026', 75.00, 80.00,
  'count_as_present', true, true, 'Asia/Kolkata'
where not exists (select 1 from public.institution_settings);

-- Departments
insert into public.departments (code, name, head_name) values
  ('CSE', 'Computer Science & Engineering', 'Dr. A. Kulkarni'),
  ('IT', 'Information Technology', 'Dr. R. Deshmukh'),
  ('ECE', 'Electronics & Communication', 'Prof. S. Nair')
on conflict (code) do nothing;

-- Courses
insert into public.courses (department_id, code, name, duration_years)
select d.id, 'BTECH-CSE', 'B.Tech Computer Science & Engineering', 4
from public.departments d where d.code = 'CSE'
on conflict (code) do nothing;

insert into public.courses (department_id, code, name, duration_years)
select d.id, 'BTECH-IT', 'B.Tech Information Technology', 4
from public.departments d where d.code = 'IT'
on conflict (code) do nothing;

-- Academic Years
insert into public.academic_years (label, start_date, end_date, is_current) values
  ('2026-27', '2026-07-01', '2027-05-31', true)
on conflict (label) do nothing;

-- Semesters
insert into public.semesters (course_id, academic_year_id, semester_number, name, start_date, end_date, is_active)
select c.id, ay.id, 5, 'Semester 5 (TY)', '2026-07-15', '2026-12-20', true
from public.courses c, public.academic_years ay
where c.code = 'BTECH-CSE' and ay.label = '2026-27'
on conflict (course_id, academic_year_id, semester_number) do nothing;

insert into public.semesters (course_id, academic_year_id, semester_number, name, start_date, end_date, is_active)
select c.id, ay.id, 3, 'Semester 3 (SY)', '2026-07-15', '2026-12-20', true
from public.courses c, public.academic_years ay
where c.code = 'BTECH-IT' and ay.label = '2026-27'
on conflict (course_id, academic_year_id, semester_number) do nothing;

-- Divisions
insert into public.divisions (semester_id, name, capacity)
select s.id, div_name, 60
from public.semesters s
join public.courses c on c.id = s.course_id
cross join (values ('Division A'), ('Division B')) as d(div_name)
where c.code = 'BTECH-CSE' and s.semester_number = 5
on conflict (semester_id, name) do nothing;

-- Subjects
insert into public.subjects (department_id, course_id, semester_id, code, name, credits, lecture_type, total_planned_lectures)
select c.department_id, c.id, s.id, v.code, v.name, v.credits, v.lecture_type, v.planned
from public.courses c
join public.semesters s on s.course_id = c.id
cross join (values
  ('CS501', 'Database Management Systems', 4, 'Theory', 40),
  ('CS502', 'Operating Systems', 4, 'Theory', 40),
  ('CS503', 'Computer Networks', 4, 'Theory', 36),
  ('CS504L', 'DBMS & Web Lab', 2, 'Practical', 24),
  ('CS505', 'Software Engineering', 3, 'Tutorial', 30)
) as v(code, name, credits, lecture_type, planned)
where c.code = 'BTECH-CSE' and s.semester_number = 5
on conflict (code) do nothing;

-- Time Slots (Configurable institutional schedule)
insert into public.time_slots (label, start_time, end_time, sort_order, is_active) values
  ('Slot 1 (09:00 - 10:00)', '09:00', '10:00', 1, true),
  ('Slot 2 (10:00 - 11:00)', '10:00', '11:00', 2, true),
  ('Slot 3 (11:15 - 12:15)', '11:15', '12:15', 3, true),
  ('Slot 4 (12:15 - 01:15)', '12:15', '13:15', 4, true),
  ('Slot 5 (02:00 - 03:00)', '14:00', '15:00', 5, true),
  ('Slot 6 (03:00 - 04:00)', '15:00', '16:00', 6, true)
on conflict (label) do nothing;

-- Academic Calendar sample events
insert into public.academic_calendar (academic_year_id, event_date, title, event_type, affects_attendance)
select ay.id, v.event_date::date, v.title, v.event_type, v.affects
from public.academic_years ay
cross join (values
  ('2026-08-15', 'Independence Day', 'holiday', true),
  ('2026-10-02', 'Gandhi Jayanti', 'holiday', true),
  ('2026-10-19', 'Mid-Semester Examinations Begin', 'exam', false)
) as v(event_date, title, event_type, affects)
where ay.label = '2026-27'
on conflict (academic_year_id, event_date, title) do nothing;

-- Sample pre-seeded student enrollment records (for testing verified registration linking)
insert into public.students (
  full_name, email, roll_number, prn_number, course_id, academic_year_id, semester_id, division_id, verification_status
)
select
  v.full_name, v.email, v.roll_no, v.prn,
  c.id, ay.id, s.id, d.id, 'verified'
from public.courses c
join public.academic_years ay on ay.label = '2026-27'
join public.semesters s on s.course_id = c.id and s.academic_year_id = ay.id and s.semester_number = 5
join public.divisions d on d.semester_id = s.id and d.name = 'Division A'
cross join (values
  ('Aarav Sharma', 'aarav.sharma@example.edu', 'CSE5A01', 'PRN2024001'),
  ('Diya Patel', 'diya.patel@example.edu', 'CSE5A02', 'PRN2024002'),
  ('Kabir Verma', 'kabir.verma@example.edu', 'CSE5A03', 'PRN2024003'),
  ('Meera Nair', 'meera.nair@example.edu', 'CSE5A04', 'PRN2024004'),
  ('Rohan Joshi', 'rohan.joshi@example.edu', 'CSE5A05', 'PRN2024005')
) as v(full_name, email, roll_no, prn)
where c.code = 'BTECH-CSE'
on conflict (prn_number) do nothing;

-- Enroll seeded students in all Semester 5 subjects
insert into public.student_enrollments (student_id, subject_id, division_id, academic_year_id, semester_id, status)
select st.id, sub.id, st.division_id, st.academic_year_id, st.semester_id, 'active'
from public.students st
join public.subjects sub on sub.semester_id = st.semester_id
where st.prn_number like 'PRN2024%'
on conflict (student_id, subject_id, academic_year_id, semester_id) do nothing;
