# Attendify — Final Security Hardening & College Deployment Readiness Report

**Assessment Date:** 2026-12-15 (`Asia/Kolkata`)  
**Target Capacity:** ~400 BCA Students (Years 1–3), 20 Teachers, HODs/Parents & Administrators  
**Deployment Status:** Ready for staged release — **not yet pushed or deployed to Vercel** pending your approval.

> **Security Posture Statement:** No web application is "hack-proof." Attendify enforces layered defense-in-depth controls (Argon2id password hashing, HMAC-SHA256 OTP challenges, AES-GCM TOTP secrets with AAL2 step-up for admins, server-side opaque HTTP-only sessions, strict API gateway allowlists, CSRF tokens, and HSTS/CSP headers), and requires ongoing dependency patching, DNS/network health monitoring, and secret rotation.

---

## 1. Dependency Security Audit

Upgraded core routing and test dependencies cleanly without running `npm audit fix --force`:
- `react-router-dom`: upgraded to `^7.18.7` (resolving React Router high/moderate advisories)
- `vitest`: upgraded to `^5.1.2` (resolving Vitest/Tinypool critical dev advisories)

### Verified `npm audit` Results (Post-Upgrade)
| Audit Scope | Command | Critical | High | Moderate | Low | Total |
|---|---|---:|---:|---:|---:|---:|
| **Production runtime (`117` deps)** | `npm audit --omit=dev --json` | **0** | **0** | **0** | **0** | **0** |
| **Full tree (`889` pkgs w/ dev tools)** | `npm audit --json` | **0** | 5 | 5 | 1 | 11 |

- **Remaining Dev-Only Items (`11` non-critical):** Transitive build/CLI packages inside `@vercel/node`, `workbox-build`, `esbuild`, and `glob` used only during offline build/tooling, **zero** shipped in `dist/` or `api/index.mjs` runtime, and **zero** critical advisories remain.

---

## 2. API Gateway (`/api/db/rest`) & RPC Security Hardening

Replaced the permissive non-admin blocklist with strict per-role explicit resource, HTTP method, RPC, and backend ownership enforcement inside `server/routes/dbGateway.ts` and `server/services/rpcBridge.ts`:

1. **Path Traversal & Input Normalization (`hasEncodedOrRawTraversal`)**:
   - Rejects raw, percent-encoded (`%2e`, `%2f`, `%5c`, `%25`, `%00`), multi-pass decoded (`3x decodeURIComponent`), double-slash (`//`), backslash, null-byte, CRLF, and non-matching resource identifiers (`!/^[a-z0-9_]+$/`) with HTTP `400`.
   - `HARD_BLOCKED_TABLES` (`auth_credentials`, `auth_sessions`, `otp_challenges`, `mfa_totp_factors`, `mfa_recovery_codes`, `auth_rate_limits`) returns HTTP `403` for every role including `admin`.
   - Public gateway scope limited strictly to read-only `PUBLIC_GET_TABLES`, IP rate-limited `POST /rest/v1/demo_requests` (sanitized column whitelist), and `POST /rest/v1/rpc/lookup_teacher_invitation`.

