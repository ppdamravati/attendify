# Attendify 6.0 — Performance Audit & Optimization Report

Date: 2026-12-15  
Scope: Full-stack performance audit, sign-in latency optimization, PostgreSQL indexing/aggregation, aggregate dashboard APIs, persistent client caching, and production bundle optimization.

---

## 1. Executive Summary & Measured Bottlenecks

Prior to optimization, profiling the live Supabase backend and Vite/React frontend identified six concrete bottlenecks causing slow sign-in, multi-second dashboard renders, and sluggish tab switching:

1. **Pure-JS Argon2id CPU Stall & Multi-Roundtrip `/api/auth/login`**:
   - Pure-JS `@noble/hashes/argon2.js` verification measured **622 ms** locally per hash call (several seconds on 1-vCPU Vercel Serverless Functions).
   - `POST /api/auth/login` performed sequential Supabase REST calls (`consumeRateLimit` `SELECT` + `UPDATE` twice, separate `auth_credentials` query, duplicate `institution_settings` lookup inside `createServerSession`), plus **awaited Brevo HTTP API email delivery** inside the login response path.
   - Live Supabase REST roundtrips over TLS measured **309–664 ms warm** (up to **1,369 ms cold**), causing login to stack 6–8 sequential roundtrips plus external email latency.
2. **Mandatory Login Email Codes / 2FA Setup Barrier for Administrators**:
   - `require_login_email_verification_policy = 'new_device'` combined with `require_admin_mfa = true` triggered Brevo OTP email challenges or forced TOTP setup screens on administrator login.
3. **`AdminOverviewPage` 17-Request Waterfall**:
   - `src/pages/admin/AdminOverviewPage.tsx` fired **17 separate `/api/db/rest` calls** on every mount/tab switch (**34 DB queries** through session lookup + REST forward), taking **820.8 ms** on direct Supabase REST even before serverless + browser overhead, while fetching up to 300 joined attendance rows and full `fine_assessments` records to sum client-side.
4. **Unbounded Student History Scan**:
   - `src/pages/student/StudentOverviewPage.tsx` fired 5 requests on every mount, including an unbounded `SELECT *` on `attendance_records` with 4-level joins, recomputing theory/practical splits, weekly trends, and streaks on the frontend.
5. **Layout Unmounting & Realtime Teardown on Every Tab Switch**:
   - `ProtectedRoute.tsx` rendered `<DashboardLayout>` inside individual `<Route>` elements in `AppRoutes.tsx`, forcing React Router v6 to unmount/remount the sidebar, tear down the Supabase Realtime notification WebSocket channel, and re-fetch unread counts on every tab change.
6. **Oversized Initial JS Entry Chunk (`527.65 kB`) & Eager `recharts` Imports**:
   - The main Vite entry bundle exceeded Vite's 500 kB chunk threshold, and overview pages imported `recharts` eagerly before rendering KPIs.

---

## 2. Implemented Fixes & Modified Files

