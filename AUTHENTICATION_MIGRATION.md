# Attendify 5.0 Authentication Migration & Rollback Strategy

## 1. Non-Destructive Transition Architecture

Attendify 5.0 introduces a complete independent server authentication stack (`server/routes/authRoutes.ts`, PostgreSQL tables in `014_attendify_5_independent_auth.sql`) **without deleting or disrupting** existing `auth.users`, `profiles`, `students`, `teachers`, or attendance records.

### How Existing Accounts Migrate Smoothly

1. **Pre-Migration Accounts**: All existing `profiles` rows keep their UUID primary keys and academic links (`students.profile_id`, `teachers.profile_id`, `attendance_sessions.teacher_id`).
2. **Just-In-Time Argon2id Migration on Login (`/api/auth/login`)**:
   - Never attempts to extract or read Supabase Auth bcrypt hashes directly.
   - When an existing user signs in at `/login` and has no row in `public.auth_credentials` yet, `/api/auth/login` delegates password validation **once** to the existing Supabase Auth bridge (`signInWithPassword`), immediately hashes the verified password with **Argon2id** into `public.auth_credentials` (`legacy_supabase_migrated = true`), and issues an Attendify `HttpOnly` opaque session cookie (`attendify_sid`).
3. **New Student Registrations (`/register`)**:
   - Go 100% through Attendify 5.0 Independent Auth (Brevo API 6-digit HMAC OTP -> Argon2id hash -> `student_registration_applications` -> Admin approval), creating zero new dependencies on Supabase Auth.
4. **Password Recovery Fallback (`/forgot-password`)**:
   - Any legacy user who cannot sign in through the bridge resets their password via Brevo OTP, creating a fresh Argon2id hash directly in `auth_credentials`.

---

## 2. Phased Cutover & Rollback Plan

| Phase | Action | Verification Gate |
|---|---|---|
| **Stage 1 (Current)** | Deploy `014_attendify_5_independent_auth.sql` + Vercel `/api/*` + Brevo API | Zero downtime; both new Argon2id sessions and legacy transition bridge work |
| **Stage 2 (Staging/Pilot)** | Verify admin MFA (`AAL2`), student 4-step OTP, and all existing user sign-ins populate `auth_credentials` | Check `auth_credentials` coverage in Admin Security Center |
| **Stage 3 (Approved Cutover)** | Upon explicit stakeholder approval, disable legacy Supabase Auth email/password sign-ins and route remaining data operations strictly through `/api/*` trusted roles | Complete security & attendance regression suite |
| **Rollback Procedure** | Set `AuthContext` login route fallback back to direct Supabase Auth client (`signInWithPassword`) without dropping any database tables or attendance records | Restores pre-cutover auth in < 2 minutes; zero data loss |