2. **Explicit Role & Backend Ownership Isolation**:
   - **Student (`student`)**: Enforces active verified `student_id`; blocks cross-student `student_id` / `students?id=eq.*` IDOR queries with `403`; restricts RPCs to `get_student_subject_stats` (self-only) and `student_qr_checkin`; restricts writes to own `leave_applications`, `attendance_corrections`, `fine_assessments` disputes, `profile_change_requests`, `notifications`, `trusted_devices`, and safe `profiles` fields.
   - **Teacher (`teacher`)**: Requires `approval_status = 'approved'` and `is_active = true`; explicit `TEACHER_GET_TABLES` allowlist; enforces `teacher_id` ownership on `attendance_drafts`, `qr_attendance_tokens`, `qr_checkins` (verified against owned `qr_token_id`), `teacher_subject_assignments`, `timetable_entries`, and `delete_subject_and_analytics` (rejects deleting subjects shared with another teacher unless performed by `admin`); rejects unbridged RPCs (`403`).
   - **HOD (`hod`)**: Resolves `hod_departments` server-side; restricts `GET` to `HOD_GET_TABLES`; enforces department ownership on `announcements` (`target_department_id` must match `hod_departments`), `review_leave_application`, and `review_attendance_correction`.
   - **Parent (`parent`)**: Resolves `parent_student_links` (`verification_status = 'verified'`); blocks unlinked `student_id` reads and `get_student_subject_stats` calls (`403`); read-only across academic/attendance/fine views plus self profile/notifications/trusted devices only.
   - **Admin (`admin`)**: Enforces mandatory AAL2 TOTP MFA verification (`session.hasVerifiedMfa && session.aalLevel !== 'aal2'` -> `403`) before permitting administrative operations.

---

## 3. Database Security, `.gitignore` Policy & Backups

