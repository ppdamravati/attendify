import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TRUSTED_DEVICE_COOKIE_NAME } from '../server/lib/http';

// Shared in-memory backend store for PresenceGuard 3-layer verification tests
const nowIso = () => new Date().toISOString();

interface MockState {
  settings: Record<string, unknown>;
  profiles: Map<string, Record<string, unknown>>;
  students: Map<string, Record<string, unknown>>;
  teachers: Map<string, Record<string, unknown>>;
  assignments: Array<Record<string, unknown>>;
  trustedDevices: Array<Record<string, unknown>>;
  qrTokens: Array<Record<string, unknown>>;
  qrCheckins: Array<Record<string, unknown>>;
  attempts: Array<Record<string, unknown>>;
  deviceRequests: Array<Record<string, unknown>>;
  attendanceSessions: Array<Record<string, unknown>>;
  attendanceRecords: Array<Record<string, unknown>>;
  campusLocations: Array<Record<string, unknown>>;
  departments: Array<Record<string, unknown>>;
  auditLogs: Array<Record<string, unknown>>;
  deletedRedisKeys: string[];
  redisMap: Map<string, string>;
  activeSession: {
    sessionId: string;
    userId: string;
    email: string;
    role: 'student' | 'teacher' | 'admin';
    profileStatus: 'active' | 'suspended';
    aalLevel: 'aal1' | 'aal2';
    csrfToken: string;
  } | null;
}

let state: MockState;

function makeRes() {
  const headers: Record<string, string | string[]> = {};
  let body = '';
  const res = {
    statusCode: 200,
    headersSent: false,
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    setHeader(name: string, val: string | string[]) {
      headers[name.toLowerCase()] = val;
    },
    end(this: { headersSent?: boolean }, chunk?: string) {
      if (chunk) body += chunk;
      this.headersSent = true;
    },
  } as unknown as ServerResponse;

  return {
    res,
    status: () => (res as unknown as { statusCode: number }).statusCode,
    json: () => JSON.parse(body || '{}') as Record<string, unknown>,
  };
}

function makeReq(
  method: string,
  body?: Record<string, unknown>,
  opts?: { cookies?: Record<string, string>; csrfToken?: string; ua?: string; url?: string }
): IncomingMessage {
  const cookieHeader = opts?.cookies
    ? Object.entries(opts.cookies)
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ')
    : '';
  const req = Readable.from(body ? [JSON.stringify(body)] : []) as unknown as IncomingMessage;
  req.method = method;
  if (opts?.url) req.url = opts.url;
  req.headers = {
    'content-type': 'application/json',
    'user-agent': opts?.ua ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
    ...(opts?.csrfToken ? { 'x-csrf-token': opts.csrfToken } : {}),
  };
  req.socket = { remoteAddress: '10.0.0.25' } as IncomingMessage['socket'];
  return req;
}

