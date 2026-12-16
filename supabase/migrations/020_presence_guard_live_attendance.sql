-- Attendify 020: Attendify PresenceGuard Live Attendance
-- Additive, non-destructive migration introducing:
--  1. Admin-controlled campus geofencing & attendance-device limits on institution_settings
--  2. Attendance-device authorization fields on trusted_devices + device approval/replacement requests
--  3. Live rotating QR & immutable campus snapshot columns on qr_attendance_tokens
--  4. Rich verification outcomes on qr_checkins & privacy-safe attempt logs (no raw student GPS coords stored)

-- 1. Campus & Attendance Security configuration on institution_settings
ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS enable_presence_guard boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS campus_name text NOT NULL DEFAULT 'Main Campus',
  ADD COLUMN IF NOT EXISTS campus_latitude double precision,
  ADD COLUMN IF NOT EXISTS campus_longitude double precision,
  ADD COLUMN IF NOT EXISTS campus_radius_meters integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS geofencing_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_location_accuracy_meters integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS approved_attendance_devices_limit integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS live_attendance_session_minutes integer NOT NULL DEFAULT 2;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'institution_settings_campus_lat_chk') THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_campus_lat_chk
      CHECK (campus_latitude IS NULL OR (campus_latitude BETWEEN -90 AND 90));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'institution_settings_campus_lng_chk') THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_campus_lng_chk
      CHECK (campus_longitude IS NULL OR (campus_longitude BETWEEN -180 AND 180));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'institution_settings_campus_radius_chk') THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_campus_radius_chk
      CHECK (campus_radius_meters BETWEEN 20 AND 5000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'institution_settings_max_accuracy_chk') THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_max_accuracy_chk
      CHECK (max_location_accuracy_meters BETWEEN 10 AND 1000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'institution_settings_att_devices_limit_chk') THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_att_devices_limit_chk
      CHECK (approved_attendance_devices_limit BETWEEN 1 AND 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'institution_settings_live_minutes_chk') THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_live_minutes_chk
      CHECK (live_attendance_session_minutes BETWEEN 1 AND 60);
  END IF;
END $$;

-- 2. Extend trusted_devices to distinguish login trust vs approved attendance devices
ALTER TABLE public.trusted_devices
  ADD COLUMN IF NOT EXISTS is_attendance_approved boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attendance_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS attendance_approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS attendance_device_revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS attendance_device_revoked_reason text;

CREATE INDEX IF NOT EXISTS idx_trusted_devices_attendance_active
  ON public.trusted_devices (user_id, attendance_approved_at DESC)
  WHERE is_trusted = true
    AND is_attendance_approved = true
    AND revoked_at IS NULL
    AND attendance_device_revoked_at IS NULL;

-- 3. Student Attendance Device Registration / Replacement Requests
CREATE TABLE IF NOT EXISTS public.attendance_device_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requested_device_id uuid REFERENCES public.trusted_devices(id) ON DELETE SET NULL,
  requested_device_label text,
  requested_ua_summary text,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reviewer_notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_att_dev_req_status_created
  ON public.attendance_device_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_att_dev_req_student
  ON public.attendance_device_requests (student_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_att_device_requests_updated_at ON public.attendance_device_requests;
CREATE TRIGGER trg_att_device_requests_updated_at
  BEFORE UPDATE ON public.attendance_device_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.attendance_device_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students read own attendance device requests" ON public.attendance_device_requests;
CREATE POLICY "Students read own attendance device requests"
  ON public.attendance_device_requests
  FOR SELECT
  USING (
    user_id = auth.uid()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('teacher', 'admin', 'hod') AND p.status = 'active'
    )
  );

DROP POLICY IF EXISTS "Admins and teachers manage attendance device requests" ON public.attendance_device_requests;
CREATE POLICY "Admins and teachers manage attendance device requests"
  ON public.attendance_device_requests
  FOR ALL
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'teacher' AND p.status = 'active'
    )
  )
  WITH CHECK (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'teacher' AND p.status = 'active'
    )
  );

