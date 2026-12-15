# Attendify 5.0 Brevo Transactional Email Integration Guide

Attendify uses a **single unified server-side email service** (`server/services/brevo.ts` + `server/services/emailTemplates.ts`) exposed via **Vercel Serverless Functions (`api/[...route].ts`)** and locally in Vite dev middleware — calling the official Brevo API directly (`https://api.brevo.com/v3/smtp/email`).

---

## 1. Environment Variables (Server-Side Only)

Ensure these exist in local `.env` and Vercel Environment Variables (NEVER prefixed with `VITE_`):

- `BREVO_API_KEY` — Restricted Brevo Transactional Email API key
- `BREVO_SENDER_EMAIL` — Verified sender address in Brevo
- `BREVO_SENDER_NAME` — `Attendify`
- `APP_URL` — Public portal base URL for email CTAs

---

## 2. Domain DNS Authentication (SPF, DKIM & DMARC)

Verify your institutional sending domain in **Brevo -> Senders, Domains & Dedicated IPs -> Domains**:

1. **SPF (`TXT`)**: `v=spf1 include:spf.brevo.com ~all` (merge into any existing SPF TXT record).
2. **DKIM**: Add the Brevo DKIM records displayed in your Brevo dashboard.
3. **DMARC (`TXT` at `_dmarc`)**: `v=DMARC1; p=quarantine; rua=mailto:security@yourdomain.com; adkim=s; aspf=s`

---

## 3. Quota Budgeting & Priority Tiers

- Default daily budget (`institution_settings.daily_email_budget`): **300 emails/day** (configurable).
- **Priority Queueing**: P1/P2 critical messages (Registration OTP, Login Challenge OTP, Password Recovery OTP, Approval/Rejection, Security Alerts) always take precedence over P3 routine alerts when remaining daily quota drops to `<= 25`.
- Monitor real-time quota, template previews (desktop/mobile, light/dark), and masked delivery statuses (`accepted`, `failed`, `bounced`, `suppressed_rate_limit`, `unconfigured`) inside **Admin -> Email Studio & Quota (`/admin/email-center`)**.
