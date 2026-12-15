# Attendify Security Incident Response Playbook

## 1. Severity Classification

| Severity | Examples | Response Target |
|---|---|---|
| **Critical** | Compromised admin credentials, leaked `SUPABASE_SERVICE_ROLE_KEY` or `BREVO_API_KEY`, unauthorized student data access | Immediate containment (< 15 min) |
| **High** | Repeated brute-force / credential-stuffing spike, suspicious attendance modification, suspended account activity | < 1 hour |
| **Medium** | Email delivery outage, failed backup export, repeated Turnstile / rate-limit blocks | < 24 hours |

---

## 2. Containment Steps

### A. Suspected Compromised User or Admin Account
1. Open **Admin Security Center (`/admin/security-center`) -> Accounts & Sessions**.
2. Click **Revoke Sessions** (calls `admin-security-actions` -> `supabase.auth.admin.signOut(userId, 'global')`) and **Suspend** with a documented reason.
3. Review recent entries in **Security Events (`security_audit_logs`)** and **Attendance Corrections / Activity Logs**.
4. Require password reset and TOTP re-enrollment before reactivating the account.

### B. Leaked API Key or Credential (`BREVO_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`)
1. Rotate the key immediately in the provider console (Supabase Dashboard / Brevo SMTP & API / Cloudflare Dashboard).
2. Update Supabase Edge Function secrets via `supabase secrets set KEY="new-value"`.
3. Inspect `email_delivery_logs` and `security_audit_logs` for unauthorized usage during the exposure window.

### C. Suspicious Attendance Manipulation
1. Inspect `attendance_corrections`, `activity_logs`, and `attendance_sessions.last_edited_at` / `last_edited_by`.
2. Suspend unauthorized teacher session if compromised, restore verified attendance state, and log review notes.

---

## 3. Evidence Preservation

- `security_audit_logs` is protected by `trg_immutable_security_audit_logs` against updates or deletes.
- Export affected audit slices from Admin Backup / Activity Logs before remediation actions if institutional review is required.
