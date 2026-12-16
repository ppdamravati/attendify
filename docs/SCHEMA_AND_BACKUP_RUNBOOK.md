# Attendify Database Schema, Migration Policy & Backup/Restore Runbook

This runbook provides a sanitized architecture reference for Attendify's PostgreSQL schema, repository hygiene policy (`.gitignore`), backup snapshot verification, and disaster recovery procedures. No credentials, connection strings, SQL dumps, or personal student data are stored in this document.

---

## 1. Repository Hygiene & Why `supabase/` / `*.sql` Are Gitignored

Per institutional security policy (`.gitignore` lines 33–35), local SQL migration scripts (`supabase/`, `*.sql`) are excluded from version control in the public/shared repository to ensure internal database functions, RPC implementation details, and institutional schema internals are not exposed directly on GitHub.

### Sanitized Verification of Local Migration Artifacts

A static secret scan across all 16 local SQL migration files (`001_initial_schema.sql` through `016_...sql`) confirmed:
- **Zero** hardcoded API keys, Brevo tokens (`xkeysib-`), JWT secrets, service-role keys, or plaintext passwords.
- Password hashes, opaque session HMAC digests, TOTP secrets, recovery code digests, and OTP challenge HMACs live in hardened server-only tables (`auth_credentials`, `auth_sessions`, `otp_challenges`, `mfa_totp_factors`, `mfa_recovery_codes`, `auth_rate_limits`) which are:
  1. Explicitly listed in `HARD_BLOCKED_TABLES` inside `server/routes/dbGateway.ts` (blocked with HTTP `403` for **all** client gateway requests, including `admin`).
  2. Accessible only via server-side API modules using the `SUPABASE_SECRET_KEY` service credential after server session, CSRF, RBAC, and AAL2 MFA validation.

---

## 2. Sanitized Core Schema Architecture

### Authentication & Security Layer (Server-Only via API Routes)
| Table | Purpose | Access Policy |
|---|---|---|
| `profiles` | User identity, `role`, `status`, preferences | Public/self read scoped; `status` & `role` server/admin only |
| `auth_credentials` | Argon2id password hashes & version | **Hard-blocked** on `/api/db/rest` |
| `auth_sessions` | Opaque token SHA-256 HMAC hashes, `idle_expires_at`, `absolute_expires_at`, `aal_level`, `revoked_at` | **Hard-blocked** on `/api/db/rest` |
| `otp_challenges` | HMAC-SHA256 OTP digests, attempt counts, purpose | **Hard-blocked** on `/api/db/rest` |
| `mfa_totp_factors` / `mfa_recovery_codes` | AES-GCM encrypted TOTP secrets & salted recovery codes | **Hard-blocked** on `/api/db/rest` |
| `auth_rate_limits` | PostgreSQL rate-limit fallback buckets when Redis is unreachable | **Hard-blocked** on `/api/db/rest` |
| `login_history` / `trusted_devices` | Audit trail of device sign-ins & trusted device hashes | Strictly scoped to `user_id = session.userId` |

### Academic & Attendance Layer
| Domain | Core Tables | Integrity & Isolation Guards |
|---|---|---|
| Structure & Configuration | `departments`, `courses`, `academic_years`, `semesters`, `divisions`, `batches`, `subjects`, `time_slots`, `institution_settings`, `academic_calendar` | `admin` write only (except teacher subject allocation RPC); cached in Upstash Redis with explicit write-through invalidation |
| Enrolment & Faculty | `students`, `student_enrollments`, `teachers`, `teacher_subject_assignments`, `hod_departments`, `parent_student_links`, `student_registration_applications`, `profile_change_requests` | Students scoped to verified `student_id`; parents scoped to `verification_status = 'verified'` `parent_student_links`; HOD scoped to `hod_departments`; admin verification required prior to `active` activation |
| Attendance & QR | `attendance_sessions`, `attendance_records`, `attendance_drafts`, `qr_attendance_tokens`, `qr_checkins`, `timetable_entries` | Unique DB/RPC constraints prevent duplicate sessions for `(subject_id, division_id, session_date, time_slot_id)` and duplicate `qr_checkins`; teachers restricted to assigned subjects & owned QR tokens |
| Workflows & Compliance | `leave_applications`, `attendance_corrections`, `fine_policies`, `fine_assessments`, `fine_payments`, `notifications`, `announcements`, `activity_logs`, `backup_logs`, `email_delivery_logs`, `security_audit_logs` | Two-stage leave approval (Class Teacher -> HOD when duration > 5 days) with auto `approved_leave` sync; audit logs immutable from `/api/db/rest`; fine payments atomic via `record_fine_payment` |

---

## 3. Backup Verification & Restoration Procedure

### Application-Level Institutional Snapshots (`AdminBackupsPage`)
Implemented in `src/pages/admin/AdminEnterprisePages.tsx`:
1. Authenticated administrators (with AAL2 TOTP MFA where enabled) navigate to **`/admin/backups`**.
2. Clicking **Download Snapshot** concurrently exports sanitized JSON datasets from `departments`, `courses`, `academic_years`, `semesters`, `divisions`, `subjects`, `students`, `teachers`, `timetable_entries`, `attendance_sessions`, and `institution_settings` into a timestamped download (`attendify-backup-YYYY-MM-DD.json`) and records an audit entry in `backup_logs`.
3. Password hashes, session tokens, OTP digests, and MFA secrets are excluded from JSON exports.

### Database-Level Backup & Restoration Procedure (Supabase PostgreSQL)
1. **Automated Backups**: Verify daily automated PostgreSQL backups (or Point-in-Time Recovery on Supabase Pro when upgraded) inside the Supabase Dashboard under **Database -> Backups**.
2. **Pre-Migration Checkpoints**: Always capture an on-demand `pg_dump` schema + data snapshot via the Supabase CLI or Dashboard before applying destructive or schema-altering migrations.
3. **Disaster Recovery Restore Steps**:
   - Pause incoming writes (or set maintenance notice in Vercel / revoke active user sessions).
   - Restore the target PostgreSQL backup in Supabase (**Database -> Backups -> Restore**) into a clean staging branch first to validate row counts across `profiles`, `students`, `attendance_sessions`, and `attendance_records`.
   - Flush stale Upstash Redis dashboard/timetable keys (`dash:*`, `tt:*`, `inst:*`) or deploy against a clean key namespace so caches reflect the restored database state immediately.
   - Verify `/api/health` and admin `/admin/system-health` metrics before reopening student/teacher access.
