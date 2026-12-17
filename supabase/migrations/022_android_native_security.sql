-- Attendify 022: Native Android PKCE Authorization, Rotating Refresh Tokens,
-- Android Keystore Cryptographic Device Binding, and Native FCM Push Platform.
-- Strictly additive & non-destructive: preserves all existing users, attendance records, and web auth.

-- 1. Strict session channel separation (`web_cookie` vs `native_bearer`)
ALTER TABLE public.auth_sessions
  ADD COLUMN IF NOT EXISTS auth_channel text NOT NULL DEFAULT 'web_cookie';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_channel_chk'
  ) THEN
    ALTER TABLE public.auth_sessions
      ADD CONSTRAINT auth_sessions_channel_chk
      CHECK (auth_channel IN ('web_cookie', 'native_bearer'));
  END IF;
END $$;

-- 2. Single-use PKCE authorization codes for native Android Chrome Custom Tabs auth flow
CREATE TABLE IF NOT EXISTS public.native_auth_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.auth_sessions(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL DEFAULT 'S256' CHECK (code_challenge_method = 'S256'),
  state_hash text NOT NULL,
  aal_level text NOT NULL DEFAULT 'aal1' CHECK (aal_level IN ('aal1', 'aal2')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_native_auth_codes_user_expires
  ON public.native_auth_codes (user_id, expires_at DESC);

ALTER TABLE public.native_auth_codes ENABLE ROW LEVEL SECURITY;

-- 3. Rotating native refresh credentials with theft/replay family revocation
CREATE TABLE IF NOT EXISTS public.native_refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.auth_sessions(id) ON DELETE SET NULL,
  trusted_device_id uuid REFERENCES public.trusted_devices(id) ON DELETE SET NULL,
  token_hash text NOT NULL UNIQUE,
  parent_token_id uuid REFERENCES public.native_refresh_tokens(id) ON DELETE SET NULL,
  keystore_key_id text,
  device_label text,
  aal_level text NOT NULL DEFAULT 'aal1' CHECK (aal_level IN ('aal1', 'aal2')),
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_native_refresh_family
  ON public.native_refresh_tokens (family_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_native_refresh_user_active
  ON public.native_refresh_tokens (user_id, revoked_at, expires_at DESC);

ALTER TABLE public.native_refresh_tokens ENABLE ROW LEVEL SECURITY;

-- 4. Android Keystore hardware-backed ECDSA public key binding on trusted_devices
ALTER TABLE public.trusted_devices
  ADD COLUMN IF NOT EXISTS device_platform text NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS keystore_key_id text,
  ADD COLUMN IF NOT EXISTS device_public_key_spki text,
  ADD COLUMN IF NOT EXISTS hardware_backed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS security_level text,
  ADD COLUMN IF NOT EXISTS key_bound_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trusted_devices_platform_chk'
  ) THEN
    ALTER TABLE public.trusted_devices
      ADD CONSTRAINT trusted_devices_platform_chk
      CHECK (device_platform IN ('web', 'android_native'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_trusted_devices_active_keystore_key
  ON public.trusted_devices (keystore_key_id)
  WHERE keystore_key_id IS NOT NULL
    AND revoked_at IS NULL
    AND attendance_device_revoked_at IS NULL;

-- 5. Allow `android_native` platform in Firebase Cloud Messaging token registry
ALTER TABLE public.push_device_tokens
  DROP CONSTRAINT IF EXISTS push_device_tokens_platform_check;

ALTER TABLE public.push_device_tokens
  ADD CONSTRAINT push_device_tokens_platform_check
  CHECK (platform IN ('web', 'android_pwa', 'ios_pwa', 'desktop_pwa', 'android_native'));

-- 6. Grants for server API role
GRANT ALL ON public.native_auth_codes TO service_role;
GRANT ALL ON public.native_refresh_tokens TO service_role;
