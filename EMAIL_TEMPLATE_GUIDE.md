# Attendify Transactional Email Design System & Template Guide

All transactional emails in Attendify 5.0 are generated exclusively in **one** unified server module (`server/services/emailTemplates.ts`) and sent through `server/services/brevo.ts` (`https://api.brevo.com/v3/smtp/email`).

---

## 1. Compatibility & Privacy Guarantees

- **Table-based `600px` responsive layouts** with inline CSS for Gmail Web, Gmail Android, Apple Mail, and Outlook.
- **Plain-text fallbacks** generated cleanly for every message.
- **Hidden Preheader** rendered smoothly across modern inbox clients.
- **No Web Fonts, JavaScript, CSS Animations, or Tracking Pixels**: emails degrade cleanly even when images are blocked.
- **Zero Secrets / Zero Passwords**: Passwords are never transmitted via email; OTPs exist strictly in transient server generation and are **never** stored in `email_delivery_logs`.
- **HTML Injection Safety**: All dynamic personalization fields pass through `escapeHtml()`.

---

## 2. Complete Template Catalog (19 Templates)

| Key | Category | Priority | Purpose |
|---|---|---|---|
| `verification_otp` | `registration` | P1 | Step 2 6-digit registration code (5-minute TTL, lockscreen-safe subject) |
| `registration_submitted` | `registration` | P2 | Application received confirmation with `APP-...` reference & progress tracker |
| `account_approved` | `approval` | P2 | Welcome email sent strictly after admin approval DB update commits |
| `account_rejected` | `approval` | P2 | Respectful neutral guidance when enrollment verification fails |
| `registration_info_requested` | `approval` | P2 | Clarification note sent during pending registration review |
| `login_verification_code` | `security` | P1 | Single-use login challenge code for new browser/device or enforced policy |
| `new_device_login` | `security` | P1 | New browser/device sign-in alert (browser & device summary, no complete IPs) |
| `password_recovery_otp` | `recovery` | P1 | 6-digit password reset OTP (5-minute TTL, never activates unapproved accounts) |
| `password_changed` | `security` | P1 | Confirmation receipt with timestamp after session revocation |
| `teacher_invited` | `approval` | P2 | Short-lived email-bound faculty onboarding link |
| `account_suspended` | `security` | P1 | Restriction notice with administrator documented reason |
| `account_reactivated` | `security` | P2 | Account restoration notice |
| `attendance_correction_approved` | `notification` | P3 | Student correction approved notification |
| `attendance_correction_rejected` | `notification` | P3 | Student correction declined notification |
| `attendance_shortage` | `notification` | P3 | Concise shortage notice linking to private Recovery Planner (no leaked raw counts) |
| `academic_announcement` | `notification` | P3 | Institutional notice |
| `email_change_verification` | `security` | P1 | New email verification code |
| `email_change_confirmed` | `security` | P1 | Receipt after email address update |
| `security_incident_warning` | `security` | P1 | Repeated failed login/OTP spike alert |

---

## 3. Quota & Preview Studio (`/admin/email-center`)

- **Default Daily Free-Tier Budget**: `300` emails/day (`institution_settings.daily_email_budget`).
- **Budget Protection**: Once remaining quota drops to `<= 25`, P3 routine alerts defer automatically to in-app notifications so P1/P2 OTPs, recovery codes, and account approvals continue functioning.
- Administrators can preview desktop (`600px`), mobile (`360px`), light/dark backgrounds, plain-text fallbacks, and trigger rate-limited (`10/hr`) synthetic test emails (`000000` dummy OTP).
