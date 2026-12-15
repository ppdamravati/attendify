# Privacy, Student Data Protection & Retention Policy

## 1. Data Minimization & PII Masking

- Public marketing routes (`/`, `/privacy`, `/terms`, `/help`, `/contact`) display zero real student records, PRNs, attendance logs, or email addresses.
- Administrative queues (`/admin/registrations`, `/admin/security-center`) mask student and actor email addresses (`maskEmailAddress()`) in operational tables and logs.
- OTP verification codes and passwords are **never** stored in browser storage (`localStorage`/`sessionStorage`), client console logs, `security_audit_logs`, or `email_delivery_logs`.

---

## 2. Student Access & Document Privacy

- Students may only view their own enrollment, attendance, fine, leave, and correction rows (`public.current_student_id()`).
- Medical certificates and correction evidence are stored in Supabase Storage bucket `attendify-private` (`public = false`) and accessed strictly via short-lived signed URLs for verified active accounts.
- Rejected or unapproved student applications cannot read `students`, `attendance_sessions`, `attendance_records`, `subjects`, `timetable_entries`, or private storage buckets.

---

## 3. Data Retention & Academic Archiving

- Institutional retention horizon is configurable via `institution_settings.data_retention_days` (default `1825` days / 5 academic years).
- Graduated or historical student cohorts can be archived cleanly (`graduation_status = 'archived'`) in **Admin Backups & Data Management** while preserving official historical audit trails.
- Short-lived transient security state (`login_email_challenges`, `auth_rate_limits` expired windows) should be periodically pruned via scheduled SQL maintenance after expiry.
