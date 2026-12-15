# Attendify 5.0 Independent Authentication & Lifecycle Flow

## 1. Universal Sign-In (`/login` -> `POST /api/auth/login`)

1. Distributed rate-limiting (`auth_rate_limits`) + Cloudflare Turnstile check above threshold.
2. Password verification via **Argon2id** (`@noble/hashes/argon2.js`, `m=19456`, `t=2`, `p=1`) in `auth_credentials` (or safe 1-time legacy migration check on pre-existing accounts). Generic error returned on invalid credentials to prevent enumeration.
3. Account status check:
   - `suspended` / `disabled` / `inactive` / `rejected` -> routed to `/account/restricted`.
   - `pending_admin_approval` / `pending` / `pending_email_verification` / `pending_password_setup` -> routed to `/account/pending` (dashboard routes blocked).
4. **Encrypted TOTP MFA (`mfa_totp_factors`)**: When enrolled (mandatory for Administrators when `require_admin_mfa = true`), issues a short-lived **restricted session** until 6-digit authenticator code (replay-protected via `last_used_timestep`) or single-use backup recovery code upgrades session to `aal2` and rotates token.
5. **Brevo Login Email Verification**: Triggered by new browser/device fingerprint, enforced institutional policy, or user opt-in (`login_email_verification_enabled`). Issues HMAC-bound 6-digit OTP via `login_verification_code` Brevo template; never bypasses Admin MFA.
6. Issues first-party `HttpOnly; Secure; SameSite=Lax` opaque cookie (`attendify_sid`) stored only as HMAC-SHA256 digest in `auth_sessions`, paired with in-memory `X-Attendify-CSRF` protection.

---

## 2. Four-Stage Student Registration (`/register`)

1. **Stage 1 — Your Details** (`POST /api/auth/register/start`): Validates fields + Turnstile + duplicate PRN/email checks, generates CSPRNG 6-digit OTP bound by `OTP_HMAC_SECRET`, dispatches Brevo `verification_otp`.
2. **Stage 2 — Verify Email** (`POST /api/auth/register/verify-otp`): 6 numeric inputs, 5-minute TTL, max 5 attempts, 60s resend cooldown, constant-time HMAC check, atomic single-use consumption -> returns server-bound `registrationToken`.
3. **Stage 3 — Secure Password** (`POST /api/auth/register/complete`): Validates password strength (`>= 12` chars, 15+ recommended standalone, 64+ passphrases supported), hashes with Argon2id, saves `pending_admin_approval` profile + `student_registration_applications`, sends Brevo `registration_submitted`, redirects to `/account/pending`.
4. **Stage 4 — Institution Approval** (`/admin/registrations` -> `POST /api/admin/registrations/review`): Admin inspects enrollment match & duplicate checks, approves (activates student + auto-enrolls semester subjects + sends Brevo `account_approved`) or rejects with mandatory guidance (`account_rejected`).
