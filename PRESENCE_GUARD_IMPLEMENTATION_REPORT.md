# Attendify PresenceGuard Live — Implementation & Verification Report

**Feature Flag:** `institution_settings.enable_presence_guard` (default `true`) + optional env kill-switch (`DISABLE_PRESENCE_GUARD=true`, `VITE_DISABLE_PRESENCE_GUARD=true`)  
**Migration:** `supabase/migrations/020_presence_guard_live_attendance.sql` (applied cleanly to live database after pre-migration `pg_dump` backup)  
**Protected Preview URL:** https://attendify-coeupfshu-ppdamravati-8475.vercel.app (Vercel Authentication protection enabled; Production unchanged pending promotion approval)

---

## 1. Modified & Created Files

### Database & Environment Templates
- `supabase/migrations/020_presence_guard_live_attendance.sql` (created) — Additive schema changes on `institution_settings`, `trusted_devices`, `qr_attendance_tokens`, `qr_checkins`, plus `attendance_device_requests` and privacy-safe `presence_guard_attempts` with RLS policies and partial indexes.
- `.gitignore` (modified) — Tracks `supabase/migrations/020_presence_guard_live_attendance.sql` while keeping backups, credentials, and historical un-sanitized migrations ignored.
- `.env.example` (modified) — Added placeholders only for `QR_SIGNING_SECRET`, `DISABLE_PRESENCE_GUARD`, and `VITE_DISABLE_PRESENCE_GUARD`.

### Server-Side Core & Security
- `server/lib/env.ts` (modified) — Loads server-only `qrSigningSecret` (`QR_SIGNING_SECRET` with HKDF-SHA256 fallback) and `disablePresenceGuard`. Never sent to browser clients.
- `server/services/trustedDevices.ts` (modified) — Extends Migration `019` `trusted_devices` (`attendify_td` `HttpOnly; SameSite=Lax; Secure` cookie + Redis cache) to separate trusted login status from approved attendance-device status (`verifyApprovedAttendanceDevice`, `inspectAndRegisterAttendanceDevice`), enforce single/configured device limit, block cross-student fingerprint/cookie account switching, and revoke attendance authorization automatically upon logout forget/revocation/password reset/suspension.
- `server/services/presenceGuard.ts` (created) — Implements Haversine boundary distance verification (`computeHaversineMeters`), coordinate validation (`validateCoordinates`), deterministic 5-second cryptographic QR slot generation & constant-time HMAC-SHA256 signature verification (`signQrSlotToken`, `generateQrSlotBatch`, `verifyQrSlotToken`), short-lived attempt challenges (`issueAttemptChallenge`, `verifyAttemptChallenge`), immutable session campus snapshots (`buildCampusSnapshot`), division-level Redis active-session caching (`getCachedActiveLiveSessionsByDivision`, TTL `20s`), and privacy-safe attempt logging (`recordPresenceAttempt`).
- `server/routes/presenceRoutes.ts` (created) — Full Teacher & Student PresenceGuard Live API routes including race-safe check-in (`INSERT` / conditional state transition) and exception/finalization workflows.
- `server/routes/adminRoutes.ts` (modified) — Added Admin MFA/AAL2 + CSRF enforced `GET/POST /api/admin/campus-security` with strict coordinate/radius bounds and immutable before/after audit logging (`CAMPUS_SECURITY_UPDATED`).
- `server/services/rpcBridge.ts` (modified) — Extracted shared `executeSubmitAttendanceAtomic` for atomic session + record persistence, approved-leave reconciliation, Redis cache invalidation, and QStash notification outbox; hardened legacy `student_qr_checkin` to fail closed (`403`) on `session_mode = 'presence_guard'` sessions.
- `server/routes/dbGateway.ts` (modified) — Stripped campus geofencing security columns from generic `PATCH /rest/v1/institution_settings`, blocked direct REST projection of `qr_secret_salt`, and blocked direct client writes to `presence_guard_attempts` and `attendance_device_requests`.
- `server/router.ts` (modified) — Mounted `/api/presence/*`.

