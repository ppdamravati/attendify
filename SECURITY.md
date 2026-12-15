# Attendify Security Architecture & Vulnerability Policy

## Overview

Attendify 3.0 is designed for academic institutions handling confidential student identities, enrollment data, leave documents, and official attendance histories. Security controls target **OWASP Top 10** and **OWASP ASVS Level 2** best practices.

---

## Implemented Defensive Controls

| Control Area | Implementation |
|---|---|
| **Authentication & MFA** | Universal `/login` backed by Supabase Auth; mandatory TOTP MFA (`AAL2`) for Administrators when enabled in `institution_settings`; optional TOTP MFA for Faculty & Students; configurable Brevo 6-digit login email challenge for new browsers/devices or per-login enforcement. |
| **Account Lifecycle Isolation** | Database-enforced lifecycle states (`pending_email_verification`, `pending_password_setup`, `pending_admin_approval`, `active`, `rejected`, `suspended`, `disabled`). Pending or suspended sessions fail `public.is_active_account()` in PostgreSQL RLS & Storage policies. |
| **Privilege Escalation Prevention** | `handle_new_auth_user()` ignores untrusted `admin` claims in signup metadata. Trigger `trg_protect_profile_sensitive_columns` and strict RLS prevent end users from modifying `role`, `status`, `email`, or approval timestamps. |
| **Password Policy** | Minimum 12 characters (`15+` recommended standalone), mixed character class / 16+ char passphrase validation, 64+ char passphrases supported, common password check, paste enabled for password managers, automatic `signOut({ scope: 'others' })` + Brevo notification on password update. |
| **Abuse & Bot Protection** | Distributed PostgreSQL `auth_rate_limits` buckets in `auth-guard` Edge Function + Cloudflare Turnstile server-side verification (`TURNSTILE_SECRET_KEY`). |
| **Transport & Browser Headers** | `vercel.json` enforces HSTS (`max-age=63072000; includeSubDomains; preload`), restrictive Content-Security-Policy, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Cache-Control: no-store` on authenticated/auth routes. |
| **PWA Cache Safety** | Service worker (`vite.config.ts`) enforces `NetworkOnly` for all Supabase REST, Auth, Realtime, Edge Function, Storage, and Brevo traffic and clears sensitive browser storage/caches upon logout. |
| **Immutable Audit Trail** | `security_audit_logs` uses `trg_immutable_security_audit_logs` to block `UPDATE` and `DELETE` operations even from database users with RLS access. |

---

## Reporting a Vulnerability

If you discover a security issue in Attendify:

1. Do **not** open a public GitHub issue with exploit details, credentials, or student data.
2. Report privately to the system maintainer / institutional security team with reproduction steps, affected route or database function, and impact assessment.
3. Rotate any potentially affected API keys (`BREVO_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`) immediately via Supabase & Vercel dashboards.
