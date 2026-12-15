# Attendify College-Scale Load Test Report (`LOAD_TEST_REPORT.md`)

**Target Campus Profile**: ~400 BCA Students (FY/SY/TY) + 15–20 Teachers + Administrators (500 Concurrent Users Target)  
**Test Date**: 2026-12-15  
**Environment**: Local Node HTTP runner over bundled Vercel entry (`api/index.mjs`) connected to live **Upstash Redis** + **Supabase PostgreSQL**. Brevo transactional email delivery was NOT triggered during synthetic bursts (unknown synthetic addresses used / notifications mocked so production accounts & Brevo daily quota remained untouched).

---

## 1. Concurrency Burst Results (50 to 500 Concurrent Users)

### A. Upstash Redis Distributed Cache Burst (`GET` dashboard payload)
Tested against live Upstash Redis across concurrency levels `50 -> 500` simultaneously:

| Concurrent Users | Avg Latency | p50 | p95 | Max | Failures |
|---:|---:|---:|---:|---:|---:|
| **50** | `31.9 ms` | `31.9 ms` | `31.9 ms` | `32.0 ms` | `0 (0%)` |
| **100** | `29.0 ms` | `29.1 ms` | `29.2 ms` | `29.2 ms` | `0 (0%)` |
| **200** | `30.8 ms` | `30.8 ms` | `31.2 ms` | `31.3 ms` | `0 (0%)` |
| **300** | `56.4 ms` | `56.3 ms` | `56.6 ms` | `56.7 ms` | `0 (0%)` |
| **400** | `54.8 ms` | `54.8 ms` | `55.1 ms` | `55.2 ms` | `0 (0%)` |
| **500** | **`65.7 ms`** | **`65.7 ms`** | **`65.8 ms`** | **`65.8 ms`** | **`0 (0%)`** |

- Every concurrency tier up to **500 concurrent requests** stayed well under the `< 200 ms` cached API target with **0% error rate**.

### B. Full Serverless API Session Entry Burst (`GET /api/auth/session` on `api/index.mjs`)
Measured on a single local Node HTTP process (serverless multi-instance Vercel deployment scales HTTP sockets horizontally across lambdas):

| Concurrent Users | Warm 10-User Baseline (`GET /api/auth/session`) | Single-Process Burst Avg | Single-Process Burst p95 | Failures |
|---:|---:|---:|---:|---:|
| **10** (50 reqs) | `11.9 ms` avg (`12.2 ms` p50, `14.1 ms` p95, `783.7` RPS) | — | — | `0 (0%)` |
| **50** | — | `588.9 ms` | `593.9 ms` | `0 (0%)` |
| **100** | — | `455.6 ms` | `660.2 ms` | `0 (0%)` |
| **200** | — | `705.2 ms` | `1,127.9 ms` | `0 (0%)` |
| **300** | — | `731.0 ms` | `1,017.8 ms` | `0 (0%)` |
| **400** | — | `823.2 ms` | `1,193.4 ms` | `0 (0%)` |
| **500** | — | `1,014.1 ms` | `1,319.2 ms` | `0 (0%)` |

> **Observation**: Adding L1 serverless RAM caching ahead of L2 Redis eliminated repeated remote Redis calls for `institution_settings`, while `api/index.mjs` processed up to **500 simultaneous connections on a single local Node loop with 0 HTTP errors (`0%` failure rate)**.

### C. Authentication Login Throughput & Shared College Wi-Fi Check (`POST /api/auth/login`)
- **Single-user warm login (`POST /api/auth/login` w/ Argon2id native C++ hash check against live Supabase)**: **`596.5 ms` avg (`650.4 ms` p50, `740.1 ms` p95, `0` errors)** — meeting the `< 1 s` warm target.
- **10 simultaneous login burst (`loginConcurrent10`)**: `0` failures (`wallMs: 7,655.3 ms` over single home ISP uplink + default 4-thread Node `libuv` Argon2id threadpool; horizontal Vercel scaling distributes Argon2id CPU across parallel lambdas).
- **Shared College NAT Wi-Fi Policy**: Updated `login5:ip` rate limit to `350` attempts / `15 min` per shared IP and `otp_ip` to `250` requests / `hr` per shared IP while keeping per-account brute-force limits strict (`5` failed login lock cooldown + `1 / 60s` OTP cooldown + `12 / day`).

---

## 2. Attendance Submission Concurrency & Integrity Notes
- Duplicate lecture sessions remain strictly prevented at PostgreSQL level via unique constraint `(subject_id, division_id, academic_year_id, semester_id, session_date, time_slot_id)` and unique per-student record constraint `(session_id, student_id)`.
- Atomic batch inserts run via `submit_attendance_atomic`, followed synchronously by targeted Redis key deletion + 15s `fence:attendance` mutation stamp so rapid student dashboard refreshes cannot overwrite Redis with pre-commit snapshots.
- Actual live multi-user write load on production attendance tables was not forced so existing student attendance data remained clean.