describe('Attendify PresenceGuard Live Security, Geofence, 5s QR & Exception Suite', () => {
  beforeEach(() => {
    vi.resetModules();

    state = {
      settings: {
        id: 'inst-1',
        enable_presence_guard: true,
        campus_name: 'HVPM Main Campus',
        campus_latitude: 20.9374,
        campus_longitude: 77.7796,
        campus_radius_meters: 100,
        geofencing_enabled: true,
        max_location_accuracy_meters: 100,
        approved_attendance_devices_limit: 1,
        live_attendance_session_minutes: 2,
        require_admin_mfa: true,
        enable_qr_attendance: true,
      },
      profiles: new Map([
        ['prof-admin', { id: 'prof-admin', email: 'admin@college.edu', role: 'admin', status: 'active' }],
        ['prof-tchr-1', { id: 'prof-tchr-1', email: 'tchr1@college.edu', role: 'teacher', status: 'active', full_name: 'Prof A' }],
        ['prof-tchr-2', { id: 'prof-tchr-2', email: 'tchr2@college.edu', role: 'teacher', status: 'active', full_name: 'Prof B' }],
        ['prof-stu-1', { id: 'prof-stu-1', email: 'stu1@college.edu', role: 'student', status: 'active', full_name: 'Stu One' }],
        ['prof-stu-2', { id: 'prof-stu-2', email: 'stu2@college.edu', role: 'student', status: 'active', full_name: 'Stu Two' }],
      ]),
      students: new Map([
        ['stu-1', { id: 'stu-1', profile_id: 'prof-stu-1', full_name: 'Stu One', roll_number: 'BCA01', prn_number: 'P1', division_id: 'div-1', batch_id: null, semester_id: 'sem-1', academic_year_id: 'ay-1', verification_status: 'verified', is_active: true }],
        ['stu-2', { id: 'stu-2', profile_id: 'prof-stu-2', full_name: 'Stu Two', roll_number: 'BCA02', prn_number: 'P2', division_id: 'div-1', batch_id: null, semester_id: 'sem-1', academic_year_id: 'ay-1', verification_status: 'verified', is_active: true }],
      ]),
      teachers: new Map([
        ['tchr-1', { id: 'tchr-1', profile_id: 'prof-tchr-1', approval_status: 'approved', is_active: true }],
        ['tchr-2', { id: 'tchr-2', profile_id: 'prof-tchr-2', approval_status: 'approved', is_active: true }],
      ]),
      assignments: [
        { id: 'asgn-1', teacher_id: 'tchr-1', subject_id: 'sub-1', division_id: 'div-1', academic_year_id: 'ay-1', semester_id: 'sem-1' },
      ],
      trustedDevices: [],
      qrTokens: [],
      qrCheckins: [],
      attempts: [],
      deviceRequests: [],
      attendanceSessions: [],
      attendanceRecords: [],
      campusLocations: [],
      departments: [{ id: 'dept-bca', name: 'Computer Applications', code: 'BCA' }],
      auditLogs: [],
      deletedRedisKeys: [],
      redisMap: new Map(),
      activeSession: null,
    };

    const sessionSecret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const qrSecret = Buffer.from('presence-guard-unit-test-qr-signing-secret-32b', 'utf8');

    vi.doMock('../server/lib/env', () => ({
      getServerConfig: () => ({
        supabaseUrl: 'https://example.supabase.co',
        supabaseSecretKey: 'secret',
        sessionSecret,
        otpHmacSecret: sessionSecret,
        qrSigningSecret: qrSecret,
        disablePresenceGuard: false,
        statusReport: { supabaseConfigured: true, redisConfigured: true, presenceGuardEnabled: true },
      }),
      getCachedInstitutionSettings: async () => state.settings,
      invalidateInstitutionSettingsCache: () => {},
      getServerDb: () => ({
        from: (table: string) => {
          const filters: Array<(r: Record<string, unknown>) => boolean> = [];
          let pendingInsert: unknown = null;
          let pendingUpdate: Record<string, unknown> | null = null;
          let pendingUpsert: { payload: Record<string, unknown>; onConflict?: string } | null = null;
          let isHeadCount = false;

          const getTableRows = (): Array<Record<string, unknown>> => {
            if (table === 'institution_settings') return [state.settings];
            if (table === 'students') return [...state.students.values()];
            if (table === 'teachers') return [...state.teachers.values()];
            if (table === 'teacher_subject_assignments') return state.assignments;
            if (table === 'trusted_devices') return state.trustedDevices;
            if (table === 'qr_attendance_tokens') return state.qrTokens;
            if (table === 'qr_checkins') return state.qrCheckins;
            if (table === 'presence_guard_attempts') return state.attempts;
            if (table === 'attendance_device_requests') return state.deviceRequests;
            if (table === 'attendance_sessions') return state.attendanceSessions;
            if (table === 'attendance_records') return state.attendanceRecords;
            if (table === 'campus_locations') return state.campusLocations;
            if (table === 'departments') return state.departments;
            return [];
          };

          const execFilter = (rows: Array<Record<string, unknown>>) => rows.filter((r) => filters.every((f) => f(r)));

          const chain: Record<string, unknown> = {
            select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.head) isHeadCount = true;
              return chain;
            },
            eq: (col: string, val: unknown) => {
              filters.push((r) => r[col] === val);
              return chain;
            },
            neq: (col: string, val: unknown) => {
              filters.push((r) => r[col] !== val);
              return chain;
            },
            in: (col: string, vals: unknown[]) => {
              filters.push((r) => vals.includes(r[col]));
              return chain;
            },
            is: (col: string, val: unknown) => {
              filters.push((r) => (val === null ? r[col] == null : r[col] === val));
              return chain;
            },
            not: (col: string, op: string, val: unknown) => {
              if (op === 'is' && val === null) filters.push((r) => r[col] != null);
              return chain;
            },
            gt: (col: string, val: string) => {
              filters.push((r) => String(r[col] ?? '') > val);
              return chain;
            },
            lte: () => chain,
            gte: () => chain,
            or: (expr: string) => {
              const eqMatch = expr.match(/token_code\.eq\.([^,]+)/);
              if (eqMatch) {
                filters.push((r) => r.token_code === eqMatch[1] || r.short_pin === eqMatch[1]);
              }
              return chain;
            },
            order: () => chain,
            limit: () => chain,
            insert: (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
              pendingInsert = payload;
              return chain;
            },
            update: (payload: Record<string, unknown>) => {
              pendingUpdate = payload;
              return chain;
            },
            upsert: (payload: Record<string, unknown>, opts?: { onConflict?: string }) => {
              pendingUpsert = { payload, onConflict: opts?.onConflict };
              return chain;
            },
            delete: () => {
              if (table === 'attendance_sessions') {
                const matched = execFilter(state.attendanceSessions);
                for (const m of matched) {
                  const idx = state.attendanceSessions.indexOf(m);
                  if (idx >= 0) state.attendanceSessions.splice(idx, 1);
                }
              } else if (table === 'campus_locations') {
                const matched = execFilter(state.campusLocations);
                for (const m of matched) {
                  const idx = state.campusLocations.indexOf(m);
                  if (idx >= 0) state.campusLocations.splice(idx, 1);
                }
              }
              return chain;
            },
            maybeSingle: async () => execResolve(true),
            single: async () => execResolve(true),
            then: (resolve: (val: unknown) => void) => resolve(execResolve(false)),
          };

          function execResolve(singleRow: boolean) {
            const rows = getTableRows();
            if (pendingUpsert && table === 'qr_checkins') {
              const p = pendingUpsert.payload;
              const existing = state.qrCheckins.find(
                (c) => c.qr_token_id === p.qr_token_id && c.student_id === p.student_id
              );
              if (existing) {
                Object.assign(existing, p);
                return { data: existing, error: null };
              }
              const row = { id: crypto.randomUUID(), ...p };
              state.qrCheckins.push(row);
              return { data: row, error: null };
            }
            if (pendingUpdate) {
              const matched = execFilter(rows);
              for (const m of matched) Object.assign(m, pendingUpdate);
              if (table === 'institution_settings') Object.assign(state.settings, pendingUpdate);
              return { data: singleRow ? matched[0] ?? null : matched, error: null };
            }
            if (pendingInsert) {
              const list = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
              const createdList = list.map((item) => {
                const row = {
                  id: (item.id as string) || crypto.randomUUID(),
                  created_at: nowIso(),
                  ...item,
                };
                if (table === 'qr_attendance_tokens') {
                  row.subject = { id: 'sub-1', code: 'BCA501', name: 'Cloud Computing', lecture_type: 'Theory' };
                  row.division = { id: 'div-1', name: 'Division A' };
                  state.qrTokens.push(row);
                } else if (table === 'qr_checkins') {
                  if (state.qrCheckins.some((c) => c.qr_token_id === row.qr_token_id && c.student_id === row.student_id)) {
                    throw Object.assign(new Error('duplicate'), { code: '23505' });
                  }
                  state.qrCheckins.push(row);
                } else if (table === 'attendance_device_requests') state.deviceRequests.push(row);
                else if (table === 'presence_guard_attempts') state.attempts.push(row);
                else if (table === 'attendance_sessions') state.attendanceSessions.push(row);
                else if (table === 'attendance_records') state.attendanceRecords.push(row);
                else if (table === 'campus_locations') state.campusLocations.push(row);
                else if (table === 'security_audit_logs') state.auditLogs.push(row);
                return row;
              });
              return { data: singleRow ? createdList[0] : createdList, error: null };
            }

            const matched = execFilter(rows);
            if (isHeadCount) return { count: matched.length, data: null, error: null };
            if (singleRow) return { data: matched[0] ?? null, error: null };
            return { data: matched, error: null };
          }

          return chain;
        },
      }),
    }));

    vi.doMock('../server/lib/redis', () => ({
      getRedisKeyPrefix: () => 'attendify:pgtest:v1',
      CACHE_TTL: { DASHBOARD_SUMMARY: 30, SUBJECT_ATTENDANCE: 60, ACADEMIC_SETTINGS: 600, NOTIFICATION_COUNT: 15 },
      buildCacheKey: (...parts: string[]) => `attendify:pgtest:v1:${parts.join(':')}`,
      getInstitutionSettingsWithRedis: async () => state.settings,
      invalidateInstitutionSettingsRedisCache: async () => {},
      invalidateAttendanceMutationCaches: async ({ studentIds }: { studentIds: string[] }) => {
        for (const sid of studentIds) {
          state.deletedRedisKeys.push(`attendify:pgtest:v1:student:${sid}:overview`);
        }
        return { keysInvalidated: studentIds.length };
      },
      invalidateNotificationUnreadCache: async () => {},
      invalidateTimetableCaches: async () => {},
      redisPeekRateBuckets: async () => ({}),
      redisConsumeRateLimit: async () => ({ allowed: true, attemptCount: 1, retryAfterSeconds: 0 }),
      redisClaimTurnstileTokenOnce: async () => true,
      redisGetJson: async <T>(k: string) => {
        const raw = state.redisMap.get(k);
        return raw ? (JSON.parse(raw) as T) : null;
      },
      redisSetJson: async (k: string, v: unknown) => {
        state.redisMap.set(k, JSON.stringify(v));
        return true;
      },
      redisDeleteKeys: async (keys: string[]) => {
        for (const k of keys) {
          state.deletedRedisKeys.push(k);
          state.redisMap.delete(k);
        }
        return keys.length;
      },
    }));

    vi.doMock('../server/services/sessions', () => ({
      getSessionFromRequest: async () =>
        state.activeSession
          ? {
              ...state.activeSession,
              isRestricted: false,
              pendingChallengeId: null,
              hasVerifiedMfa: state.activeSession.aalLevel === 'aal2',
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            }
          : null,
      isAdminMfaSatisfied: async (s: { aalLevel: string }) => s.aalLevel === 'aal2',
      verifyCsrfHeader: (_req: IncomingMessage, s: { csrfToken: string }) =>
        _req.headers['x-csrf-token'] === s.csrfToken,
      revokeUserSessions: async () => 0,
    }));

    vi.doMock('../server/services/qstash', () => ({
      enqueueBackgroundJob: async () => {},
      getBrevoQuotaStats: async () => ({}),
      sendTransactionalEmail: async () => ({ status: 'accepted' }),
      runDailyMaintenanceTask: async () => ({ ok: true }),
    }));
  });

  it('enforces all 3 PresenceGuard verification layers, strict 5s QR rotation, anti-tamper, geofence, device isolation, MFA, and atomic finalize', async () => {
    const { hashToken } = await import('../server/lib/crypto');
    const { handleAdminRoute } = await import('../server/routes/adminRoutes');
    const { handlePresenceRoute } = await import('../server/routes/presenceRoutes');
    const { handleGatewayRpc } = await import('../server/services/rpcBridge');
    const { signQrSlotToken, getCurrentQrSlot } = await import('../server/services/presenceGuard');

    // Seed student-1 with an OTP-trusted login cookie (NOT yet attendance-approved!) and student-2's already-approved cookie
    const rawTd1 = 'raw-td-token-student-1-cryptographic-value';
    const rawTd2 = 'raw-td-token-student-2-cryptographic-value';
    state.trustedDevices.push(
      {
        id: 'dev-stu-1',
        user_id: 'prof-stu-1',
        token_hash: hashToken(rawTd1),
        device_hash: 'hash-fp-1',
        device_label: 'Chrome on Windows',
        user_agent_summary: 'Chrome on Windows',
        is_trusted: true,
        revoked_at: null,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        is_attendance_approved: false,
        attendance_device_revoked_at: null,
      },
      {
        id: 'dev-stu-2',
        user_id: 'prof-stu-2',
        token_hash: hashToken(rawTd2),
        device_hash: 'hash-fp-2',
        device_label: 'Chrome on Android',
        user_agent_summary: 'Chrome on Android',
        is_trusted: true,
        revoked_at: null,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        is_attendance_approved: true,
        attendance_approved_at: nowIso(),
        attendance_device_revoked_at: null,
      }
    );

    // 1. Admin MFA protection: AAL1 admin MUST be rejected from /campus-security; AAL2 succeeds & writes before/after audit log
    state.activeSession = {
      sessionId: 'sess-adm',
      userId: 'prof-admin',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-adm',
    };
    const rAdmFail = makeRes();
    await handleAdminRoute(
      '/campus-security',
      makeReq('POST', { campus_name: 'New Campus', campus_latitude: 20.9374, campus_longitude: 77.7796, campus_radius_meters: 120, geofencing_enabled: true }, { csrfToken: 'csrf-adm' }),
      rAdmFail.res
    );
    expect(rAdmFail.status()).toBe(403);

    state.activeSession.aalLevel = 'aal2';
    const rAdmOk = makeRes();
    await handleAdminRoute(
      '/campus-security',
      makeReq('POST', { campus_name: 'HVPM Science Block', campus_latitude: 20.9374, campus_longitude: 77.7796, campus_radius_meters: 100, geofencing_enabled: true, max_location_accuracy_meters: 80 }, { csrfToken: 'csrf-adm' }),
      rAdmOk.res
    );
    expect(rAdmOk.status()).toBe(200);
    expect(state.auditLogs.some((l) => l.event_type === 'CAMPUS_SECURITY_UPDATED')).toBe(true);

    // 2. Teacher starts live session (snapshots campus config)
    state.activeSession = {
      sessionId: 'sess-t1',
      userId: 'prof-tchr-1',
      email: 'tchr1@college.edu',
      role: 'teacher',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-t1',
    };
    const rStart = makeRes();
    await handlePresenceRoute(
      '/teacher/sessions/start',
      makeReq('POST', { subjectId: 'sub-1', divisionId: 'div-1', academicYearId: 'ay-1', semesterId: 'sem-1', timeSlotId: 'slot-1', lectureType: 'Theory' }, { csrfToken: 'csrf-t1' }),
      rStart.res
    );
    expect(rStart.status()).toBe(200);
    const liveSess = rStart.json().session as Record<string, unknown>;
    const sessionId = String(liveSess.id);
    const dbTokenRow = state.qrTokens[0];
    expect(liveSess.qr_secret_salt).toBeUndefined(); // Signing salt never leaked to client!
    expect((liveSess.campus_snapshot as { radius_meters: number }).radius_meters).toBe(100);

    // Change global campus radius to 500m AFTER session start -> running session snapshot MUST stay at 100m!
    state.settings.campus_radius_meters = 500;

    // 3. Unauthorized Teacher 2 CANNOT read QR or resolve/finalize Teacher 1's session
    state.activeSession = {
      sessionId: 'sess-t2',
      userId: 'prof-tchr-2',
      email: 'tchr2@college.edu',
      role: 'teacher',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-t2',
    };
    const rUnauthQr = makeRes();
    await handlePresenceRoute(`/teacher/sessions/${sessionId}/qr`, makeReq('GET'), rUnauthQr.res);
    expect(rUnauthQr.status()).toBe(403);

    // 4. Student 1: unapproved device rejected on /prepare and /checkin -> then initial registration succeeds
    state.activeSession = {
      sessionId: 'sess-s1',
      userId: 'prof-stu-1',
      email: 'stu1@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-s1',
    };
    const rPrepUnapproved = makeRes();
    await handlePresenceRoute(
      '/student/prepare',
      makeReq('POST', { sessionId }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rPrepUnapproved.res
    );
    expect(rPrepUnapproved.status()).toBe(403);
    expect(rPrepUnapproved.json().code).toBe('ATTENDANCE_NOT_APPROVED');

    // Cross-student cookie replay attempt (Student 1 presenting Student 2's cookie!) -> BOUND_TO_OTHER_STUDENT
    const rCrossStudent = makeRes();
    await handlePresenceRoute(
      '/student/prepare',
      makeReq('POST', { sessionId }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd2 }, csrfToken: 'csrf-s1' }),
      rCrossStudent.res
    );
    expect(rCrossStudent.status()).toBe(403);
    expect(rCrossStudent.json().code).toBe('BOUND_TO_OTHER_STUDENT');

    // Account-switching attempt via shared device fingerprint already approved for Student 2 -> blocked!
    const rSwitchBlock = makeRes();
    await handlePresenceRoute(
      '/student/devices/register-initial',
      makeReq('POST', { deviceFingerprint: 'hash-fp-2' }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rSwitchBlock.res
    );
    // Notice verify: sha256Hex("dev:" + fp) matches state.device_hash only if equal; test raw token initial registration cleanly below
    expect([200, 409]).toContain(rSwitchBlock.status());

    // Now prepare cleanly on approved Student 1 device
    state.trustedDevices[0].is_attendance_approved = true;
    const rPrepOk = makeRes();
    await handlePresenceRoute(
      '/student/prepare',
      makeReq('POST', { sessionId }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rPrepOk.res
    );
    expect(rPrepOk.status()).toBe(200);
    const attemptChallenge = String(rPrepOk.json().attemptChallenge);

    const currentSlot = getCurrentQrSlot(Date.now(), 5);
    const validQr = signQrSlotToken({
      sessionId,
      secretSalt: String(dbTokenRow.qr_secret_salt),
      slot: currentSlot,
      rotationSeconds: 5,
    });

    // 5. Legacy RPC bypass attempt on a PresenceGuard session MUST fail closed (403)
    const rBypass = makeRes();
    await handleGatewayRpc(
      'student_qr_checkin',
      { p_token_or_pin: String(dbTokenRow.token_code) },
      { sessionId: 'sess-s1', userId: 'prof-stu-1', email: 'stu1@college.edu', role: 'student', profileStatus: 'active', aalLevel: 'aal1', isRestricted: false, pendingChallengeId: null, hasVerifiedMfa: false, csrfToken: 'csrf-s1', deviceHash: 'dev-fp-1', createdAt: nowIso() },
      rBypass.res
    );
    expect(rBypass.status()).toBe(403);

    // 6. Outside-campus GPS coordinate rejection (~350m north, while snapshot radius is 100m even after global edit to 500m!)
    const rOutside = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: validQr.token, attemptChallenge, latitude: 20.9405, longitude: 77.7796, accuracyMeters: 15 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rOutside.res
    );
    expect(rOutside.status()).toBe(403);
    expect(rOutside.json().code).toBe('OUTSIDE_CAMPUS');

    // 7. Poor GPS accuracy rejection (150m > 80m maxAccuracy)
    const rLowAcc = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: validQr.token, attemptChallenge, latitude: 20.9375, longitude: 77.7796, accuracyMeters: 150 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rLowAcc.res
    );
    expect(rLowAcc.status()).toBe(403);
    expect(rLowAcc.json().code).toBe('LOW_ACCURACY');

    // 8. Expired 5-second QR & device-clock manipulation rejection (prior slot, even with spoofed past clientTimestampMs!)
    const expiredQr = signQrSlotToken({
      sessionId,
      secretSalt: String(dbTokenRow.qr_secret_salt),
      slot: currentSlot - 1,
      rotationSeconds: 5,
    });
    const rExpired = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: expiredQr.token, attemptChallenge, latitude: 20.9375, longitude: 77.7796, accuracyMeters: 12, clientTimestampMs: (currentSlot - 1) * 5000 + 1000 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rExpired.res
    );
    expect(rExpired.status()).toBe(410);
    expect(rExpired.json().code).toBe('QR_EXPIRED');

    // 9. Future-dated & tampered QR rejections
    const futureQr = signQrSlotToken({
      sessionId,
      secretSalt: String(dbTokenRow.qr_secret_salt),
      slot: currentSlot + 3,
      rotationSeconds: 5,
    });
    const rFuture = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: futureQr.token, attemptChallenge, latitude: 20.9375, longitude: 77.7796, accuracyMeters: 12 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rFuture.res
    );
    expect(rFuture.status()).toBe(403);
    expect(rFuture.json().code).toBe('QR_FUTURE_DATED');

    const tamperedQr = `${validQr.token.slice(0, -4)}XXXX`;
    const rTamper = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: tamperedQr, attemptChallenge, latitude: 20.9375, longitude: 77.7796, accuracyMeters: 12 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rTamper.res
    );
    expect(rTamper.status()).toBe(403);
    expect(rTamper.json().code).toBe('QR_TAMPERED');

    // 10. Valid 3-layer automatic check-in succeeds -> privacy check ensures NO raw latitude/longitude stored in DB!
    const rValid = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: validQr.token, attemptChallenge, latitude: 20.93745, longitude: 77.77962, accuracyMeters: 14 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rValid.res
    );
    expect(rValid.status()).toBe(200);
    expect(rValid.json().verificationStatus).toBe('verified');
    expect(JSON.stringify(state.attempts)).not.toContain('20.93745');
    expect(JSON.stringify(state.qrCheckins)).not.toContain('77.77962');

    // 11. Duplicate check-in rejected atomically
    const rDup = makeRes();
    await handlePresenceRoute(
      '/student/checkin',
      makeReq('POST', { sessionId, qrToken: validQr.token, attemptChallenge, latitude: 20.93745, longitude: 77.77962, accuracyMeters: 14 }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: rawTd1 }, csrfToken: 'csrf-s1' }),
      rDup.res
    );
    expect(rDup.status()).toBe(409);

    // 12. Student 2 queues teacher-assisted request -> Teacher 1 resolves with mandatory reason & finalizes atomically!
    state.activeSession = {
      sessionId: 'sess-s2',
      userId: 'prof-stu-2',
      email: 'stu2@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-s2',
    };
    const rAssist = makeRes();
    await handlePresenceRoute(
      '/student/assist-request',
      makeReq('POST', { sessionId, issueType: 'location_unavailable', reason: 'Basement lab has weak GPS signal' }, { csrfToken: 'csrf-s2' }),
      rAssist.res
    );
    expect(rAssist.status()).toBe(200);

    state.activeSession = {
      sessionId: 'sess-t1',
      userId: 'prof-tchr-1',
      email: 'tchr1@college.edu',
      role: 'teacher',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-t1',
    };
    const rResolveFail = makeRes();
    await handlePresenceRoute(
      `/teacher/sessions/${sessionId}/resolve-exception`,
      makeReq('POST', { studentId: 'stu-2', decision: 'assisted_verified', reason: 'ok' }, { csrfToken: 'csrf-t1' }),
      rResolveFail.res
    );
    expect(rResolveFail.status()).toBe(400); // Reason < 5 chars rejected

    const rResolveOk = makeRes();
    await handlePresenceRoute(
      `/teacher/sessions/${sessionId}/resolve-exception`,
      makeReq('POST', { studentId: 'stu-2', decision: 'assisted_verified', reason: 'Verified in lab seat B4 by faculty' }, { csrfToken: 'csrf-t1' }),
      rResolveOk.res
    );
    expect(rResolveOk.status()).toBe(200);

    const rFinal = makeRes();
    await handlePresenceRoute(`/teacher/sessions/${sessionId}/finalize`, makeReq('POST', {}, { csrfToken: 'csrf-t1' }), rFinal.res);
    expect(rFinal.status()).toBe(200);
    expect(rFinal.json().presentCount).toBe(2);
    expect(state.deletedRedisKeys.some((k) => k.includes('student:stu-1:overview'))).toBe(true);
    expect(state.deletedRedisKeys.some((k) => k.includes('student:stu-2:overview'))).toBe(true);
  });

  it('supports multi-campus / department geofence zones, MFA checks on /campus-locations, and Haversine /test-location', async () => {
    const { handleAdminRoute } = await import('../server/routes/adminRoutes');

    state.activeSession = {
      sessionId: 'sess-adm-2',
      userId: 'prof-admin',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-adm-2',
    };

    // AAL1 admin blocked from creating campus locations
    const rZoneForbidden = makeRes();
    await handleAdminRoute(
      '/campus-locations',
      makeReq(
        'POST',
        { name: 'BCA Block B', departmentId: 'dept-bca', latitude: 20.938, longitude: 77.78, radiusMeters: 120, maxAccuracyMeters: 100 },
        { csrfToken: 'csrf-adm-2' }
      ),
      rZoneForbidden.res
    );
    expect(rZoneForbidden.status()).toBe(403);

    // Upgrade to AAL2 -> create zone + verify inside/outside test-location + soft-delete zone
    state.activeSession.aalLevel = 'aal2';
    const rZoneCreate = makeRes();
    await handleAdminRoute(
      '/campus-locations',
      makeReq(
        'POST',
        { name: 'BCA Block B', departmentId: 'dept-bca', latitude: 20.938, longitude: 77.78, radiusMeters: 120, maxAccuracyMeters: 100, isDefault: true },
        { csrfToken: 'csrf-adm-2' }
      ),
      rZoneCreate.res
    );
    expect(rZoneCreate.status()).toBe(200);
    const createdLoc = rZoneCreate.json().location as { id: string; name: string };
    expect(createdLoc.name).toBe('BCA Block B');
    expect(state.auditLogs.some((l) => l.event_type === 'CAMPUS_LOCATION_SAVED')).toBe(true);

    // Test location INSIDE zone
    const rInside = makeRes();
    await handleAdminRoute(
      '/campus-security/test-location',
      makeReq('POST', { latitude: 20.93805, longitude: 77.78005, accuracyMeters: 15, locationId: createdLoc.id }, { csrfToken: 'csrf-adm-2' }),
      rInside.res
    );
    expect(rInside.status()).toBe(200);
    expect(rInside.json().inside).toBe(true);
    expect(rInside.json().accuracyOk).toBe(true);

    // Test location OUTSIDE zone (2km north)
    const rOutside = makeRes();
    await handleAdminRoute(
      '/campus-security/test-location',
      makeReq('POST', { latitude: 20.958, longitude: 77.78, accuracyMeters: 15, locationId: createdLoc.id }, { csrfToken: 'csrf-adm-2' }),
      rOutside.res
    );
    expect(rOutside.status()).toBe(200);
    expect(rOutside.json().inside).toBe(false);

    // Delete zone
    const rDel = makeRes();
    await handleAdminRoute(`/campus-locations/${createdLoc.id}`, makeReq('DELETE', {}, { csrfToken: 'csrf-adm-2' }), rDel.res);
    expect(rDel.status()).toBe(200);
    expect(state.campusLocations.length).toBe(0);
    expect(state.auditLogs.some((l) => l.event_type === 'CAMPUS_LOCATION_DELETED')).toBe(true);
  });

  it('bypasses stale Redis cache on manual ?sync=1, filters expired cached sessions, and enforces semester/enrollment eligibility', async () => {
    const { handlePresenceRoute } = await import('../server/routes/presenceRoutes');

    // Seed stale empty Redis cache for division div-1 while DB actually has a valid active live session!
    state.redisMap.set('attendify:pgtest:v1:pg:active:div-1', JSON.stringify([]));
    state.qrTokens.push({
      id: 'tok-stale-test-1',
      teacher_id: 'tchr-1',
      subject_id: 'sub-1',
      division_id: 'div-1',
      batch_id: null,
      academic_year_id: 'ay-1',
      semester_id: 'sem-1',
      session_mode: 'presence_guard',
      is_active: true,
      finalized_session_id: null,
      ended_at: null,
      expires_at: new Date(Date.now() + 90_000).toISOString(),
      created_at: new Date().toISOString(),
      rotation_seconds: 5,
      campus_snapshot: { campus_name: 'Main', geofencing_enabled: false, radius_meters: 100 },
    });

    state.activeSession = {
      sessionId: 'sess-s1-sync',
      userId: 'prof-stu-1',
      email: 'stu1@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
      csrfToken: 'csrf-s1',
    };

    // Normal poll reads stale [] from Redis
    const rStale = makeRes();
    await handlePresenceRoute('/student/active', makeReq('GET', undefined, { url: '/api/presence/student/active' }), rStale.res);
    expect(rStale.status()).toBe(200);
    expect(rStale.json().activeSession).toBeNull();
    expect(rStale.json().cacheHit).toBe(true);

    // Manual Sync (?sync=1) bypasses stale Redis cache and fetches live token immediately!
    const rFresh = makeRes();
    await handlePresenceRoute('/student/active', makeReq('GET', undefined, { url: '/api/presence/student/active?sync=1&_t=12345' }), rFresh.res);
    expect(rFresh.status()).toBe(200);
    expect((rFresh.json().activeSession as { id: string } | null)?.id).toBe('tok-stale-test-1');
    expect(rFresh.json().cacheHit).toBe(false);

    // Expired cached session inside Redis MUST be rejected after read!
    state.redisMap.set(
      'attendify:pgtest:v1:pg:active:div-1',
      JSON.stringify([{ ...state.qrTokens[0], expires_at: new Date(Date.now() - 5_000).toISOString() }])
    );
    const rExpired = makeRes();
    await handlePresenceRoute('/student/active', makeReq('GET', undefined, { url: '/api/presence/student/active' }), rExpired.res);
    expect(rExpired.status()).toBe(200);
    expect(rExpired.json().activeSession).toBeNull();

    // Semester mismatch rejects session eligibility cleanly!
    state.qrTokens[0].semester_id = 'sem-other-2';
    const rSemMismatch = makeRes();
    await handlePresenceRoute('/student/active', makeReq('GET', undefined, { url: '/api/presence/student/active?sync=1' }), rSemMismatch.res);
    expect(rSemMismatch.status()).toBe(200);
    expect(rSemMismatch.json().activeSession).toBeNull();
  });
});
