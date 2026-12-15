# Attendify 5.0 Database Security Architecture

## 1. Non-Destructive Schema Extensions (`014_attendify_5_independent_auth.sql`)

| Table | Purpose | Exposure Policy |
|---|---|---|
| `auth_credentials` | Argon2id hashes & lockout counters | RLS enabled with ZERO `anon`/`authenticated` policies; server-only |
| `auth_sessions` | Opaque `attendify_sid` HMAC digests, CSRF token, AAL2 state | Server-only (`service_role` client in `server/`) |
| `otp_challenges` | Keyed HMAC-SHA256 OTPs & short-lived authorization tokens | Server-only; plaintext OTP never stored |
| `mfa_totp_factors` | AES-256-GCM encrypted TOTP secrets + `last_used_timestep` | Server-only |
| `mfa_recovery_codes` | Single-use backup code HMACs | Server-only |
| `student_registration_applications` | Pending onboarding queue with `application_ref` & enrollment match | Admin & owner read only |
| `security_audit_logs` | Immutable audit events (`trg_immutable_security_audit_logs`) | Admin read only; UPDATE/DELETE blocked by trigger |
| `email_delivery_logs` | Masked delivery outcomes & Brevo HTTP status | Admin read only |

---

## 2. Trusted Backend Authorization Boundary

- Sensitive authentication, registration, session management, Admin Security Center, and Brevo email routes execute exclusively inside our trusted server layer (`server/*` -> `api/[...route].ts`) using `SUPABASE_URL` + `SUPABASE_SECRET_KEY`.
- `api/dataRoutes` (`/api/db/query`) enforces opaque session verification, `status = 'active'`, CSRF verification, and per-role/student scoping on backend requests.
- Private files remain inside Supabase Storage bucket `attendify-private` (`public = false`) via short-lived signed URLs.
