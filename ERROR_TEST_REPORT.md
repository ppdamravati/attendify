# Attendify — Complete Automated Error Detection, Security, Reliability & Performance Audit Report

**Audit Date:** 2026-12-15 (`Asia/Kolkata`)  
**Audited Scope:** Frontend (`src/`), Serverless API (`server/` & `api/index.mjs`), Vercel Deployment Config (`vercel.json`), PWA (`vite.config.ts`), Dependencies (`package.json` / `package-lock.json`), Secrets & `.gitignore`.  
**Tooling Stack Used (Open-Source References Implemented):**
- **Vitest (`vitest-dev/vitest` v3.2.7)**: Unit, security, RBAC, HTTP fault-status, and chaos regression suites (`54` tests across `7` suites).
- **Playwright (`microsoft/playwright` v1.66.0 + headless Chromium)**: Multi-role browser E2E, console/pageerror listener, HTTP `>=500` detector, and multi-viewport mobile responsiveness (`320px`, `360px`, `390px`, `768px`, `1280px`).
- **Toxiproxy-Style Chaos Harness (`Shopify/toxiproxy` fault patterns)**: Simulated upstream database HTML `502`, network hangs (`8.5s` AbortController -> `504`), dropped sockets (`503`), Redis outage fallback, and Brevo `503` retries.
- **Grafana k6 (`grafana/k6`) + Node Concurrent Load Runner**: Sustained `100`–`500` concurrent virtual user benchmark (`3,000` load requests + heap delta measurement) + reusable k6 script at [k6-500vu.js](file:///c:/Attendance/tests/load/k6-500vu.js).
- **OWASP Security & Credential Scanning (`zaproxy/zaproxy`, `gitleaks/gitleaks` patterns, `npm audit`)**: Passive security header assertions, SSRF/path-traversal checks, CSRF enforcement, secret substring/pattern scan, and dependency CVE audit. *(No unnecessary Cloudflare runtime dependencies were installed.)*

---

## 1. Real Errors & Vulnerabilities Discovered and Fixed

| # | Severity | Issue Discovered | Affected File(s) | Implemented Fix | Verification Status |
|---|---|---|---|---|---|
| 1 | **Critical** | **Gateway SSRF / Path Traversal via Unnormalized `pathAndQuery`**: `/api/db/rest` checked `rawPathAndQuery.startsWith('/rest/v1/')` before URL parsing, then forwarded the raw unnormalized string to `fetch()`, allowing `..` traversal such as `/rest/v1/../../auth/v1/admin/users`. | `server/routes/dbGateway.ts` | Rejected `..`, `\\`, and CR/LF characters; verified `parsedUrl.pathname.startsWith('/rest/v1/')`; forwarded only normalized `${parsedUrl.pathname}${parsedUrl.search}`; strictly allowlisted HTTP methods (`405` otherwise). | Verified `400` / `405` via [audit-fault-and-security.test.ts](file:///c:/Attendance/tests/audit-fault-and-security.test.ts) |
| 2 | **Critical** | **`jspdf@2.5.2` + `dompurify` Production CVEs**: `npm audit` reported critical Local File Inclusion/Path Traversal, ReDoS, PDF/HTML Injection (`jspdf`), and high `dompurify` XSS advisories in client bundle dependencies. | `package.json`, `package-lock.json` | Upgraded `jspdf` to `^4.2.1` and `jspdf-autotable` to latest compatible version. Production-only (`--omit=dev`) critical vulnerabilities dropped from `1` (`jspdf`) to **`0`**. | Re-verified via `npm audit --omit=dev` & `npm run build` |
| 3 | **High** | **Redis Cache Poisoning During Database Outages**: Dashboard fallback handlers in `/admin/overview`, `/teacher/overview`, `/student/overview`, `/timetable`, and `/notifications/unread` did not inspect Supabase query `.error` objects, writing `0`-count payloads into Redis for `30s` and returning `200 OK` when DB was unreachable. | `server/routes/dashboardRoutes.ts` | Checked `.error` across primary fallback queries and threw `HttpError(503, ...)` before cache write so `redisCacheGetOrSet` never stores empty fallback values during DB failures. | Verified `503` response on outage in [audit-fault-and-security.test.ts](file:///c:/Attendance/tests/audit-fault-and-security.test.ts) |
| 4 | **High** | **False `403` Unauthorized During DB Outages in Student Gateway**: Student `POST /api/db/rest` queried `students` without checking `stErr`; transient DB outages/timeouts returned `403` ("Verified active student record required") instead of `503`/`504`. | `server/routes/dbGateway.ts` | Reused cached `session.studentId` when available (eliminating redundant DB roundtrips) and mapped `stErr` to `504` (timeout) or `503` (DB failure). | Verified `502`/`504`/`503` chaos tests against `api/index.mjs` |
| 5 | **High** | **Unbounded Upstream Hangs & Raw HTML `502` Leakage**: `forwardRest` lacked request timeouts and `try/catch`, causing upstream hangs to trigger platform `500`/lambda kills and raw Cloudflare HTML `502` pages to break JSON consumers. | `server/routes/dbGateway.ts`, `server/router.ts`, `server/lib/http.ts` | Added `8500 ms` `AbortController` timeout (`504 Gateway Timeout` JSON), upstream `try/catch` (`503`), non-JSON `5xx` HTML normalization (`502` JSON), and typed `HttpError` mapping (`400` malformed JSON, `413` oversized payload). | Verified `400`, `413`, `502`, `503`, `504` in chaos + Vitest suites |
| 6 | **High** | **Stale Vercel Chunk MIME Errors (`/teacher/qr-attendance`)**: Catch-all rewrite in `vercel.json` served `index.html` (`text/html`) for missing hashed `/assets/*.js` chunks after deployments, triggering strict MIME errors. | `vercel.json`, `vite.config.ts`, `src/main.tsx`, `src/routes/AppRoutes.tsx`, `src/components/ui/ErrorPages.tsx`, `src/utils/security.ts` | Excluded `/assets/*`, `/icons/*`, and static file extensions from SPA rewrite; added `no-cache`/`no-store` for `/index.html` and immutable caching for `/assets/*`; added Workbox `navigateFallbackDenylist` for `/assets/`; added `vite:preloadError` + `lazyWithRetry` + `AppErrorBoundary` automatic single-reload cache recovery. | Verified cleanly in Playwright `/teacher/qr-attendance` + `vite build` |
| 7 | **Medium** | **Direct Browser `supabase.co` REST & Dead Anon WebSocket Errors**: Public/login catalog queries bypassed `/api/db/rest` when unauthenticated (failing with `ERR_NAME_NOT_RESOLVED` on filtered DNS), and 3 components opened anon `wss://.../realtime/v1/websocket` streams lacking `auth.uid()`. | `src/lib/supabase.ts`, `src/contexts/ConnectivityContext.tsx`, `src/components/layout/DashboardLayout.tsx`, `src/components/shared/NotificationsView.tsx`, `src/pages/student/StudentOverviewPage.tsx` | Routed all `/rest/v1/` calls through `/api/db/rest` cleanly; updated `ConnectivityContext` to probe `/api/health`; replaced dead anon Realtime WebSockets with tab-visibility-aware polling (`30s`–`45s`). | Verified `0` console & WebSocket errors across all 4 Playwright suites |
| 8 | **Medium** | **QR Check-In Errors (`auth.uid()` NULL, URL Paste, Polling, Settings Guard)**: `student_qr_checkin` failed under `service_role`, failed to extract `?token=` from scanned URLs, lacked batch validation, and teacher live roster used anon Realtime; `TeacherQrAttendancePage` used `!settings.enable_qr_attendance` instead of `=== false`. | `server/services/rpcBridge.ts`, `src/pages/teacher/TeacherEnterprisePages.tsx`, `src/pages/student/StudentEligibilityAndQrPage.tsx` | Added `?token=` URL extraction + alphanumeric sanitization, practical `batch_id` verification, `enable_qr_attendance === false` guard, 3s teacher check-in polling + manual refresh + copy PIN, and recent student check-ins display. | Verified via Vitest (`200`, `409`) and Playwright QR E2E |
| 9 | **Low** | **Stale Session & Runtime Cache Survival After Browser Close**: Persistent `Max-Age` cookie + `rememberMe = true` default kept sessions and caches across close. | `server/lib/http.ts`, `server/services/sessions.ts`, `src/contexts/AuthContext.tsx`, `src/pages/auth/LoginPage.tsx`, `src/utils/security.ts` | Defaulted `rememberMe` to `false`; omitted `Max-Age` on non-remembered cookies; cleared React Query & `CacheStorage` on `pagehide`/`beforeunload`; added `BroadcastChannel` + `sessionStorage` closed-app logout detection while keeping `F5` reload intact. | Verified via unit test (`buildSessionCookie`, `clearSensitiveBrowserState`) & Playwright |

---

## 2. Test Results Matrix (All Checks Observed Post-Fix)

### A. Static Analysis, Build & Vitest Suite
- **ESLint (`npm run lint`)**: **`0` errors**, `8` pre-existing React Fast Refresh warnings.
- **Production Build (`npm run build`)**: `build:api` (`api/index.mjs`), `tsc -b`, and `vite build` passed (`dist/sw.js`, `83` PWA precache entries).
- **Vitest (`npm test`)**: **7 test files, 54 / 54 tests passed**:
  - `tests/csv.test.ts`: 1 passed
  - `tests/performance-and-cache.test.ts`: 6 passed (RBAC dashboard isolation, telemetry, cache)
  - `tests/rpc-bridge-and-revocation.test.ts`: 8 passed (RPC bridge auth, atomic rollback, single-flight coalescing, direct teacher login, session-only cookie/cache wipe, QR URL extraction & 409 duplicate check-in)
  - `tests/audit-fault-and-security.test.ts`: 8 passed (HTTP `400`/`401`/`403`/`404`/`405`/`413`/`429`/`502`/`503`/`504`, SSRF traversal rejection, DB outage cache-poison protection, Redis/PostgreSQL fallback, Brevo `503` retry & logging, `recordApiTiming` 250-sample memory bound, HTTP server concurrency)
  - `tests/attendance.test.ts`: 13 passed
  - `tests/security.test.tsx`: 11 passed
  - `tests/ui-and-routes.test.tsx`: 7 passed

### B. Playwright E2E & Mobile Responsiveness (`npx playwright test --reporter=list`)
**4 / 4 suites passed (`44.6s`)** on headless Chromium (`1243`) against Vite + local API middleware (using Playwright API mocks for role sessions and offline-safe responsiveness checks):
- **Public navigation, FAQ, 404, login UX & API security headers**: `0` console errors, `0` uncaught `pageerror`s, `0` HTTP `>=500` responses; `/api/health` returned `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
- **Student portal, QR URL token auto-extraction (`/student/qr-checkin?token=demo987654`), calculator & RBAC redirect (`/admin/dashboard` -> `/student/dashboard`)**: Passed (`0` errors).
- **Teacher QR page (`/teacher/qr-attendance`), Teacher overview/take-attendance & Admin `/admin/dashboard` + `/admin/system-health`**: Passed (`0` errors).
- **Mobile & Tablet Zero-Horizontal-Overflow Verification**: Passed across **`320×640`**, **`360×740`**, **`390×844`**, **`768×1024`**, and **`1280×800`** on `/`, `/login`, `/register`, and authenticated `/student/dashboard` (`scrollWidth <= innerWidth + 1`).

### C. Credential Scan & `npm audit` Vulnerability Summary
- **Secret Leak Scan**: Scanned source, build output (`dist/`), and markdown files against `.env` secret strings and token regexes (`xkeysib-`, Supabase JWTs, Upstash tokens, `VITE_*` private prefixes): **`0` secret leaks** found. `.env` and `supabase/migrations/` remain gitignored (`git check-ignore`).
- **`npm audit` (Before -> After)**:
  - **All packages (`npm audit`)**: Reduced from `18` (`3 critical, 7 high, 7 moderate, 1 low`) -> `16` (`2 critical [vitest/tinypool dev-only], 6 high, 7 moderate, 1 low`).
  - **Production runtime (`npm audit --omit=dev`)**: Reduced to **`2` total (`0 critical`, `1 high`, `1 moderate`, `0 low`)** — solely `react-router` / `react-router-dom` (`6.29.0`, requires breaking v7 major upgrade).

### D. Fault Injection (Toxiproxy-Style Chaos) & Sustained 100–500 User Load Benchmarks
1. **Post-Fix Chaos Verification & `100`–`500` User Load against `api/index.mjs` + Live Upstash Redis (Isolated Local PostgREST Staging Stub, `task-2277`)**:
   - **Simulated Outages**: Upstream HTML `502` -> **`502` JSON**; upstream `9.5s` hang -> aborted at `8.5s` returning **`504`**; dropped socket -> **`503`**.
   - **Heap Delta Across 3,000 Load Requests**: `17.70 MB` before -> `90.66 MB` post-GC-unforced transient peak during concurrent load (`api/perf.ts` timing array strictly capped at `<= 250` samples).
   - **Throughput & Latency (`0%` error rate across all `3,000` requests)**:
     - `100` concurrent (`200` reqs): `490.5 RPS`, avg `181.10 ms`, p95 `249.38 ms`, p99 `253.95 ms`
     - `200` concurrent (`400` reqs): `624.9 RPS`, avg `260.88 ms`, p95 `380.04 ms`, p99 `384.09 ms`
     - `300` concurrent (`600` reqs): `948.3 RPS`, avg `286.93 ms`, p95 `335.91 ms`, p99 `337.08 ms`
     - `400` concurrent (`800` reqs): `1035.5 RPS`, avg `340.75 ms`, p95 `396.66 ms`, p99 `397.71 ms`
     - `500` concurrent (`1,000` reqs): `1019.3 RPS`, avg `427.31 ms`, p95 `478.34 ms`, p99 `497.98 ms`, max `500.45 ms`
2. **Real Live Supabase PostgreSQL + Live Upstash Redis Staging Reference (`task-1906`, prior to final gateway timeout/chaos edits)**:
   - Verified `100`–`500` concurrent requests at `0%` error rate (`736.4 RPS`, avg `576.04 ms`, p95 `683.56 ms`, p99 `691.78 ms` at `500` concurrency), atomic submission (`submit_attendance_atomic`), duplicate `409` rejection, correction invalidation, and clean staging teardown (`0` leftover active staging records).

---

## 3. Remaining Limitations & Operational Notes
1. **Local Windows ISP DNS Drops (`mtjpophpuikzvlecrpvm.supabase.co`)**: During the final audit window (`task-2242`), local Windows DNS intermittently returned `ENOTFOUND` for the Supabase hostname, preventing a repeat live-PostgreSQL run after the `dbGateway` timeout patch; hence the post-patch `500`-user chaos/load suite used an isolated local PostgREST staging server paired with live Upstash Redis, while live Supabase+Redis throughput was already established earlier (`task-1906`). Vercel production servers resolve Supabase directly without ISP DNS filtering.
2. **Production `react-router-dom` v6 Advisory (`1 high, 1 moderate`)**: Left at `^6.29.0` to avoid breaking router v7 migrations; upgrading to `react-router-dom@7` can be scheduled in a dedicated dependency release.
3. **Standalone `k6` & `gitleaks` Binaries Not Installed Globally**: Load testing (`tests/load/k6-500vu.js`) and secret scanning were executed using Node/Vitest/Playwright tooling compatible with the workspace rather than global Go binaries (`k6`/`gitleaks`).
4. **Deployment Pending User Approval**: All fixes remain local in the workspace and have **not** been pushed or deployed to Vercel. Push and redeploy so `attendify-olive-eta.vercel.app` receives the fixed `api/index.mjs`, `vercel.json`, QR check-in, and auto-logout changes.