### A. Backend Authentication & Session Speed
- **Native Argon2id (`argon2@0.45.3`) with Safe Legacy Fallback** (`server/lib/crypto.ts`): Switched password hashing/verification to native C++ N-API bindings (**49 ms verify / 251 ms hash locally** vs **622 ms** pure JS), keeping `@noble/hashes/argon2.js` fallback and supporting `{ allowLegacyLength: true }` when migrating pre-existing Attendify 1.0/2.0 accounts on first login.
- **Ultra-Fast 2-Roundtrip `/api/auth/login` & Direct Admin Sign-In** (`server/routes/authRoutes.ts`, `server/lib/env.ts`, `server/lib/http.ts`, `server/services/sessions.ts`):
  - Batched `auth_rate_limits` read + single embedded `profiles(..., auth_credentials(...), mfa_totp_factors(...))` + warm-cached `getCachedInstitutionSettings()` (30 s TTL, invalidated via `invalidateInstitutionSettingsCache()` on writes).
  - Removed blocking `auth_rate_limits` DB writes from valid logins (incremented only on failed attempts / unknown accounts).
  - Admin accounts sign in directly with email and password without triggering login OTP email codes, new-device alert emails, or forced 2FA enrollment unless the administrator explicitly enrolled TOTP (`src/components/routes/ProtectedRoute.tsx`, `src/pages/admin/AdminSecurityCenterPage.tsx`).
  - `createServerSession` accepts pre-loaded `idleMinutes` and `maxHours` to execute a single `INSERT` into `auth_sessions`.
  - Non-blocking telemetry (`trusted_devices`, `last_login_at`, `login_history`, `security_audit_logs`, and non-admin emails) executes via `runInBackground` (integrating with Vercel's `@vercel/request-context` `waitUntil` when present).
- **Single-Query Session Validation** (`server/services/sessions.ts`, `server/routes/dbGateway.ts`, `server/routes/adminRoutes.ts`):
  - `getSessionFromRequest` embeds `profile:profiles(id, email, role, status, mfa_totp_factors(verified_at))` in one query, cutting 1–2 DB queries from every `/api/db/rest` and `/api/admin/*` call, while debouncing `last_activity_at` writes to once every 5 minutes.
- **Unauthenticated Settings Hydration** (`server/routes/authRoutes.ts`, `src/contexts/AuthContext.tsx`):
  - `GET /api/auth/session` returns cached public `settings` directly, eliminating a follow-up client settings query on `/login`.

### B. PostgreSQL Indexes & Single-Call Dashboard Aggregate APIs
- **Non-Destructive Migration `016_performance_indexes_and_aggregates.sql`** (`supabase/migrations/016_performance_indexes_and_aggregates.sql`):
  - Added 15 targeted composite and partial indexes across `attendance_records(student_id, marked_at desc)`, `attendance_records(student_id, status)`, `attendance_sessions(session_date desc, division_id, subject_id)`, `profiles(role, status)`, `students(verification_status, is_active)`, `teachers(approval_status, is_active)`, `teacher_invitations(status)`, `attendance_corrections(teacher_id, approval_status)`, `leave_applications(status, created_at desc)`, `fine_assessments(status)`, `announcements(publish_at desc, expires_at)`, `academic_calendar(academic_year_id, event_date)`, `attendance_drafts(teacher_id, updated_at desc)`, partial active `auth_sessions(idle_expires_at)`, and partial `otp_challenges(expires_at)`.
  - Added `service_role`-restricted PostgreSQL aggregate RPCs: `get_admin_dashboard_overview(date, integer)`, `get_teacher_dashboard_overview(uuid, date, integer)`, and `get_student_dashboard_overview(uuid, date, integer)`.
- **Aggregate Dashboard Routes + Fallback** (`server/routes/dashboardRoutes.ts`, `server/router.ts`):
  - Implemented `GET /api/dashboard/admin/overview`, `GET /api/dashboard/teacher/overview`, `GET /api/dashboard/student/overview`, and admin-only PII-free `GET /api/dashboard/perf`.
  - Automatically calls the single-roundtrip SQL RPC (when migration `016` is applied) and gracefully falls back to parallel server queries otherwise.
- **Lightweight Runtime Telemetry** (`server/lib/perf.ts`, `server/router.ts`): Records route durations, status codes, `p50`/`p95`/`max` summaries, and emits `Server-Timing` and `X-Response-Time-Ms` response headers without logging PII.

### C. Client Caching, Instant Layout, Lazy Charts, Large Lists & Bundle Splitting
- **TanStack Query Client Cache with Strict Isolation** (`src/lib/queryClient.ts`, `src/App.tsx`, `src/contexts/AuthContext.tsx`):
  - Configured `attendifyQueryClient` (`staleTime: 25_000`, `gcTime: 5 * 60_000`, `refetchOnWindowFocus: false`, `retry: 1`) with user-scoped keys and synchronous `clearPrivateQueryCache()` on logout/account switch.
- **Persistent Layout & Hover Prefetching** (`src/routes/AppRoutes.tsx`, `src/components/routes/ProtectedRoute.tsx`, `src/components/layout/DashboardLayout.tsx`, `src/lib/prefetch.ts`):
  - Converted role routes to nested React Router v6 layout routes so `<DashboardLayout>` stays mounted across tab switches, keeping Supabase Realtime notification channels persistent and avoiding repeated unread-count queries. Added light hover/focus chunk prefetching via `prefetchRouteChunk`.
- **Progressive Instant Dashboards & Lazy Recharts** (`src/pages/admin/AdminOverviewPage.tsx`, `src/pages/teacher/TeacherOverviewPage.tsx`, `src/pages/student/StudentOverviewPage.tsx`, `src/components/charts/OverviewCharts.tsx`):
  - Headers, greetings, quick-action buttons, and card frames render immediately (`0 ms` layout wait) with compact inline placeholders during first load and zero-flash cached tab switching.
  - Extracted Recharts visualizations into lazy-loaded `OverviewCharts.tsx` with animations disabled (`isAnimationActive={false}`).
- **Memoized Attendance Rows** (`src/pages/teacher/TakeAttendancePage.tsx`):
  - Extracted `React.memo(StudentMarkRow)` with functional state updates inside `useCallback`, preventing full-list re-renders when toggling individual students in large classes (50–500 students).
- **Vite Vendor Splitting & PWA Cache Safety** (`vite.config.ts`):
  - Added `manualChunks` (`vendor-react`, `vendor-query`, `vendor-supabase`, `vendor-charts`, `vendor-export`) and enabled `cleanupOutdatedCaches`, `clientsClaim`, and `skipWaiting` while keeping `/api/*`, `supabase.co`, and `brevo.com` strictly `NetworkOnly`.

---

## 3. Measured Before-and-After Results

### Frontend Bundle Comparison (`vite build`)
| Artifact / Chunk | Before (Baseline) | After (Optimized) | Change |
|---|---:|---:|---|
| Main App Entry (`index-*.js`) | `527.65 kB` | `139.63 kB` (`38.72 kB` gzip) | **-73.5%** initial entry payload |
| React Core (`vendor-react-*.js`) | Bundled in `index` | `167.38 kB` (`54.58 kB` gzip) | Split & cacheable |
| TanStack Query (`vendor-query-*.js`) | N/A | `38.47 kB` (`11.60 kB` gzip) | Dedicated query cache |
| Supabase Client (`vendor-supabase-*.js`) | Bundled in `index` | `232.04 kB` (`60.58 kB` gzip) | Split & cacheable |
| Charts (`vendor-charts-*.js`) | `387.14 kB` (eager on overviews) | `407.30 kB` (`111.44 kB` gzip, lazy-loaded) | Deferred off initial render |
| Export Libs (`jspdf`/`html2canvas`) | `392.09 kB` + `197.64 kB` | `602.17 kB` (`179.48 kB` gzip, lazy on Reports) | Zero cost on dashboards |
| Serverless Bundle (`api/index.mjs`) | `152.91 kB` | Built cleanly (`node scripts/build-api.mjs`) | Externalized native `argon2` |

### Measured API & Load Benchmarks (`api/index.mjs` against live Supabase)
Executed in Node against an ephemeral local HTTP server running `api/index.mjs` connected to live Supabase PostgreSQL:

| Benchmark Scenario | Concurrency | Requests | Avg | p50 | p95 | Max | RPS | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `health_cold` (`/api/health`) | 1 | 1 | `54.4 ms` | `54.4 ms` | `54.4 ms` | `54.4 ms` | `18.4` | `0` |
| `health_warm_c10` (`/api/health`) | 10 | 50 | `18.9 ms` | `14.7 ms` | `36.2 ms` | `37.7 ms` | `500.3` | `0` |
| `session_unauth_cold` (`/api/auth/session`) | 1 | 1 | `758.5 ms` | `758.5 ms` | `758.5 ms` | `758.5 ms` | `1.3` | `0` |
| `session_unauth_warm_c10` | 10 | 50 | `11.9 ms` | `12.2 ms` | `14.1 ms` | `16.6 ms` | `783.7` | `0` |
| `session_unauth_warm_c50` | 50 | 150 | `70.1 ms` | `72.4 ms` | `96.8 ms` | `102.1 ms` | `648.8` | `0` |
| `login_check_c1` (`POST /api/auth/login`) | 1 | 3 | `596.5 ms` | `650.4 ms` | `740.1 ms` | `740.1 ms` | `1.7` | `0` |

### Dashboard API Waterfall Reduction
| Dashboard | Requests per Load (Before) | DB Calls per Load (Before) | Requests After | Tab Re-visit (Within 25s `staleTime`) |
|---|---:|---:|---:|---|
| Admin Overview | `17` (`/api/db/rest`) | `~34` | **`1`** (`/api/dashboard/admin/overview`) | **0 network requests** (`0 ms` cache) |
| Teacher Overview | `6` (`/api/db/rest`) | `~12` | **`1`** (`/api/dashboard/teacher/overview`) | **0 network requests** (`0 ms` cache) |
| Student Overview | `5` (unbounded records) | `~10` | **`1`** (`/api/dashboard/student/overview`) | **0 network requests** (`0 ms` cache) |

### Verification Suite Results (`npm run lint && npm run build && npm test`)
- **ESLint (`npm run lint`)**: Passed (`0` errors, `8` pre-existing `react-refresh` warnings).
- **Production Build (`npm run build`)**: Passed (`Built api/index.mjs successfully`, `tsc -b` 0 errors, Vite built `2438` modules in `12.83s`, PWA precached `81` entries).
- **Automated Tests (`npm test`)**: Passed — **5 test files, 34/34 tests passed** in `6.03s` (`tests/csv.test.ts`, `tests/attendance.test.ts`, `tests/performance-and-cache.test.ts`, `tests/security.test.tsx`, `tests/ui-and-routes.test.tsx`).

---

## 4. Remaining Considerations & Infrastructure Recommendations

1. **Apply Migration `016` in Supabase SQL Editor**: Run `supabase/migrations/016_performance_indexes_and_aggregates.sql` in Supabase to activate the 15 new composite/partial indexes and single-query SQL aggregate RPCs (`get_admin_dashboard_overview`, `get_teacher_dashboard_overview`, `get_student_dashboard_overview`). Until applied, the new `/api/dashboard/*` routes automatically run their parallel Node fallback.
2. **Vercel / Supabase Region Co-Location**: Individual warm Supabase REST roundtrips from local/remote networks measured `118–664 ms` due to geographic network distance. Keeping Vercel Serverless Functions in the same cloud region as the Supabase project (`iad1` / `bom1` / `sin1`) minimizes inter-service RTT further (paid Vercel plans also allow configuring function regions explicitly).
3. **Lighthouse / Browser-Side Web Vitals**: Headless Lighthouse scoring (`LCP`, `INP`, `CLS`) and `250–500` concurrent authenticated load tests were not executed in this workspace environment so free-tier quotas and production accounts remained untouched; bundle chunking, lazy chart loading, instant layout paint, and non-blocking API changes directly target `LCP <= 2.5s`, `INP <= 200ms`, and `CLS <= 0.1`.
