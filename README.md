# Attendify 5.0 — Smart Attendance. Smarter Education.

**Attendance made smarter. Education made simpler.**

Attendify is an enterprise-grade, security-hardened online attendance management SaaS platform built with React 18, TypeScript, Tailwind CSS, Recharts, Vercel Serverless Functions (`api/` + `server/`), Supabase PostgreSQL, and **Brevo Transactional Email API**.

Developed & engineered by **Parth Deshmukh**.

---

## Security & Architecture Documentation

| Document | Scope |
|---|---|
| [SECURITY.md](SECURITY.md) | Security architecture, defensive controls & vulnerability disclosure |
| [SECURITY_AUDIT.md](SECURITY_AUDIT.md) | Automated verification, live Brevo test & OWASP ASVS Level 2 results |
| [BREVO_SETUP.md](BREVO_SETUP.md) | Brevo API setup, SPF/DKIM/DMARC DNS & 300/day free-tier quota management |
| [EMAIL_TEMPLATE_GUIDE.md](EMAIL_TEMPLATE_GUIDE.md) | 19 responsive HTML + plain-text transactional templates & preview center |
| [AUTHENTICATION_FLOW.md](AUTHENTICATION_FLOW.md) | Universal `/login`, 4-stage Brevo OTP signup, Argon2id, sessions & TOTP MFA |
| [AUTHENTICATION_MIGRATION.md](AUTHENTICATION_MIGRATION.md) | Phased non-destructive Supabase Auth transition & rollback playbook |
| [DATABASE_SECURITY.md](DATABASE_SECURITY.md) | Least-privilege schema (`014`), triggers & server-only vaults |
| [DEPLOYMENT_SECURITY.md](DEPLOYMENT_SECURITY.md) | Vercel `/api/*` routing, CSP/HSTS headers & production environment checklist |
| [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) | Incident triage, session revocation & API key rotation |
| [PRIVACY_AND_DATA_RETENTION.md](PRIVACY_AND_DATA_RETENTION.md) | PII email masking, private storage & retention controls |

---

## Key Attendify 5.0 Capabilities

- **Independent Server-Side Authentication**: Argon2id password hashing (`m=19456`, `t=2`, `p=1`), `HttpOnly; SameSite=Lax` (`Secure` in prod) opaque sessions, CSRF header verification, idle & absolute timeouts, and global session revocation.
- **4-Stage Student Registration & Brevo Email OTP**: Student Details -> Verify Email (6-digit HMAC-bound OTP, 5-min TTL, 5 attempts, 60s resend cooldown) -> Secure Password (`>= 12` chars / passphrases) -> `/account/pending` Review Tracker -> Admin Enrollment Approval.
- **Universal `/login` & Strong MFA**: Automatic role & status detection (`/student/dashboard`, `/teacher/dashboard`, `/admin/dashboard`, `/account/pending`, `/account/restricted`), AES-256-GCM encrypted TOTP MFA (mandatory `AAL2` for Administrators) + single-use backup recovery codes, and Brevo new-device/login verification.
- **Premium Brevo Email Studio & Quota Monitor (`/admin/email-center`)**: Desktop (`600px`) / Mobile (`360px`) & Light/Dark email previews across 19 branded templates, 300/day priority-budget tracking, and rate-limited synthetic test delivery.
- **Administrator Pending Registrations (`/admin/registrations`) & Security Center (`/admin/security-center`)**: Enrollment matching, duplicate PRN checks, mandatory rejection/suspension reasons, immutable audit logs, active sessions, and configuration health status.

---

## Local Development & Verification

Database migrations live locally in `supabase/migrations/` (`001` through `014`, excluded from Git via `.gitignore`). Run `013` and `014` sequentially in Supabase SQL Editor.

```bash
npm install        # Install dependencies
npm run dev        # Runs frontend + local /api/* server middleware on localhost:5173
npx tsc -b         # TypeScript strict verification
npm run lint       # ESLint check
npm test           # Vitest unit, crypto, OTP, MFA & security tests
npm run build      # Production Vite + PWA bundle
```
