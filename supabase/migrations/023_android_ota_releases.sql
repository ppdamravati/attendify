-- Attendify Android Self-Hosted OTA Live Updates & Release Management
-- Non-destructive additive migration preserving all existing academic, auth, and attendance tables.

BEGIN;

CREATE TABLE IF NOT EXISTS public.android_ota_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('staging', 'production')),
  bundle_version text NOT NULL,
  bundle_version_code integer NOT NULL CHECK (bundle_version_code >= 1),
  min_native_version_code integer NOT NULL DEFAULT 1 CHECK (min_native_version_code >= 1),
  max_native_version_code integer NULL CHECK (max_native_version_code IS NULL OR max_native_version_code >= min_native_version_code),
  required_plugins jsonb NOT NULL DEFAULT '[]'::jsonb,
  bundle_url text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-fA-F0-9]{64}$'),
  ecdsa_signature text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  release_notes text NOT NULL DEFAULT '',
  is_mandatory boolean NOT NULL DEFAULT false,
  rollout_percent integer NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'disabled', 'rolled_back')),
  rollback_reason text NULL,
  published_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT android_ota_releases_channel_code_unique UNIQUE (channel, bundle_version_code)
);

CREATE INDEX IF NOT EXISTS idx_android_ota_releases_channel_status_code
  ON public.android_ota_releases (channel, status, bundle_version_code DESC);

CREATE TABLE IF NOT EXISTS public.android_apk_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_name text NOT NULL,
  version_code integer NOT NULL CHECK (version_code >= 1),
  min_supported_version_code integer NOT NULL DEFAULT 1 CHECK (min_supported_version_code >= 1),
  file_name text NOT NULL,
  download_url text NOT NULL,
  release_page_url text NOT NULL,
  checksums_url text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-fA-F0-9]{64}$'),
  signing_cert_sha256 text NOT NULL CHECK (signing_cert_sha256 ~ '^[a-fA-F0-9]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  size_label text NOT NULL,
  release_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_mandatory boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  published_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT android_apk_releases_version_code_unique UNIQUE (version_code)
);

CREATE INDEX IF NOT EXISTS idx_android_apk_releases_active_code
  ON public.android_apk_releases (is_active, version_code DESC);

CREATE TABLE IF NOT EXISTS public.android_ota_device_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  device_id text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('staging', 'production')),
  app_version_code integer NOT NULL,
  from_bundle_code integer NOT NULL DEFAULT 0,
  target_bundle_version text NOT NULL,
  target_bundle_code integer NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('checked', 'downloaded', 'verified', 'staged', 'activated', 'confirmed', 'rolled_back', 'rejected')),
  details text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_android_ota_device_events_created_at
  ON public.android_ota_device_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_android_ota_device_events_channel_type
  ON public.android_ota_device_events (channel, event_type, created_at DESC);

ALTER TABLE public.android_ota_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.android_apk_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.android_ota_device_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.android_ota_releases FROM anon, authenticated;
REVOKE ALL ON TABLE public.android_apk_releases FROM anon, authenticated;
REVOKE ALL ON TABLE public.android_ota_device_events FROM anon, authenticated;

DROP POLICY IF EXISTS android_ota_releases_deny_client ON public.android_ota_releases;
CREATE POLICY android_ota_releases_deny_client ON public.android_ota_releases
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS android_apk_releases_deny_client ON public.android_apk_releases;
CREATE POLICY android_apk_releases_deny_client ON public.android_apk_releases
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS android_ota_device_events_deny_client ON public.android_ota_device_events;
CREATE POLICY android_ota_device_events_deny_client ON public.android_ota_device_events
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

GRANT ALL ON TABLE public.android_ota_releases TO service_role;
GRANT ALL ON TABLE public.android_apk_releases TO service_role;
GRANT ALL ON TABLE public.android_ota_device_events TO service_role;

COMMIT;