### Frontend UI & Package Dependencies
- `package.json` / `package-lock.json` (modified) — Added pure-JS `jsqr` decoder for universal camera QR scanning fallback across mobile browsers and PWAs without `BarcodeDetector`.
- `src/types/database.ts` (modified) — Added typed fields for campus geofencing, live QR modes, verification outcomes, and approved attendance devices.
- `src/pages/admin/AdminSettingsAndLogsPage.tsx` (modified) — Added MFA-protected **Campus & Attendance Security** configuration card (with **Use Current Location**, 100m default radius, accuracy threshold, device limit default 1, live session duration default 2 minutes, feature toggles) and **Student Attendance Device Requests** approval queue.
- `src/pages/teacher/TeacherEnterprisePages.tsx` (modified) — Upgraded `TeacherQrAttendancePage` into **PresenceGuard Live Attendance** with **Start Live Attendance**, **Full-Screen Projector Mode**, dual 5s QR rotation & main session countdown rings, verified/pending/rejected live roster tabs, failure diagnostics, exception resolution with mandatory reasons, division device-request approvals, **Extend +2m**, **End Session**, and atomic **Finalize**.
- `src/pages/teacher/TeacherOverviewPage.tsx` (modified) — Added **Start Live Attendance** quick action button.
- `src/components/student/PresenceGuardLiveCard.tsx` (created) — Automatically renders live sessions on student dashboard & QR check-in page; acquires fresh high-accuracy GPS before opening camera scanner (`BarcodeDetector` + `jsQR`), syncs countdown via `serverNowMs`, keeps scanning continuously if a 5s QR expires mid-flight, offers teacher-assisted exception requests with mandatory reasons, and supports initial/replacement approved-device registration.
- `src/pages/student/StudentOverviewPage.tsx` & `src/pages/student/StudentEligibilityAndQrPage.tsx` (modified) — Integrated `PresenceGuardLiveCard` across dashboard overview and `/student/qr-checkin`.
- `src/components/shared/ProfileSettingsView.tsx` (modified) — Displays `Attendance Approved` badge alongside `Current Device` in Security Settings.

### Tests
- `tests/presence-guard.test.ts` (created) — Backend security integration suite verifying Admin MFA enforcement, immutable campus snapshots, unauthorized teacher rejection, unapproved device rejection, cross-student isolation, outside-campus rejection, low accuracy rejection, strict 5s QR expiry, future-dated/tampered QR rejection, device-clock manipulation rejection, legacy RPC bypass rejection, duplicate prevention, exception resolution, and atomic finalization + cache invalidation.
- `tests/e2e/audit.spec.ts` (modified) — Updated Teacher QR test for **Start Live Attendance** and added Playwright E2E regression test for Student PresenceGuard Live card and Admin Campus Security UI.

---

## 2. API Routes Added / Upgraded