- **Why `supabase/` and `*.sql` are gitignored:** `.gitignore` excludes `supabase/` and `*.sql` per institutional repository policy so raw SQL function bodies and schema internals are not exposed on GitHub.
- **Migration Secret Scan:** Static verification across local migration files (`001`–`016`) found **zero** embedded API keys, Brevo tokens, JWTs, or database dumps.
- **Sanitized Schema & Backup Runbook:** Checked in at [`docs/SCHEMA_AND_BACKUP_RUNBOOK.md`](file:///c:/Attendance/docs/SCHEMA_AND_BACKUP_RUNBOOK.md), documenting table boundaries, `HARD_BLOCKED_TABLES`, `AdminBackupsPage` JSON snapshot exports (`backup_logs`), and full PostgreSQL + Redis restore steps.

---

## 4. Session Security & Multi-Tab Logout Sync

- **Server-Side Expiry (`server/services/sessions.ts`)**: `getSessionFromRequest` validates both `idle_expires_at` and `absolute_expires_at` on Redis-cached hits and PostgreSQL fallbacks; expired sessions are stamped `revoked_at` (`Expired`) and rejected (`null` -> `401`). Client `beforeunload`/`pagehide` cleanup purges runtime caches on tab teardown without relying on browser-close events for server security.
- **Immediate Suspension & Admin MFA**: Suspended/inactive/disabled accounts trigger immediate DB session revocation (`Account suspended/disabled`) and Redis session key eviction (`revokeUserSessions` deletes `attendify:v1:sess:<hash>`).
- **Multi-Tab Logout Broadcast (`src/contexts/AuthContext.tsx`)**: Signing out in any tab broadcasts `{ type: 'logout' }` via `BroadcastChannel('attendify-tab-lifecycle')` plus a `localStorage` storage-event fallback (`attendify-logout-broadcast`), immediately purging CSRF/query/runtime caches and redirecting every open protected tab to `/login` (verified live in Playwright across two open Chromium pages).

---

## 5. Verification Tools Used (Native OSS Tools vs. Custom Harnesses)

| Target Category | Executed Tool / Method | Native OSS Tool vs. Custom Harness | Outcome |
|---|---|---|---|
| Unit & Security Integration | **Vitest `5.1.2`** (`npm test`) | **Native OSS Tool Executed** | **9 files, 60/60 tests passed** |
| E2E Browser, Routing & Responsive | **Playwright `1.66.0` Chromium** (`npx playwright test`) | **Native OSS Tool Executed** | **5/5 suites passed** (`320px`–`1280px` zero overflow + multi-tab logout + React Router v7 routes) |
| Supply-Chain CVEs | **npm audit / npm audit --omit=dev** | **Native OSS Tool Executed** | **0 prod CVEs**, 0 critical overall |
| Static Code & Build Checks | **ESLint + TypeScript `tsc -b` + Vite Workbox** | **Native OSS Tool Executed** | **0 lint errors**, clean build (`83` precache entries, `2425.65 KiB`) |
| Secret & SAST Pattern Scan | Custom Node regex scanner across `88` source files (`src/`, `server/`, `api/`) | Custom harness modeled on Gitleaks / Semgrep rules (`gitleaks`/`semgrep` CLIs not installed) | **0 findings** |
| Security & OWASP Regression | Custom HTTP/gateway tests (`audit-fault-and-security.test.ts`, `session-and-rbac-hardening.test.ts`, `session-expiry-and-revocation.test.ts`) | Custom harness modeled on OWASP ZAP probes (`zaproxy`/Docker not installed) | **100% passed** (400/401/403/405/413/502/503/504 & traversal/IDOR) |
| Load & Endurance Verification | `scripts/verify-college-load.mjs` (`node --expose-gc`) | Custom Node runner + prepared `tests/load/k6-500vu.js` (`k6` CLI not installed) | **0% error rate** across `100`–`500` concurrent bursts and **15-min sustained mixed workload** |

---

## 6. Final Performance & Sustained Load Verification

### Environment Scope & DNS Transparency
- **Live Components Tested in This Session:** Compiled Vercel production API bundle (`api/index.mjs`) + **Live Upstash Redis REST** (`200 PONG` verified directly).
- **Database Environment Used in This Turn:** During today's verification run, the host Windows OS DNS resolver returned `ENOTFOUND` for `mtjpophpuikzvlecrpvm.supabase.co`, so live Supabase PostgreSQL could not be reached from this host without altering OS DNS settings. Therefore, `scripts/verify-college-load.mjs` ran `api/index.mjs` + **live Upstash Redis** against an **isolated local PostgREST/RPC staging engine** (`400` synthetic students, `20` teachers, `2` admins; mocked/disabled Brevo; zero real student records).
- **Prior Real-Supabase Baseline Reference:** Previously measured when host Google DNS (`8.8.8.8`) was active (`FINAL_PRODUCTION_READINESS.md`): `500` concurrent requests against real Supabase PostgreSQL + live Upstash Redis recorded **0% errors**, **`736.4` RPS**, **`p95 = 683.56 ms`**, **`p99 = 691.78 ms`**.

### Phase A: Scaled Concurrency Tiers (`100`–`500` Concurrent Requests, Post-Hardening)
| Concurrency Tier | Requests | Failed | Error Rate | Throughput | Avg Latency | P50 | P95 | P99 | Max |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **100** | 100 | 0 | **0.0%** | 366.1 RPS | 224.27 ms | 217.34 ms | 265.26 ms | 268.92 ms | 268.92 ms |
| **200** | 200 | 0 | **0.0%** | 586.1 RPS | 287.61 ms | 286.99 ms | 311.33 ms | 319.16 ms | 319.86 ms |
| **300** | 300 | 0 | **0.0%** | 800.4 RPS | 331.22 ms | 341.21 ms | 362.68 ms | 363.79 ms | 364.14 ms |
| **400** | 400 | 0 | **0.0%** | 847.0 RPS | 412.75 ms | 412.65 ms | 436.56 ms | 439.69 ms | 440.62 ms |
| **500** | 500 | 0 | **0.0%** | **894.2 RPS** | 477.03 ms | 478.65 ms | **526.00 ms** | **529.51 ms** | 531.19 ms |

*Heap memory measured after forced `global.gc()` following all 500-concurrent bursts: **`23.62 MB`**.*

### Phase B: 15-Minute Sustained Mixed-Workload Endurance Run (`896.7s`, 180 Waves)
Mixed traffic combining real Argon2id logins (`90`), teacher atomic attendance submissions (`60` sessions created, zero duplicates), QR PIN check-ins (`45`), teacher correction requests (`30`), and dashboard/timetable reads (`3,240`):

| Metric | Measured Result |
|---|---|
| Total Duration / Waves | **`896.7 s`** (`~15 min`) / **`180` waves** |
| Total Mixed Requests | **`3,465`** |
| Failed Requests / Error Rate | **`0`** / **`0.000%`** |
| Sustained Paced Throughput | `3.86 RPS` (intentionally paced every 5s to stay within Upstash free tier) |
| Latency (`Avg / P50 / P95 / P99 / Max`) | **`167.34 ms`** / `163.74 ms` / **`223.54 ms`** / **`368.43 ms`** / `425.52 ms` |
| Live Upstash Redis Hits / Misses | **`6,000` hits / `497` misses** (`94.9%` overall telemetry hit rate) |
| Live Upstash Redis Commands Consumed | **`3,664`** (`0` Redis errors; `circuitOpen: false`) |
| DB Queries During Sustained Run | `2,276` PostgREST/RPC calls (`maxConcurrentDbInflight: 1`) |
| Post-GC Heap / RSS After 15 Minutes | **`24.75 MB` heap** (`+1.13 MB` net delta over start) / `178.09 MB` RSS |

---

## 7. Vercel Deployment, PWA Caching & Rollback Procedure

### Vercel & PWA Configuration Reviewed (`vercel.json` + `vite.config.ts`)
- `/api/(.*)` and authenticated routes (`/login`, `/register`, `/student/*`, `/teacher/*`, `/admin/*`, `/hod/*`, `/parent/*`) enforce `Cache-Control: no-store, no-cache, must-revalidate, max-age=0` (preventing shared/proxy caching of protected academic pages or API responses).
- `/assets/(.*)` uses `public, max-age=31536000, immutable`; `/` & `/sw.js` use `no-cache, no-store, must-revalidate`.
- Security headers active across all routes: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and strict `Content-Security-Policy`.
- Workbox service worker (`dist/sw.js`) uses `registerType: 'autoUpdate'` paired with stale-chunk dynamic import error recovery (`ErrorBoundary` + Vite module error listener).

### Deployment & Emergency Rollback Procedure
1. **Promote Safely (After Approval):** Run `git status` to review changes, commit application/docs/test updates cleanly (`supabase/` & `.env` remain excluded by `.gitignore`), push to GitHub, and verify Vercel Preview URL before promoting to Production.
2. **Instant Vercel Rollback (Zero-Downtime):** In **Vercel Dashboard -> Deployments**, select the previous known-good production deployment and click **Instant Rollback** (~5–10s propagation).
3. **Cache & Session Cleanup on Rollback:** If rolling back across an incompatible API payload change, clear `attendify:v1:*` keys via Upstash Data Browser (never impacting permanent Supabase attendance records). If rolling back a schema change, follow the staging-first PostgreSQL backup restore steps in [`docs/SCHEMA_AND_BACKUP_RUNBOOK.md`](file:///c:/Attendance/docs/SCHEMA_AND_BACKUP_RUNBOOK.md).

---

## 8. Remaining Infrastructure Limitations & Recommendations

1. **Host DNS Filter / Live PostgreSQL Re-Run:** Re-verify `scripts/verify-college-load.mjs` or `k6` (`tests/load/k6-500vu.js`) against Vercel Preview or an environment whose DNS resolves `mtjpophpuikzvlecrpvm.supabase.co` cleanly so PostgreSQL connection-pool saturation (`600s`–`900s` writes) is re-validated end-to-end after the RBAC gateway changes.
2. **Brevo Free Tier (`300 emails/day`)**: Keep `require_login_email_verification_policy = 'new_device'` (trusted devices avoid repeat morning login emails) and remember Teacher & Admin logins bypass email OTP challenges by policy.
3. **Upstash Free Tier (`10,000 cmds/day`) & Serverless Memory:** Single-flight request coalescing works within each warm Vercel isolate; under multiple concurrent Vercel isolates at peak 8:55 AM lecture check-ins, shared `30s–600s` Redis TTLs still offload Supabase, though cross-isolate cache reads add ~1 command per isolate. Monitor `/admin/system-health` warnings (`70%`, `85%`, `95%` thresholds) during first-week college rollout and upgrade Upstash/Supabase Pro if daily volume grows past ~450 daily active users.