-- 4. Upgrade qr_attendance_tokens for 5-second rotating PresenceGuard sessions + immutable campus snapshot
ALTER TABLE public.qr_attendance_tokens
  ADD COLUMN IF NOT EXISTS session_mode text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS rotation_seconds integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS qr_secret_salt text,
  ADD COLUMN IF NOT EXISTS started_at timestamptz DEFAULT timezone('utc', now()),
  ADD COLUMN IF NOT EXISTS ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS campus_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS teacher_notes text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qr_attendance_tokens_mode_chk') THEN
    ALTER TABLE public.qr_attendance_tokens
      ADD CONSTRAINT qr_attendance_tokens_mode_chk
      CHECK (session_mode IN ('legacy', 'presence_guard'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qr_attendance_tokens_rotation_chk') THEN
    ALTER TABLE public.qr_attendance_tokens
      ADD CONSTRAINT qr_attendance_tokens_rotation_chk
      CHECK (rotation_seconds BETWEEN 5 AND 60);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_qr_tokens_live_active
  ON public.qr_attendance_tokens (division_id, semester_id, is_active, expires_at DESC)
  WHERE finalized_session_id IS NULL;

-- 5. Extend qr_checkins with verification status, distance telemetry (never raw coords), and teacher assist trail
ALTER TABLE public.qr_checkins
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'verified',
  ADD COLUMN IF NOT EXISTS verification_method text NOT NULL DEFAULT 'automatic',
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS distance_meters integer,
  ADD COLUMN IF NOT EXISTS accuracy_meters integer,
  ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES public.trusted_devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assisted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assisted_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT timezone('utc', now());

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qr_checkins_ver_status_chk') THEN
    ALTER TABLE public.qr_checkins
      ADD CONSTRAINT qr_checkins_ver_status_chk
      CHECK (verification_status IN ('verified', 'pending_teacher', 'assisted_verified', 'rejected'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qr_checkins_ver_method_chk') THEN
    ALTER TABLE public.qr_checkins
      ADD CONSTRAINT qr_checkins_ver_method_chk
      CHECK (verification_method IN ('automatic', 'teacher_assisted'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_qr_checkins_token_status
  ON public.qr_checkins (qr_token_id, verification_status, checked_in_at DESC);

-- 6. Privacy-safe PresenceGuard check-in attempts ledger (zero raw latitude/longitude persisted)
CREATE TABLE IF NOT EXISTS public.presence_guard_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  qr_token_id uuid NOT NULL REFERENCES public.qr_attendance_tokens(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  trusted_device_id uuid REFERENCES public.trusted_devices(id) ON DELETE SET NULL,
  verification_outcome text NOT NULL CHECK (verification_outcome IN ('verified', 'pending_teacher', 'assisted_verified', 'rejected')),
  failure_code text,
  failure_reason text,
  distance_meters integer,
  reported_accuracy_meters integer,
  within_geofence boolean,
  device_verified boolean NOT NULL DEFAULT false,
  qr_window_slot bigint,
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolution_reason text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_attempts_token_created
  ON public.presence_guard_attempts (qr_token_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pg_attempts_student_created
  ON public.presence_guard_attempts (student_id, created_at DESC);

ALTER TABLE public.presence_guard_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students and staff read permitted presence attempts" ON public.presence_guard_attempts;
CREATE POLICY "Students and staff read permitted presence attempts"
  ON public.presence_guard_attempts
  FOR SELECT
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('teacher', 'admin', 'hod') AND p.status = 'active'
    )
    OR EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = presence_guard_attempts.student_id AND s.profile_id = auth.uid()
    )
  );

-- Explicit service_role grants for independent backend API routes
GRANT ALL PRIVILEGES ON public.attendance_device_requests TO service_role;
GRANT ALL PRIVILEGES ON public.presence_guard_attempts TO service_role;