| Endpoint | Role & Security | Purpose |
|---|---|---|
| `GET / POST /api/admin/campus-security` | Admin + MFA (AAL2) + CSRF (POST) | Read/update campus geofence coordinates, 100m default radius, accuracy limit, device limit, and live duration with immutable before/after audit diffs |
| `POST /api/presence/teacher/sessions/start` | Assigned Teacher / MFA Admin + CSRF | Starts PresenceGuard live session, snapshots campus policy, generates server-only salt + initial 30s QR batch, invalidates division Redis cache |
| `GET /api/presence/teacher/sessions/active` | Teacher / MFA Admin | Restores active unfinalized live sessions cleanly after page refresh |
| `GET /api/presence/teacher/sessions/:id/qr` | Owning Teacher / MFA Admin | Serves rolling 6-slot (`30s`) HMAC-signed 5-second QR batch with `serverNowMs` sync (zero DB writes per tick) |
| `GET /api/presence/teacher/sessions/:id/live` | Owning Teacher / MFA Admin | Batched live roster, verified/pending/rejected counts, failure diagnostics, and pending device requests (`3s` Redis micro-cache) |
| `POST /api/presence/teacher/sessions/:id/extend` | Owning Teacher / MFA Admin + CSRF | Extends active window by 1–15 minutes and invalidates division cache |
| `POST /api/presence/teacher/sessions/:id/end` | Owning Teacher / MFA Admin + CSRF | Closes active QR scanning without finalizing roster |
| `POST /api/presence/teacher/sessions/:id/resolve-exception` | Owning Teacher / MFA Admin + CSRF | Resolves student check-in exception with mandatory reason (`>= 5` chars) and audit entry |
| `POST /api/presence/teacher/sessions/:id/finalize` | Owning Teacher / MFA Admin + CSRF | Atomically creates `attendance_sessions` + `attendance_records` via shared `executeSubmitAttendanceAtomic`, applies approved leaves, invalidates caches, and queues notifications |
| `POST /api/presence/teacher/device-requests/review` | Division Teacher / MFA Admin + CSRF | Approves or rejects student attendance-device replacement requests (enforcing per-student device cap) |
| `GET /api/presence/student/active` | Verified Active Student | Redis-cached (`20s` per division) live lecture feed, `serverNowMs`, device approval state, and student check-in status |
| `GET /api/presence/student/devices` | Verified Active Student | Lists student's trusted & attendance-approved devices plus replacement requests |
| `POST /api/presence/student/devices/register-initial` | Verified Active Student + CSRF | Binds student's OTP-trusted `attendify_td` browser as initial approved attendance device (blocks cross-student switching) |
| `POST /api/presence/student/devices/request-replacement` | Verified Active Student + CSRF | Queues replacement approval request with mandatory reason when device cap reached |
| `POST /api/presence/student/prepare` | Verified Active Student + CSRF | Verifies approved attendance device and issues 2-minute HMAC-signed attempt challenge bound to user/student/session/device |
| `POST /api/presence/student/checkin` | Verified Active Student + CSRF | Enforces Layer 1 (`attendify_td` approved device), Layer 2 (Haversine geofence + accuracy threshold), Layer 3 (strict 5s HMAC QR), and race-safe duplicate guard |
| `POST /api/presence/student/assist-request` | Verified Active Student + CSRF | Submits `pending_teacher` exception with mandatory reason when GPS/camera is unavailable |

---

## 3. Verification, Security & Load Benchmarks

### Database Backup & Migration Verification
- Pre-migration backup created cleanly via PostgreSQL 17 `pg_dump.exe` (`backups/supabase-pre-020-2026-12-17.dump`: `760,754` bytes; `.sql`: `751,631` bytes) and verified via `pg_restore --list` (`1,098` entries).
- Applied `020_presence_guard_live_attendance.sql` directly against live Supabase (`20` new columns across `institution_settings`, `trusted_devices`, `qr_attendance_tokens`, `qr_checkins`; new tables `attendance_device_requests`, `presence_guard_attempts`). Existing baseline records untouched (`students: 1`, `teachers: 1`, `active_profiles: 3`, `pg_attempts: 0`).

### Automated Quality, Unit, E2E & Dependency Checks (Post-Final-Edit)
- `npm run lint`: **0 errors** (11 pre-existing/hook-style warnings).
- `npm test` (`vitest run`): **13/13 test files passed, 80/80 tests passed**.
- `npm run build` (`build:api && tsc -b && vite build`): **Succeeded cleanly** (`dist/sw.js` generated with `71` precached entries).
- `npx playwright test --reporter=list`: **8/8 Playwright E2E tests passed** (`48.4s`), including Student PresenceGuard Live card rendering & Admin Campus & Attendance Security UI.
- `npm audit --omit=dev`: **0 production dependency vulnerabilities**.

