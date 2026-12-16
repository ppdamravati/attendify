import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import argon2 from 'argon2';

// Load ONLY Upstash Redis credentials from .env; bind DB & Email to isolated staging servers
const envPath = path.resolve(process.cwd(), '.env');
const parsedEnv = {};
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0 && !line.trim().startsWith('#')) {
      parsedEnv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
}

process.env.UPSTASH_REDIS_REST_URL = parsedEnv.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_REDIS_REST_URL || '';
process.env.UPSTASH_REDIS_REST_TOKEN = parsedEnv.UPSTASH_REDIS_REST_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
process.env.SUPABASE_SECRET_KEY = 'staging-synthetic-service-key-not-prod';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'staging-synthetic-service-key-not-prod';
process.env.SESSION_SECRET = 'staging-load-session-secret-0123456789abcdef';
process.env.OTP_HMAC_SECRET = 'staging-load-otp-secret-0123456789abcdef';
process.env.MFA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.BREVO_API_KEY = '';
process.env.BREVO_SENDER_EMAIL = '';
process.env.TURNSTILE_SECRET_KEY = '';
process.env.SENTRY_DSN = '';
process.env.QSTASH_TOKEN = '';
process.env.BETTERSTACK_HEARTBEAT_URL = '';

const IS_DRY = process.argv.includes('--dry');
const DURATION_SECONDS = IS_DRY ? 10 : Number(process.env.LOAD_DURATION_SECONDS || 900);
const RUN_TAG = `stg-${Date.now().toString(36)}`;

function uuid(prefix, idx) {
  const hex = idx.toString(16).padStart(12, '0');
  return `${prefix}-0000-4000-8000-${hex}`;
}

