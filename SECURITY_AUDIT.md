# Attendify 5.0 Security Audit & Verification Report

**Audit Date**: December 15, 2026  
**Target Standard**: OWASP Top 10 & OWASP ASVS Level 2  
**Repository State**: Local workspace `c:\Attendance`

---

## 1. Architecture Summary

- **Unified Primary Server Backend**: Vercel Serverless Functions (`api/[...route].ts`) + shared Node server router (`server/*`), also served identically in local development via Vite dev middleware (`vite.config.ts`).
- **Single Transactional Email Layer**: All emails dispatch exclusively through `server/services/brevo.ts` (`https://api.brevo.com/v3/smtp/email`) using server-side `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and `BREVO_SENDER_NAME`. Duplicate Supabase Edge Function email handlers were removed cleanly.
- **Independent Auth Stack**: Argon2id (`@noble/hashes/argon2.js`, `m=19456`, `t=2`, `p=1`), `HttpOnly; SameSite=Lax` (`Secure` in production) opaque session cookies with HMAC digests (`auth_sessions`) + in-memory `X-Attendify-CSRF`, HMAC-SHA256 6-digit OTPs (`otp_challenges`), and AES-256-GCM TOTP MFA with single-use backup codes (`mfa_totp_factors`, `mfa_recovery_codes`).
- **Non-Destructive Database Migration**: Legacy `profiles`, `students`, `teachers`, `attendance_sessions`, `attendance_records`, and existing Supabase Auth sessions remain preserved until stakeholder-approved final cutover (see [AUTHENTICATION_MIGRATION.md](AUTHENTICATION_MIGRATION.md)).

---

## 2. Automated Verification, Dependency Audit & Live Email Test Results

| Check | Command / Scope | Observed Result |
|---|---|---|
| TypeScript Strict Check | `npx tsc -b` | **Passed** (0 errors) |
| ESLint Static Check | `npm run lint` | **Passed** (0 errors, 8 `react-refresh` warnings) |
| Vitest Automated Suite | `npm test` | **Passed** (4 test files, **31/31 tests passed**: `csv.test.ts` 1, `attendance.test.ts` 13, `ui-and-routes.test.tsx` 6, `security.test.tsx` 11) |
| Production Bundle & PWA | `npm run build` | **Passed** (`dist/sw.js` built in 12.51s with 78 precache entries; `/api/` set to `NetworkOnly`) |
| Live Brevo Transactional Test | `POST https://api.brevo.com/v3/smtp/email` (authorized sender test) | **Passed** (`HTTP 201`, `ACCEPTED=true`, `HAS_MSG_ID=true`) |
| Frontend Secret & XSS Scan | `git grep` on `src/` | **Passed** (0 secret keys or `dangerouslySetInnerHTML` matches in `src/`) |
| Dependency Security Audit | `npm audit --omit=dev --summary` | **Open Advisories**: 4 open in prior pre-upgrade prod audit (`dompurify` transitive via `jspdf <= 4.2.0`, `react-router` transitive via `react-router-dom`); full tree includes dev-tool advisories (`vitest`, `@vitest/mocker`, `tinypool`). Major-version bumps left for scheduled maintenance. |

---

## 3. OWASP Top 10 & ASVS Level 2 Verification Matrix

| Verification Domain | Status | Evidence |
|---|---|---|
| **Password Security (V2.4)** | **Passed** | Argon2id (`19 MiB`, `t=2`, `p=1`), concurrency slot limiter, `>= 12` char enforcement, 64+ char passphrase support verified in `tests/security.test.tsx`. |
| **OTP Lifecycle & Replay Prevention (V2.8)** | **Passed** | Keyed HMAC-SHA256 bound to `(purpose, email, challengeId)`, 5-min TTL, max 5 attempts, 60s resend cooldown, constant-time comparison, atomic `consumed_at` verified in code & unit tests. |
| **Multi-Factor Authentication (V2.8)** | **Passed** | AES-256-GCM encrypted TOTP secret (`otpauth`), timestep replay guard (`last_used_timestep`), 8 single-use recovery codes, mandatory admin `aal2` gate tested in `tests/security.test.tsx`. |
| **Session & CSRF Protection (V3)** | **Passed** | Opaque 32-byte tokens stored as HMAC digests in `auth_sessions`, `HttpOnly` cookie, `X-Attendify-CSRF` header check, idle/absolute timeouts, immediate revocation on suspend/password reset. |
| **Broken Access Control & Isolation (V4)** | **Passed** | Server RBAC checks, `pending_admin_approval` -> `/account/pending` redirect verified in tests, inactive/suspended sessions invalidated server-side. |
| **HTTP Security Headers (V14)** | **Configured** | Strict CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `no-store` on `/api/*` & `/account/*` configured in `vercel.json`. |
| **Immutable Audit Logs (V7)** | **Passed** | `security_audit_logs` protected by `trg_immutable_security_audit_logs`; PII email masking via `maskEmail()`. |

---

## 4. Remaining Risks & Pre-Cutover Notes

1. Full browser E2E testing against live production Vercel headers and running `014_attendify_5_independent_auth.sql` against the live Supabase PostgreSQL instance are required before flipping DNS / final Supabase Auth retirement.
2. Add `OTP_HMAC_SECRET`, `SESSION_SECRET`, and `MFA_ENCRYPTION_KEY` explicitly in Vercel Production Secret Environment Variables (generated locally in `.env`).
3. Configure `TURNSTILE_SECRET_KEY` and `VITE_TURNSTILE_SITE_KEY` when enabling Cloudflare Turnstile widgets in production.
4. No system is 100% immune to attack; continue dependency patching (`npm audit`) and periodic key rotation per [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md).