### Controlled Concurrency & Race-Condition Benchmark (`presence-load-bench.mjs` against Live Supabase + Upstash Redis `preview` namespace)

| Wave Concurrency | Endpoint | Requests | Errors | Throughput (RPS) | Avg Latency (ms) | P95 Latency (ms) | P99 Latency (ms) |
|---:|---|---:|---:|---:|---:|---:|---:|
| 50 | `GET /api/presence/student/active` | 50 | 0 | 104.9 | 366.8 | 435.2 | 473.6 |
| 100 | `GET /api/presence/student/active` | 100 | 0 | 125.0 | 630.9 | 730.2 | 797.8 |
| 200 | `GET /api/presence/student/active` | 200 | 0 | 221.0 | 714.3 | 839.0 | 860.6 |
| 300 | `GET /api/presence/student/active` | 300 | 0 | 233.9 | 943.2 | 1202.7 | 1238.1 |
| 400 | `GET /api/presence/student/active` | 400 | 0 | 325.0 | 876.9 | 1159.4 | 1177.8 |
| 500 | `GET /api/presence/student/active` | 500 | 0 | 299.7 | 1243.6 | 1624.1 | 1640.4 |

- **Simultaneous Duplicate Check-In Race (`25` parallel `POST /api/presence/student/checkin` requests with same approved device, valid GPS, and live 5s QR):**
  - `200 OK` accepted: **1**
  - `409 Conflict` (`DUPLICATE_CHECKIN`): **24**
  - Other unexpected statuses: **0**

### Protected Vercel Preview Probes (`vercel curl`)
- `GET /api/health` -> `200 OK` (`{"ok":true,"service":"attendify-server",...}`)
- `GET /api/auth/session` -> `200 OK` (returns PresenceGuard policy defaults from live DB `campus_radius_meters: 100`, `approved_attendance_devices_limit: 1`, `live_attendance_session_minutes: 2`, `enable_presence_guard: true`)
- `GET /api/presence/student/active` -> `401 Unauthorized` unauthenticated guard
- `GET /api/admin/campus-security` -> `403 Forbidden` fail-closed Admin MFA guard
- QStash daily schedule `scd_7356WyaDzwVx2N6HayHSGP1X2NMA` (`30 18 * * *`, unpaused) verified intact.

---

## 4. Free-Tier Consumption & Performance Characteristics
- **No DB writes per 5-second QR tick:** Teacher browser fetches a rolling batch of `6` future signed slots (`30s` horizon) per `/qr` call (~4 API calls/min for a single active projector).
- **Zero per-second student API calls:** Student countdown rings run on `serverNowMs` offset locally; initial `/student/active` dashboard lookups share a single Redis `SET` key per class division (`20s` TTL -> 1 Redis `GET` for 400 students).
- **Zero QStash / Brevo calls per QR rotation:** Notifications dispatch only once when a teacher clicks **Finalize** (`executeSubmitAttendanceAtomic`).

---

## 5. Known Limitations & Rollback Procedure
- **Browser Geolocation & GPS Trust Boundaries:** Consumer browser/device GPS accuracy varies indoors and is inherently client-reported (PresenceGuard enforces server-side bounds, high-accuracy thresholds, device binding, and short-lived challenges rather than trusting raw frontend flags, while providing audited Teacher-Assisted Verification when campus GPS is unavailable).
- **Instant Feature-Flag Kill-Switch:** Set `DISABLE_PRESENCE_GUARD=true` and `VITE_DISABLE_PRESENCE_GUARD=true` in Vercel Environment Variables (or toggle off **Enable Attendify PresenceGuard Live** in Admin Campus & Attendance Security) to disable PresenceGuard routes & UI without any database rollback.
- **Full Database Restore Rollback:** Pre-020 custom backup is saved locally at `backups/supabase-pre-020-2026-12-17.dump` (`760,754` bytes) and `backups/supabase-pre-020-2026-12-17.sql`.