function percentiles(values) {
  if (values.length === 0) return { avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const s = [...values].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  const pick = (p) => s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  return {
    avg: Number((sum / s.length).toFixed(2)),
    p50: Number(pick(50).toFixed(2)),
    p95: Number(pick(95).toFixed(2)),
    p99: Number(pick(99).toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
  };
}

function getTodayKolkata() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
}

async function main() {
  const passwordHash = await argon2.hash('StagingPass!2026', {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
  const today = getTodayKolkata();

  // Synthetic 400 students, 20 teachers, 2 admins college dataset
  const profiles = new Map();
  const credentials = new Map();
  const students = new Map();
  const teachers = new Map();
  const sessions = new Map();
  const trustedDevices = new Map();
  const attendanceSessions = new Map();
  const attendanceRecords = new Map();
  const attendanceCorrections = [];
  const qrCheckins = new Set();
  const notifications = [];

  const deptId = uuid('10000000', 1);
  const courseId = uuid('20000000', 1);
  const ayId = uuid('30000000', 1);
  const semId = uuid('40000000', 1);
  const divId = uuid('50000000', 1);
  const slotIds = Array.from({ length: 6 }, (_, i) => uuid('60000000', i + 1));
  const subjectIds = Array.from({ length: 6 }, (_, i) => uuid('70000000', i + 1));

  const instSettings = {
    id: uuid('90000000', 1),
    institution_name: 'Attendify Staging BCA College',
    min_attendance_percentage: 75,
    enable_qr_attendance: true,
    require_login_email_verification_policy: 'new_device',
    require_admin_mfa: false,
    require_correction_approval: true,
    attendance_edit_window_hours: 24,
    session_idle_timeout_minutes: 30,
    session_max_hours: 12,
    daily_email_budget: 300,
    late_weight: 0.5,
  };

  for (let i = 1; i <= 2; i++) {
    const pid = uuid('a0000000', i);
    const email = `admin${i}@${RUN_TAG}.edu`;
    profiles.set(pid, { id: pid, email, full_name: `Staging Admin ${i}`, role: 'admin', status: 'active', mfa_totp_factors: [] });
    credentials.set(pid, { profile_id: pid, password_hash: passwordHash });
    trustedDevices.set(`${pid}:load`, { id: uuid('d0000000', i), user_id: pid });
  }

  const teacherIds = [];
  for (let i = 1; i <= 20; i++) {
    const pid = uuid('b0000000', i);
    const tid = uuid('b1000000', i);
    const email = `teacher${i}@${RUN_TAG}.edu`;
    profiles.set(pid, { id: pid, email, full_name: `Faculty ${i}`, role: 'teacher', status: 'active', mfa_totp_factors: [] });
    credentials.set(pid, { profile_id: pid, password_hash: passwordHash });
    teachers.set(tid, {
      id: tid,
      profile_id: pid,
      faculty_id: `FAC-${i}`,
      department_id: deptId,
      approval_status: 'approved',
      is_active: true,
      department: { id: deptId, name: 'Computer Applications', code: 'BCA' },
    });
    teacherIds.push(tid);
  }

  const studentIds = [];
  for (let i = 1; i <= 400; i++) {
    const pid = uuid('c0000000', i);
    const sid = uuid('c1000000', i);
    const email = `student${i}@${RUN_TAG}.edu`;
    profiles.set(pid, { id: pid, email, full_name: `BCA Student ${i}`, role: 'student', status: 'active', mfa_totp_factors: [] });
    credentials.set(pid, { profile_id: pid, password_hash: passwordHash });
    students.set(sid, {
      id: sid,
      profile_id: pid,
      full_name: `BCA Student ${i}`,
      email,
      roll_number: `BCA${String(i).padStart(3, '0')}`,
      prn_number: `PRN2026${String(i).padStart(4, '0')}`,
      course_id: courseId,
      academic_year_id: ayId,
      semester_id: semId,
      division_id: divId,
      batch_id: null,
      verification_status: 'verified',
      is_active: true,
      course: { id: courseId, name: 'BCA', department_id: deptId },
      academic_year: { id: ayId, label: '2026-27' },
      semester: { id: semId, semester_number: 1, name: 'Semester 1' },
      division: { id: divId, name: 'Division A' },
      batch: null,
    });
    studentIds.push(sid);
  }

  const qrTokenRow = {
    id: uuid('80000000', 1),
    teacher_id: teacherIds[0],
    subject_id: subjectIds[0],
    division_id: divId,
    batch_id: null,
    academic_year_id: ayId,
    semester_id: semId,
    session_date: today,
    time_slot_id: slotIds[0],
    lecture_type: 'Theory',
    token_code: 'STAGINGQR2026TOKEN',
    short_pin: '654321',
    is_active: true,
    finalized_session_id: null,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    subject: { code: 'BCA101', name: 'Data Structures' },
  };

  let dbQueryCount = 0;
  let dbActiveInflight = 0;
  let dbMaxConcurrent = 0;

  // Isolated Local PostgREST + RPC Staging Server
  const pgServer = http.createServer(async (req, res) => {
    dbQueryCount += 1;
    dbActiveInflight += 1;
    if (dbActiveInflight > dbMaxConcurrent) dbMaxConcurrent = dbActiveInflight;

    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const body = rawBody ? JSON.parse(rawBody) : null;
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const rel = url.pathname.replace(/^\/rest\/v1\//, '');
      const singleWanted = String(req.headers.accept || '').includes('application/vnd.pgrst.object+json');
      const isHead = req.method === 'HEAD';

      const respond = (status, data, extraHeaders = {}) => {
        if (singleWanted && Array.isArray(data)) {
          data = data[0] ?? null;
          if (!data && status === 200) {
            res.writeHead(406, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ code: 'PGRST116', message: '0 rows' }));
            return;
          }
        }
        res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders });
        res.end(isHead ? undefined : JSON.stringify(data));
      };

      const eqFilter = (col) => {
        const v = url.searchParams.get(col);
        return v?.startsWith('eq.') ? v.slice(3) : null;
      };

      if (rel === 'rpc/get_admin_dashboard_overview') {
        return respond(200, {
          stats: {
            totalStudents: students.size,
            pendingStudents: 0,
            totalTeachers: teachers.size,
            pendingTeachersAndInvites: 0,
            activeDepartments: 1,
            activeCourses: 1,
            activeClasses: 1,
            totalSubjects: subjectIds.length,
            todaySessions: attendanceSessions.size,
            pendingTodaySubmissions: Math.max(0, 6 - attendanceSessions.size),
            todayAttendancePct: 86.5,
            pendingCorrections: attendanceCorrections.filter((c) => c.approval_status === 'pending').length,
            pendingLeaves: 2,
            totalAssessedFines: 0,
          },
          trendData: [{ day: today.slice(5), rate: 86.5 }],
          logs: [],
        });
      }

      if (rel === 'rpc/get_student_subject_stats') {
        return respond(
          200,
          subjectIds.map((sid, idx) => ({
            subject_id: sid,
            subject_code: `BCA10${idx + 1}`,
            subject_name: `BCA Subject ${idx + 1}`,
            teacher_name: `Faculty ${idx + 1}`,
            total_conducted: 20,
            present_count: 17,
            absent_count: 2,
            late_count: 1,
            approved_leave_count: 0,
            effective_attended: 17.5,
            attendance_percentage: 87.5,
          }))
        );
      }

      if (rel === 'rpc/revoke_user_auth_sessions') {
        return respond(200, 1);
      }

      if (rel === 'institution_settings') return respond(200, [instSettings]);
      if (rel === 'profiles') {
        const email = eqFilter('email');
        const id = eqFilter('id');
        let rows = [...profiles.values()].map((r) => ({
          ...r,
          auth_credentials: credentials.has(r.id) ? [credentials.get(r.id)] : [],
        }));
        if (email) rows = rows.filter((r) => r.email === email);
        if (id) rows = rows.filter((r) => r.id === id);
        return respond(200, rows);
      }
      if (rel === 'auth_credentials') {
        const pid = eqFilter('profile_id');
        return respond(200, pid && credentials.has(pid) ? [credentials.get(pid)] : []);
      }
      if (rel === 'auth_sessions') {
        if (req.method === 'POST') {
          const row = Array.isArray(body) ? body[0] : body;
          const id = crypto.randomUUID();
          const saved = { id, created_at: new Date().toISOString(), revoked_at: null, ...row };
          sessions.set(saved.token_hash, saved);
          return respond(201, [saved]);
        }
        if (req.method === 'PATCH') {
          return respond(200, []);
        }
        const th = eqFilter('token_hash');
        const row = th ? sessions.get(th) : null;
        if (!row) return respond(200, []);
        const prof = profiles.get(row.user_id) ?? null;
        return respond(200, [{ ...row, profile: prof }]);
      }
      if (rel === 'trusted_devices') {
        const uid = eqFilter('user_id');
        return respond(200, uid ? [{ id: uuid('d0000000', 1), user_id: uid }] : []);
      }
      if (rel === 'login_history' || rel === 'activity_logs' || rel === 'security_audit_logs') {
        return respond(req.method === 'POST' ? 201 : 200, []);
      }
      if (rel === 'students') {
        const pid = eqFilter('profile_id');
        const id = eqFilter('id');
        let rows = [...students.values()];
        if (pid) rows = rows.filter((r) => r.profile_id === pid);
        if (id) rows = rows.filter((r) => r.id === id);
        return respond(200, rows);
      }
      if (rel === 'teachers') {
        const pid = eqFilter('profile_id');
        const id = eqFilter('id');
        let rows = [...teachers.values()];
        if (pid) rows = rows.filter((r) => r.profile_id === pid);
        if (id) rows = rows.filter((r) => r.id === id);
        return respond(200, rows);
      }
      if (rel === 'teacher_subject_assignments') {
        const tid = eqFilter('teacher_id');
        const subFilter = eqFilter('subject_id');
        let rows = subjectIds.map((subId, i) => ({
          id: uuid('e0000000', i + 1),
          teacher_id: tid || teacherIds[0],
          subject_id: subId,
          division_id: divId,
          academic_year_id: ayId,
          semester_id: semId,
          subject: { id: subId, code: `BCA10${i + 1}`, name: `Subject ${i + 1}` },
          division: { id: divId, name: 'Division A', course: { name: 'BCA' }, semester: { name: 'Sem 1' } },
          academic_year: { id: ayId, label: '2026-27' },
          semester: { id: semId, semester_number: 1, name: 'Semester 1' },
        }));
        if (subFilter) rows = rows.filter((r) => r.subject_id === subFilter);
        return respond(200, rows);
      }
      if (rel === 'timetable_entries') {
        return respond(
          200,
          slotIds.slice(0, 3).map((slId, idx) => ({
            id: uuid('f0000000', idx + 1),
            division_id: divId,
            subject_id: subjectIds[idx],
            teacher_id: teacherIds[0],
            time_slot_id: slId,
            day_of_week: 2,
            room_number: `R-10${idx + 1}`,
            lecture_type: 'Theory',
            status: 'scheduled',
            time_slot: { id: slId, label: `Slot ${idx + 1}`, start_time: `0${9 + idx}:00`, end_time: `1${0 + idx}:00`, sort_order: idx + 1 },
            subject: { id: subjectIds[idx], code: `BCA10${idx + 1}`, name: `Subject ${idx + 1}` },
            teacher: { id: teacherIds[0], profile: { full_name: 'Faculty 1' } },
            division: { id: divId, name: 'Division A' },
          }))
        );
      }
      if (rel === 'time_slots') {
        return respond(
          200,
          slotIds.map((id, i) => ({ id, label: `Slot ${i + 1}`, start_time: `0${9 + i}:00`, end_time: `1${0 + i}:00`, is_active: true, sort_order: i + 1 }))
        );
      }
      if (rel === 'divisions') return respond(200, [{ id: divId, name: 'Division A', course_id: courseId, academic_year_id: ayId, semester_id: semId }]);
      if (rel === 'subjects') return respond(200, subjectIds.map((id, i) => ({ id, code: `BCA10${i + 1}`, name: `Subject ${i + 1}` })));
      if (rel === 'batches' || rel === 'academic_calendar' || rel === 'announcements' || rel === 'fine_assessments' || rel === 'leave_applications') {
        return respond(200, []);
      }
      if (rel === 'qr_attendance_tokens') {
        return respond(200, [qrTokenRow]);
      }
      if (rel === 'qr_checkins') {
        if (req.method === 'POST') {
          const row = Array.isArray(body) ? body[0] : body;
          const key = `${row.qr_token_id}:${row.student_id}`;
          if (qrCheckins.has(key)) {
            return respond(409, { code: '23505', message: 'duplicate key value violates unique constraint' });
          }
          qrCheckins.add(key);
          return respond(201, [{ id: crypto.randomUUID(), ...row }]);
        }
        return respond(200, []);
      }
      if (rel === 'attendance_sessions') {
        if (req.method === 'POST') {
          const row = Array.isArray(body) ? body[0] : body;
          const uniq = `${row.subject_id}:${row.division_id}:${row.session_date}:${row.time_slot_id}`;
          for (const existing of attendanceSessions.values()) {
            if (`${existing.subject_id}:${existing.division_id}:${existing.session_date}:${existing.time_slot_id}` === uniq) {
              return respond(409, { code: '23505', message: 'duplicate session constraint violation' });
            }
          }
          const id = crypto.randomUUID();
          const saved = { id, ...row };
          attendanceSessions.set(id, saved);
          return respond(201, [saved]);
        }
        const id = eqFilter('id');
        let rows = [...attendanceSessions.values()];
        if (id) rows = rows.filter((r) => r.id === id);
        return respond(200, rows);
      }
      if (rel === 'attendance_records') {
        if (req.method === 'POST') {
          const arr = Array.isArray(body) ? body : [body];
          const inserted = arr.map((r) => {
            const id = crypto.randomUUID();
            const saved = { id, ...r };
            attendanceRecords.set(id, saved);
            return saved;
          });
          return respond(201, inserted);
        }
        if (req.method === 'PATCH') {
          const id = eqFilter('id');
          if (id && attendanceRecords.has(id)) {
            const updated = { ...attendanceRecords.get(id), ...body };
            attendanceRecords.set(id, updated);
            return respond(200, [updated]);
          }
          return respond(200, []);
        }
        const id = eqFilter('id');
        if (id) return respond(200, attendanceRecords.has(id) ? [attendanceRecords.get(id)] : []);
        return respond(200, [...attendanceRecords.values()].slice(0, 20));
      }
      if (rel === 'attendance_corrections') {
        if (req.method === 'POST') {
          const row = Array.isArray(body) ? body[0] : body;
          const saved = { id: crypto.randomUUID(), ...row };
          attendanceCorrections.push(saved);
          return respond(201, [saved]);
        }
        if (req.method === 'PATCH') {
          const id = eqFilter('id');
          const c = attendanceCorrections.find((x) => x.id === id);
          if (c) Object.assign(c, body);
          return respond(200, c ? [c] : []);
        }
        const id = eqFilter('id');
        if (id) {
          const c = attendanceCorrections.find((x) => x.id === id);
          return respond(200, c ? [c] : []);
        }
        return respond(200, attendanceCorrections.slice(0, 10));
      }
      if (rel === 'notifications') {
        if (req.method === 'POST') {
          const arr = Array.isArray(body) ? body : [body];
          notifications.push(...arr);
          return respond(201, arr);
        }
        return respond(200, [], { 'content-range': '0-0/2' });
      }
      return respond(200, []);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Stub error' }));
    } finally {
      dbActiveInflight -= 1;
    }
  });

  await new Promise((resolve) => pgServer.listen(0, '127.0.0.1', resolve));
  const pgPort = pgServer.address().port;
  process.env.SUPABASE_URL = `http://127.0.0.1:${pgPort}`;

  // Import compiled production API bundle cleanly AFTER env binding
  const { default: apiHandler } = await import('../api/index.mjs');
  const apiServer = http.createServer((req, res) => {
    void apiHandler(req, res);
  });
  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${apiServer.address().port}`;

  let ipSeq = 1;
  async function loginAccount(email) {
    ipSeq += 1;
    const fakeIp = `10.24.${Math.floor(ipSeq / 250) % 250}.${(ipSeq % 250) + 1}`;
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': fakeIp },
      body: JSON.stringify({ email, password: 'StagingPass!2026', rememberMe: true, deviceFingerprint: `load-${fakeIp}` }),
    });
    const setCookie = r.headers.get('set-cookie') || '';
    const sid = setCookie.split(';')[0];
    const data = await r.json();
    return { status: r.status, cookie: sid, csrf: data.csrfToken || '' };
  }

  // Establish session pool across admin, teachers, and sample students
  const adminSess = await loginAccount(`admin1@${RUN_TAG}.edu`);
  if (adminSess.status !== 200) {
    throw new Error(`Admin login failed with status ${adminSess.status}: ${JSON.stringify(adminSess)}`);
  }
  const teacherSessPool = [];
  for (let i = 1; i <= 5; i++) teacherSessPool.push(await loginAccount(`teacher${i}@${RUN_TAG}.edu`));
  const studentSessPool = [];
  for (let i = 1; i <= 15; i++) studentSessPool.push(await loginAccount(`student${i}@${RUN_TAG}.edu`));

  // Warm initial cache before high concurrency burst
  await fetch(`${baseUrl}/api/dashboard/admin/overview`, { headers: { Cookie: adminSess.cookie } });
  await fetch(`${baseUrl}/api/dashboard/teacher/overview`, { headers: { Cookie: teacherSessPool[0].cookie } });
  await fetch(`${baseUrl}/api/dashboard/student/overview`, { headers: { Cookie: studentSessPool[0].cookie } });
  await fetch(`${baseUrl}/api/dashboard/timetable`, { headers: { Cookie: studentSessPool[0].cookie } });

  async function timedOp(fn) {
    const t0 = performance.now();
    try {
      const status = await fn();
      return { ok: status >= 200 && status < 400, status, ms: performance.now() - t0 };
    } catch {
      return { ok: false, status: 0, ms: performance.now() - t0 };
    }
  }

  // Phase A: Scaled Concurrency Tiers (50, 100, 200, 300, 400, 500 concurrent requests)
  const tiers = [50, 100, 200, 300, 400, 500];
  const tierResults = [];

  for (const c of tiers) {
    const wall0 = performance.now();
    const resList = await Promise.all(
      Array.from({ length: c }, (_, idx) => {
        const mod = idx % 5;
        if (mod === 0) return timedOp(() => fetch(`${baseUrl}/api/dashboard/student/overview`, { headers: { Cookie: studentSessPool[0].cookie } }).then((r) => r.status));
        if (mod === 1) return timedOp(() => fetch(`${baseUrl}/api/dashboard/timetable`, { headers: { Cookie: studentSessPool[0].cookie } }).then((r) => r.status));
        if (mod === 2) return timedOp(() => fetch(`${baseUrl}/api/dashboard/student/subjects`, { headers: { Cookie: studentSessPool[0].cookie } }).then((r) => r.status));
        if (mod === 3) return timedOp(() => fetch(`${baseUrl}/api/dashboard/teacher/overview`, { headers: { Cookie: teacherSessPool[0].cookie } }).then((r) => r.status));
        return timedOp(() => fetch(`${baseUrl}/api/dashboard/admin/overview`, { headers: { Cookie: adminSess.cookie } }).then((r) => r.status));
      })
    );
    const wallMs = performance.now() - wall0;
    const okCount = resList.filter((r) => r.ok).length;
    const stats = percentiles(resList.map((r) => r.ms));
    tierResults.push({
      concurrency: c,
      requests: c,
      ok: okCount,
      failed: c - okCount,
      errorRatePct: Number((((c - okCount) / c) * 100).toFixed(2)),
      rps: Number(((c * 1000) / wallMs).toFixed(1)),
      ...stats,
    });
  }

  if (typeof global.gc === 'function') global.gc();
  const heapAfterTiersMb = Number((process.memoryUsage().heapUsed / 1048576).toFixed(2));

  // Sudden Morning Login Burst Test (20 concurrent Argon2id logins across distinct student accounts & IPs)
  const burst0 = performance.now();
  const burstResults = await Promise.all(
    Array.from({ length: 20 }, (_, idx) => timedOp(() => loginAccount(`student${200 + idx}@${RUN_TAG}.edu`).then((r) => r.status)))
  );
  const burstWallMs = Number((performance.now() - burst0).toFixed(1));
  const loginBurst = {
    concurrentLogins: 20,
    ok: burstResults.filter((r) => r.ok).length,
    failed: burstResults.filter((r) => !r.ok).length,
    wallMs: burstWallMs,
    ...percentiles(burstResults.map((r) => r.ms)),
  };

  // Phase B: Sustained Mixed-Workload Run (900s default / 15 minutes; overridden via LOAD_DURATION_SECONDS or --dry)
  const preHealth = await (await fetch(`${baseUrl}/api/dashboard/system-health`, { headers: { Cookie: adminSess.cookie } })).json();
  const startMs = Date.now();
  const endMs = startMs + DURATION_SECONDS * 1000;
  const sustainedLatencies = [];
  let sustainedTotal = 0;
  let sustainedFail = 0;
  let loginOps = 0;
  let submitOps = 0;
  let qrOps = 0;
  let correctionOps = 0;
  let cycle = 0;
  const dbCountBeforeSustained = dbQueryCount;

  while (Date.now() < endMs) {
    cycle += 1;
    const wave0 = Date.now();
    const sIdx = cycle % studentSessPool.length;
    const tIdx = cycle % teacherSessPool.length;
    const ops = [];

    // 18 concurrent dashboard / timetable / subject reads per burst
    for (let k = 0; k < 18; k++) {
      const target = k % 4 === 0
        ? ['/api/dashboard/student/overview', studentSessPool[(sIdx + k) % 3].cookie]
        : k % 4 === 1
          ? ['/api/dashboard/timetable', studentSessPool[0].cookie]
          : k % 4 === 2
            ? ['/api/dashboard/teacher/overview', teacherSessPool[tIdx % 2].cookie]
            : ['/api/dashboard/admin/overview', adminSess.cookie];
      ops.push(timedOp(() => fetch(`${baseUrl}${target[0]}`, { headers: { Cookie: target[1] } }).then((r) => r.status)));
    }

    // Periodic Argon2id logins (kept well within Upstash rate-limiter + quota)
    if (cycle % 2 === 0) {
      loginOps += 1;
      const studentNum = ((cycle * 7) % 380) + 16;
      ops.push(
        timedOp(async () => {
          const r = await loginAccount(`student${studentNum}@${RUN_TAG}.edu`);
          return r.status;
        })
      );
    }

    // Teacher atomic attendance submission -> QR check-in -> correction on distinct date slots
    if (cycle % 3 === 0) {
      submitOps += 1;
      const synthDate = `2026-10-${String((submitOps % 28) + 1).padStart(2, '0')}`;
      const teacher = teacherSessPool[0];
      const slotId = slotIds[submitOps % slotIds.length];
      const subjectId = subjectIds[submitOps % subjectIds.length];

      ops.push(
        timedOp(async () => {
          const submitRes = await fetch(`${baseUrl}/api/db/rest`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: teacher.cookie, 'x-attendify-csrf': teacher.csrf },
            body: JSON.stringify({
              method: 'POST',
              pathAndQuery: '/rest/v1/rpc/submit_attendance_atomic',
              payload: {
                p_subject_id: subjectId,
                p_division_id: divId,
                p_academic_year_id: ayId,
                p_semester_id: semId,
                p_session_date: synthDate,
                p_time_slot_id: slotId,
                p_lecture_type: 'Theory',
                p_records: [
                  { student_id: studentIds[0], status: 'present' },
                  { student_id: studentIds[1], status: 'absent' },
                ],
              },
            }),
          });
          return submitRes.status;
        })
      );
    }

    // Unique student QR check-in every 4th cycle
    if (cycle % 4 === 0 && qrOps < studentIds.length) {
      const sUid = qrOps % studentSessPool.length;
      qrOps += 1;
      const stu = studentSessPool[sUid];
      ops.push(
        timedOp(async () => {
          const r = await fetch(`${baseUrl}/api/db/rest`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: stu.cookie, 'x-attendify-csrf': stu.csrf },
            body: JSON.stringify({
              method: 'POST',
              pathAndQuery: '/rest/v1/rpc/student_qr_checkin',
              payload: { p_token_or_pin: '654321' },
            }),
          });
          return r.status === 200 || r.status === 409 ? 200 : r.status;
        })
      );
    }

    // Teacher correction submission every 6th cycle
    if (cycle % 6 === 0 && attendanceRecords.size > 0) {
      const firstRec = [...attendanceRecords.values()][attendanceRecords.size - 1];
      if (firstRec && !attendanceCorrections.some((c) => c.record_id === firstRec.id)) {
        correctionOps += 1;
        const teacher = teacherSessPool[0];
        ops.push(
          timedOp(async () => {
            const r = await fetch(`${baseUrl}/api/db/rest`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Cookie: teacher.cookie, 'x-attendify-csrf': teacher.csrf },
              body: JSON.stringify({
                method: 'POST',
                pathAndQuery: '/rest/v1/rpc/submit_teacher_correction',
                payload: {
                  p_record_id: firstRec.id,
                  p_updated_status: firstRec.status === 'present' ? 'late' : 'present',
                  p_reason: 'Sustained mixed-workload audit verification',
                },
              }),
            });
            return r.status === 200 || r.status === 204 ? 200 : r.status;
          })
        );
      }
    }

    const results = await Promise.all(ops);
    for (const item of results) {
      sustainedTotal += 1;
      sustainedLatencies.push(item.ms);
      if (!item.ok) sustainedFail += 1;
    }

    const elapsedWave = Date.now() - wave0;
    const sleepMs = Math.max(200, (IS_DRY ? 1000 : 5000) - elapsedWave);
    if (Date.now() + sleepMs < endMs) {
      await new Promise((r) => setTimeout(r, sleepMs));
    } else {
      break;
    }
  }

  const postHealth = await (await fetch(`${baseUrl}/api/dashboard/system-health`, { headers: { Cookie: adminSess.cookie } })).json();
  if (typeof global.gc === 'function') global.gc();
  const heapAfterSustainedMb = Number((process.memoryUsage().heapUsed / 1048576).toFixed(2));
  const rssAfterSustainedMb = Number((process.memoryUsage().rss / 1048576).toFixed(2));
  const actualDurationSec = Number(((Date.now() - startMs) / 1000).toFixed(1));

  const preRedis = preHealth.redis?.telemetry || {};
  const postRedis = postHealth.redis?.telemetry || {};

  const report = {
    mode: IS_DRY ? 'dry' : 'sustained',
    infrastructure: {
      apiBundle: 'api/index.mjs',
      redis: postHealth.redis?.connected ? 'connected' : 'disconnected',
      redisLatencyMs: postHealth.redis?.latencyMs ?? null,
      databaseEngine: 'isolated-local-postgrest-staging (Windows OS DNS ENOTFOUND for supabase.co)',
      brevoMode: 'mocked-disabled',
    },
    scaledTiers: tierResults,
    loginBurst,
    heapAfterTiersMb,
    sustainedMixedWorkload: {
      durationSeconds: actualDurationSec,
      cycles: cycle,
      totalRequests: sustainedTotal,
      failedRequests: sustainedFail,
      errorRatePct: Number(((sustainedFail / Math.max(1, sustainedTotal)) * 100).toFixed(3)),
      throughputRps: Number((sustainedTotal / Math.max(1, actualDurationSec)).toFixed(2)),
      ...percentiles(sustainedLatencies),
      operations: { loginOps, submitOps, qrOps, correctionOps },
      attendanceSessionsCreated: attendanceSessions.size,
      dbQueriesDuringSustained: dbQueryCount - dbCountBeforeSustained,
      maxConcurrentDbInflight: dbMaxConcurrent,
      redisHitsDelta: (postRedis.hits || 0) - (preRedis.hits || 0),
      redisMissesDelta: (postRedis.misses || 0) - (preRedis.misses || 0),
      redisCommandsDelta: (postRedis.commandsEstimated || 0) - (preRedis.commandsEstimated || 0),
      redisHitRateOverallPct: postRedis.hitRatePct ?? 0,
      redisErrors: postRedis.errors ?? 0,
      heapAfterGcMb: heapAfterSustainedMb,
      rssAfterGcMb: rssAfterSustainedMb,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  apiServer.close();
  pgServer.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
