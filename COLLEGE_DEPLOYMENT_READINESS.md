# College Deployment Readiness Checklist (`COLLEGE_DEPLOYMENT_READINESS.md`)

**Target Deployment**: ~400 BCA Students (Year 1, 2, 3), 15–20 Teachers, Institutional Administrators  
**Stack**: React + Vite PWA (Vercel) + Node Serverless API (`api/index.mjs`) + Upstash Redis REST + Supabase PostgreSQL + Brevo Transactional Email

---

## 1. Security & Access Control Readiness
- [x] **No secrets in Git or frontend JS**: `.env*` gitignored; Redis, Supabase Secret Key, and Brevo API Key read exclusively server-side (`server/lib/env.ts`).
- [x] **Direct Admin Login Preserved**: Admin signs in directly via `/login` with email + password without OTP email delays or mandatory 2FA barriers unless explicitly enrolled (`ProtectedRoute.tsx`, `authRoutes.ts`).
- [x] **Argon2id Native C++ Password Hashing**: Uses native `argon2@0.45.3` with safe legacy migration (`{ allowLegacyLength: true }`) and strict 12+ character policy for new signups.
- [x] **RBAC & Private Cache Isolation**:
  - `HttpOnly`, `SameSite=Lax`, `Secure` (prod) `attendify_sid` cookies + CSRF header verification (`X-Attendify-CSRF`).
  - `/api/dashboard/*` and `/api/db/rest` authorize session, active status, and role before accessing Redis or PostgreSQL.
  - Upstash Redis keys strictly namespaced by institution & student/teacher ID.
  - Frontend TanStack Query cache wipes immediately via `clearPrivateQueryCache()` on logout and account change.
  - Service worker enforces `NetworkOnly` on `/api/*`, `supabase.co`, and `brevo.com`.
- [x] **Shared Campus Wi-Fi Rate Limiting**: Distributed Redis fixed-window limits allow high concurrent legitimate classroom logins behind a single NAT IP (`350 / 15m` login IP, `250 / hr` OTP IP) while enforcing strict per-account brute-force limits.

---

## 2. Database & Infrastructure Action Items Before Semester Launch
1. **Run SQL Migration `016` in Supabase SQL Editor**:
   Apply [`supabase/migrations/016_performance_indexes_and_aggregates.sql`](file:///c:/Attendance/supabase/migrations/016_performance_indexes_and_aggregates.sql) in the Supabase SQL Editor to enable the 15 new composite/partial indexes and single-call aggregate RPCs (`get_admin_dashboard_overview`, `get_teacher_dashboard_overview`, `get_student_dashboard_overview`).
2. **Verify Vercel Production Environment Variables**:
   Ensure `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`), `SUPABASE_ANON_KEY`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and `BREVO_SENDER_NAME` are present in Vercel Production Environment Variables (without `VITE_` prefixes on private keys).
3. **Verify Admin Account Email for Recovery**:
   Current DB administrator email is `admin@institue.com`. Keep as-is or update in Supabase `profiles` / `auth.users` if administrative password-recovery or alerts should reach a live college mailbox.
4. **Push & Redeploy Vercel**:
   Review `git status` and push committed changes (including rebuilt `api/index.mjs`, `package.json`, `package-lock.json`, `server/`, `src/`, `vite.config.ts`) to trigger Vercel deployment.

---

## 3. Infrastructure Monitoring & Thresholds (`/admin/system-health`)
Administrators can inspect live telemetry at `/admin/system-health`:
- Upstash Redis `PING` latency, `DBSIZE`, hit/miss percentages, command budget usage, errors, and circuit-breaker status.
- Supabase PostgreSQL ping latency and active authenticated sessions count.
- Brevo daily transactional email usage vs `daily_email_budget`.
- Automated warnings at **70%**, **85%**, and **95%** utilization thresholds + Redis circuit/PostgreSQL health alerts.

---

## 4. Free-Tier Capacity Assessment (400 BCA Students + 20 Teachers)
| Service | Estimated Daily Campus Usage | Free-Tier Reference / Capacity | Status |
|---|---|---|---|
| **Upstash Redis** | ~12–25 commands/active student/day (~5k–10k cmds/day) | Upstash Free Tier (10k/day or 500k/mo depending on plan tier; ~16,666/day ref) | Healthy (`REDIS_SETUP.md` optimizations active; PostgreSQL fallback ready if quota caps) |
| **Brevo Email** | OTP verification + approvals (~50–150 emails/day peak onboarding, <30/day steady state) | 300 emails/day free tier | Healthy (Attendance submission uses in-app notifications, never individual Brevo emails) |
| **Supabase PostgreSQL** | Indexed queries + single-call overview RPCs (cached 30–300s in Redis) | Standard free tier connections | Healthy (Composite indexes + Redis cache offload >80% of repeat dashboard reads) |
| **Vercel Serverless** | 139.63 kB initial entry bundle + externalized native `argon2` API bundle | Hobby / Pro serverless | Healthy (`vite.config.ts` splits React, Query, Supabase, Recharts, PDF export chunks cleanly) |
