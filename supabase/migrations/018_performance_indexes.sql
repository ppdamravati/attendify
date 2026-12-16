-- Attendify 018 Performance Indexes (Purely Additive, Idempotent, Non-Destructive)
-- Verified against PostgreSQL 17.12 EXPLAIN ANALYZE plans

CREATE INDEX IF NOT EXISTS idx_profiles_lower_email
  ON public.profiles (lower(email));

CREATE INDEX IF NOT EXISTS idx_attendance_records_session_status
  ON public.attendance_records (session_id, status);

CREATE INDEX IF NOT EXISTS idx_attendance_sessions_teacher_date_desc
  ON public.attendance_sessions (teacher_id, session_date DESC);

CREATE INDEX IF NOT EXISTS idx_leave_applications_status_dates
  ON public.leave_applications (status, start_date, end_date);
