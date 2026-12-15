# Upstash Redis Integration & Production Configuration Guide (`REDIS_SETUP.md`)

## 1. Architecture Choice: Vercel Serverless Functions (Not Browser / Not Edge Functions)
Attendify runs Upstash Redis through `@upstash/redis` exclusively inside Vercel Node.js Serverless Functions (`api/index.mjs` compiled from `server/`):
- **Zero TCP Connection Exhaustion**: `@upstash/redis` uses stateless HTTPS REST transport (`fetch`), so 500 concurrent requests across scaling Vercel serverless instances never exhaust Redis TCP sockets.
- **No Frontend Credential Exposure**: `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` never carry a `VITE_` prefix and are strictly excluded from client JavaScript bundles.
- **Single Primary Backend Layer**: Keeping Redis rate limiting, cache-aside reads, and post-commit cache invalidation alongside PostgreSQL `dbGateway.ts` and `dashboardRoutes.ts` prevents split-brain caching across separate Edge/Vercel backends.

---

## 2. Production Environment Variables (Vercel)
Ensure these variables exist in **Vercel Project Settings -> Environment Variables** (`Production` + `Preview`, **without** `VITE_` prefix):

| Variable | Required | Exposure | Purpose |
|---|---|---|---|
| `UPSTASH_REDIS_REST_URL` | Yes | Server-only (`Secret`) | Upstash Redis HTTPS endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | Yes | Server-only (`Secret`) | Upstash Redis bearer token |
| `SUPABASE_URL` | Yes | Server-only (`Config`) | Supabase project API URL |
| `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) | Yes | Server-only (`Secret`) | Privileged backend PostgREST/RPC key |
| `BREVO_API_KEY` | Yes | Server-only (`Secret`) | Brevo Transactional Email v3 API |
| `BREVO_SENDER_EMAIL` | Yes | Server-only (`Config`) | Verified sender email address |
| `BREVO_SENDER_NAME` | Yes | Server-only (`Config`) | `Attendify` |

> Never print or commit `.env` or secret values to Git. `.gitignore` ignores all `.env*` files.

---

## 3. Live Connectivity Verification Result
Verified against configured `.env` Upstash Redis credentials via `@upstash/redis`:
- **Cold `PING` (with TLS handshake)**: `PONG` in **`281.2 ms`**
- **Warm `PING` #1**: `PONG` in **`36.2 ms`**
- **Warm `PING` #2**: `PONG` in **`8.4 ms`**

---

## 4. Resilience & Failure Handling (`server/lib/redis.ts`)
- **Bounded Timeout (`1,200 ms`)**: Every Redis command runs inside `withRedisGuard` with a `1,200 ms` timeout race so a slow/unreachable Redis endpoint never hangs user logins or dashboards.
- **Circuit Breaker (`15 s`)**: On timeout or error, the circuit opens for `15 s` (`bypassedByCircuit` telemetry counter increments) so subsequent traffic immediately bypasses Redis at `0 ms` wait.
- **Safe Fallback**:
  - Dashboard caching falls back seamlessly to authorized PostgreSQL queries/RPCs.
  - Rate limiting (`consumeRateLimit` in `server/lib/http.ts`) falls back cleanly to PostgreSQL `auth_rate_limits` — security checks are **never** bypassed during Redis downtime.

---

## 5. Free-Tier Command Budget Optimization
Target: **~20–30 Redis commands per active student per day** (~400 BCA students -> ~8,000–12,000 cmds/day, well within Upstash's 500,000 commands/month Free Tier):
- Institution settings are L1 memory cached (`30 s`) in front of L2 Redis (`600 s`), cutting burst settings `GET` traffic near zero.
- Attendance mutation invalidation uses batched variadic `DEL` (**1 command** per 100 keys) + **1 shared fence `SET`** instead of scanning Redis (`SCAN` / `KEYS` are avoided completely).
- Timetable invalidation uses an `O(1)` single-key integer epoch counter (`INCR tt:epoch`) instead of enumerating every student/division key.
- Frontend TanStack Query caches responses for `25 s–300 s`, and Realtime listeners pause when `document.hidden === true`.
