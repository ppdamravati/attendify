# Attendify Cache Architecture (`CACHE_ARCHITECTURE.md`)

## 1. Two-Tier & Three-Tier Cache Hierarchy

| Layer | Technology | Scope | Isolation / Security |
|---|---|---|---|
| **L1 Client Query Cache** | `@tanstack/react-query` (`src/lib/queryClient.ts`) | Browser tab memory (`staleTime: 25s–300s`, `gcTime: 5m`) | Keyed per `user.id` / `student.id` / `teacher.id`. Strictly cleared synchronously via `clearPrivateQueryCache()` on sign-out and account switch. Never stored in `localStorage`. |
| **L2 Serverless RAM Cache** | Node warm process memory (`server/lib/redis.ts`, `server/lib/env.ts`) | Warm serverless instance (`30s` TTL for non-PII `institution_settings`, memoized `getServerConfig`) | Stores only non-PII institutional policy settings; invalidated immediately on write within instance and via Redis DEL cross-instance. |
| **L3 Distributed Cache** | Upstash Redis (`server/lib/redis.ts`) | Cross-lambda shared institutional/user cache | Session + active account + RBAC verified **before** reading Redis (`getSessionFromRequest`). Keys strictly namespaced by institution and role/entity ID. |
| **Source of Truth** | Supabase PostgreSQL | Permanent durable storage & atomic RPCs | Row Level Security + `SECURITY DEFINER` RPCs + PostgreSQL constraints remain authoritative on every write and cache miss. |

---

## 2. Key Namespace & TTL Policy

All cache keys follow strict institution and user/entity boundaries via `buildCacheKey`:
`attendify:v1:inst:<institutionId>:<scope>...`

| Resource | Key Pattern | Redis TTL | Client `staleTime` | Endpoint |
|---|---|---:|---:|---|
| Student Overview | `attendify:v1:inst:default:student:<studentId>:overview` | `30 s` | `25 s` | `GET /api/dashboard/student/overview` |
| Student Subject Stats | `attendify:v1:inst:default:student:<studentId>:subjects` | `60 s` | `60 s` | `GET /api/dashboard/student/subjects` |
| Teacher Overview | `attendify:v1:inst:default:teacher:<teacherId>:overview` | `30 s` | `25 s` | `GET /api/dashboard/teacher/overview` |
| Admin Overview | `attendify:v1:inst:default:admin:overview` | `30 s` | `25 s` | `GET /api/dashboard/admin/overview` |
| Smart Timetable | `attendify:v1:inst:default:timetable:v<epoch>:<role>:<scopeId>` | `300 s` | `300 s` | `GET /api/dashboard/timetable` |
| Academic Settings | `attendify:v1:inst:default:settings` | `600 s` | App auth ctx | L1+L2 `getInstitutionSettingsWithRedis` |
| Notification Unread Count | `attendify:v1:inst:default:notif:unread:<userId>` | `15 s` | Realtime + focus-aware | `GET /api/dashboard/notifications/unread` |
| Distributed Rate Limit | `attendify:v1:rl:<bucketKey>` | `60s–86,400s` | N/A (Server-only) | `consumeRateLimit` (`INCR` + `TTL`/`EXPIRE`) |

> **Privacy Rule**: Service Worker (`vite.config.ts`) enforces `NetworkOnly` on `/api/*`, `supabase.co`, `/rest/*`, `/auth/*`, `/realtime/*`, and `/storage/*`, and `vercel.json` / `server/lib/http.ts` send `Cache-Control: no-store` on all API responses so private academic records are never CDN- or browser-HTTP-cached.

---

## 3. Instant Invalidation & Concurrent Stale-Repopulation Prevention

Whenever a teacher submits attendance (`submit_attendance_atomic`), edits a session (`update_session_attendance_within_window`), reviews a correction (`review_attendance_correction`), or approves a leave (`review_leave_application`), `server/routes/dbGateway.ts` executes:

1. **PostgreSQL Commit First**: Waits for Supabase REST/RPC `2xx` confirmation.
2. **Targeted Key Deletion (No Global Flush)**: `invalidateAttendanceMutationCaches` collects only affected `studentIds` + `teacherId` + `admin:overview` and deletes them in batched variadic `DEL` commands (`1` command per `100` keys).
3. **15-Second Mutation Timestamp Fence (`fence:attendance`)**: Writes `SET attendify:v1:inst:default:fence:attendance <nowMs> EX 15` in the same pipeline. Any concurrent `redisCacheGetOrSet` reader that started querying PostgreSQL *before* `fenceTimestamp` sees `fenceValue >= fetchStartMs - 50` and **skips writing its stale DB snapshot back to Redis**, guaranteeing concurrent submissions never re-poison fresh caches.
4. **Timetable Version Epoch**: Timetable/subject/slot/calendar changes call `INCR attendify:v1:inst:default:tt:epoch` (`1` command, zero `SCAN`), immediately rotating keys for all divisions/teachers.
5. **Client Immediate Sync**: [TakeAttendancePage.tsx](file:///c:/Attendance/src/pages/teacher/TakeAttendancePage.tsx) invalidates React Query `['dashboard']` and `['student']` keys synchronously on submit, and [TimetableView.tsx](file:///c:/Attendance/src/components/shared/TimetableView.tsx) invalidates `['dashboard', 'timetable']` on admin save.
