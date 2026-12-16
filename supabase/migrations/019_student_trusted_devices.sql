-- Attendify 019: Persistent Cryptographic Student Trusted-Device Credentials
-- Additive, non-destructive migration adding HttpOnly token hashes, expiration,
-- revocation tracking, browser summary metadata, and configurable trust validity.

ALTER TABLE public.trusted_devices
  ADD COLUMN IF NOT EXISTS token_hash text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_verified_otp_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_reason text,
  ADD COLUMN IF NOT EXISTS user_agent_summary text;

ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS student_trusted_device_days integer NOT NULL DEFAULT 90;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'institution_settings_trusted_device_days_chk'
  ) THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_trusted_device_days_chk
      CHECK (student_trusted_device_days BETWEEN 1 AND 365);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_trusted_devices_token_hash
  ON public.trusted_devices (token_hash)
  WHERE token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trusted_devices_user_active
  ON public.trusted_devices (user_id, last_seen_at DESC)
  WHERE is_trusted = true AND revoked_at IS NULL;
