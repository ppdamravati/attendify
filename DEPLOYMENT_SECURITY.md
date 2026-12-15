# Attendify 5.0 Deployment Security Guide

## 1. Environment Variables Separation

| Variable | Placement | Notes |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_TURNSTILE_SITE_KEY` | Public `.env` / Vercel Config | Exposed to browser safely |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Server-only `.env` / Vercel Env | Database server client (NEVER prefix `VITE_`) |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` | Server-only `.env` / Vercel Env | Brevo API delivery (already configured) |
| `OTP_HMAC_SECRET`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY` | Server-only `.env` / Vercel Env | CSPRNG 64-hex keys (auto-populated locally; set explicitly in Vercel Secret env vars!) |
| `TURNSTILE_SECRET_KEY`, `APP_URL` | Server-only `.env` / Vercel Env | Bot check verification & canonical portal CTA links |

Generate new production secrets securely without printing them in logs:
```bash
openssl rand -hex 32
```

---

## 2. Vercel Serverless Routing & Headers (`vercel.json`)

- `/api/(.*)` routes directly to `api/[...route].ts` (`server/router.ts`) with `Cache-Control: no-store`.
- SPA rewrites (`/((?!api/).*) -> /index.html`) exclude `/api/*` so auth cookies & JSON endpoints never hit `index.html`.
- Global production headers enforce **HSTS**, **`Content-Security-Policy`**, **`X-Frame-Options: DENY`**, **`X-Content-Type-Options: nosniff`**, **`Referrer-Policy`**, **`Permissions-Policy`**, and **`no-store`** on `/account/*`, `/login`, `/register`, `/admin/*`, `/teacher/*`, and `/student/*`.

---

## 3. Production Migration Checklist

1. Run local non-destructive migration `supabase/migrations/014_attendify_5_independent_auth.sql` in **Supabase SQL Editor** (after `013`).
2. Add `OTP_HMAC_SECRET`, `SESSION_SECRET`, and `MFA_ENCRYPTION_KEY` to Vercel Project Settings as **Secret** environment variables.
3. Verify `APP_URL` points to your exact Vercel HTTPS URL so Brevo email links open the correct domain.
4. Test `/api/health` after deploying (`config.supabaseConfigured: true`, `config.brevoConfigured: true`).
