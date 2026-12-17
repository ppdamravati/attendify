import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPasswordArgon2id } from '../server/lib/crypto';
import { buildSessionCookie } from '../server/lib/http';
import { redisCacheGetOrSet } from '../server/lib/redis';
import { clearSensitiveBrowserState, TAB_SESSION_STORAGE_KEY } from '../src/utils/security';
import { handleAuthRoute } from '../server/routes/authRoutes';
import { handleGatewayRpc } from '../server/services/rpcBridge';
import type { ActiveSessionContext } from '../server/services/sessions';

const sendTransactionalEmailMock = vi.fn().mockResolvedValue({ status: 'accepted' });

vi.mock('../server/services/brevo', () => ({
  sendTransactionalEmail: (...args: unknown[]) => sendTransactionalEmailMock(...args),
  getBrevoQuotaStats: vi.fn(),
}));

const mockDb = {
  from: vi.fn(),
  rpc: vi.fn(),
};

vi.mock('../server/lib/env', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/env')>('../server/lib/env');
  return {
    ...actual,
    getServerConfig: () => ({
      ...actual.getServerConfig(),
      brevoApiKey: 'test-brevo-key',
      brevoSenderEmail: 'no-reply@attendify.app',
      brevoSenderName: 'Attendify',
      turnstileSecretKey: '',
      qstashToken: '',
      qstashCurrentSigningKey: '',
      sentryDsn: '',
      upstashRedisUrl: '',
      upstashRedisToken: '',
      statusReport: {
        hasSupabaseUrl: true,
        hasSupabaseSecretKey: true,
        supabaseConfigured: true,
        redisConfigured: false,
        brevoConfigured: true,
        brevoSenderConfigured: true,
        turnstileConfigured: false,
        explicitOtpSecret: true,
        explicitSessionSecret: true,
        explicitMfaKey: true,
      },
    }),
    getServerDb: () => mockDb,
    getCachedInstitutionSettings: vi.fn().mockResolvedValue({
      require_login_email_verification_policy: 'every_login',
      auth_session_idle_minutes: 120,
      auth_session_max_hours: 24,
    }),
  };
});

function createMockRes() {
  const headers: Record<string, string> = {};
  let body = '';
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader: (k: string, v: string) => {
      headers[k.toLowerCase()] = v;
    },
    end: (chunk?: string) => {
      body = chunk ?? '';
      res.headersSent = true;
    },
  };
  return {
    res: res as unknown as ServerResponse,
    getResult: () => ({ status: res.statusCode, headers, json: body ? JSON.parse(body) : null }),
  };
}

function makeQueryBuilder(resolved: unknown) {
  const builder: Record<string, unknown> = {
    select: () => builder,
    insert: () => builder,
    update: () => builder,
    delete: () => builder,
    eq: () => builder,
    neq: () => builder,
    in: () => builder,
    or: () => builder,
    gt: () => builder,
    is: () => builder,
    order: () => builder,
    lte: () => builder,
    gte: () => builder,
    limit: () => builder,
    maybeSingle: () => Promise.resolve(resolved),
    single: () => Promise.resolve(resolved),
    then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      Promise.resolve(resolved).then(onFulfilled, onRejected),
  };
  return builder;
}

const studentSession: ActiveSessionContext = {
  sessionId: 'sess-s1',
  userId: 'prof-s1',
  email: 'student1@college.edu',
  role: 'student',
  profileStatus: 'active',
  aalLevel: 'aal1',
  hasVerifiedMfa: false,
  isRestricted: false,
  pendingChallengeId: null,
  csrfToken: 'csrf-s1',
  deviceHash: 'dev-s1',
  createdAt: new Date().toISOString(),
  studentId: 'stud-1',
};

const teacherSession: ActiveSessionContext = {
  sessionId: 'sess-t1',
  userId: 'prof-t1',
  email: 'teacher1@college.edu',
  role: 'teacher',
  profileStatus: 'active',
  aalLevel: 'aal1',
  hasVerifiedMfa: false,
  isRestricted: false,
  pendingChallengeId: null,
  csrfToken: 'csrf-t1',
  deviceHash: 'dev-t1',
  createdAt: new Date().toISOString(),
  teacherId: 'teach-1',
};

describe('RPC Bridge & Concurrency Coalescing Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('blocks student role from calling submit_attendance_atomic', async () => {
    const { res, getResult } = createMockRes();
    const handled = await handleGatewayRpc(
      'submit_attendance_atomic',
      {
        p_subject_id: 'sub-1',
        p_division_id: 'div-1',
        p_academic_year_id: 'ay-1',
        p_semester_id: 'sem-1',
        p_session_date: '2026-12-15',
        p_time_slot_id: 'slot-1',
        p_lecture_type: 'Theory',
        p_records: [{ student_id: 'stud-1', status: 'present' }],
      },
      studentSession,
      res
    );
    expect(handled).toBe(true);
    expect(getResult().status).toBe(403);
    expect(getResult().json?.message).toMatch(/approved active teachers/i);
  });

  it('rejects attendance edit reasons shorter than 5 characters', async () => {
    const { res, getResult } = createMockRes();
    const handled = await handleGatewayRpc(
      'update_session_attendance_within_window',
      { p_record_id: 'rec-1', p_new_status: 'present', p_reason: 'ok' },
      teacherSession,
      res
    );
    expect(handled).toBe(true);
    expect(getResult().status).toBe(400);
    expect(getResult().json?.message).toMatch(/at least 5 characters/i);
  });

  it('rolls back newly created session cleanly if attendance_records insert fails', async () => {
    const deleteSessionEq = vi.fn().mockResolvedValue({ data: null, error: null });
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'teachers') {
        return makeQueryBuilder({ data: { id: 'teach-1', approval_status: 'approved', is_active: true }, error: null });
      }
      if (table === 'teacher_subject_assignments') {
        return makeQueryBuilder({ data: { id: 'assign-1' }, error: null });
      }
      if (table === 'leave_applications') {
        return makeQueryBuilder({ data: [], error: null });
      }
      if (table === 'attendance_sessions') {
        return {
          insert: () => makeQueryBuilder({ data: { id: 'sess-atomic-1' }, error: null }),
          delete: () => ({ eq: deleteSessionEq }),
        };
      }
      if (table === 'attendance_records') {
        return {
          insert: () => Promise.resolve({ data: null, error: { message: 'constraint error', code: '23505' } }),
        };
      }
      return makeQueryBuilder({ data: null, error: null });
    });

    const { res, getResult } = createMockRes();
    const handled = await handleGatewayRpc(
      'submit_attendance_atomic',
      {
        p_subject_id: 'sub-1',
        p_division_id: 'div-1',
        p_academic_year_id: 'ay-1',
        p_semester_id: 'sem-1',
        p_session_date: '2026-12-15',
        p_time_slot_id: 'slot-1',
        p_lecture_type: 'Theory',
        p_records: [{ student_id: 'stud-1', status: 'present' }],
      },
      teacherSession,
      res
    );

    expect(handled).toBe(true);
    expect(getResult().status).toBe(409);
    expect(deleteSessionEq).toHaveBeenCalledWith('id', 'sess-atomic-1');
  });

  it('coalesces simultaneous cold misses for the same key into a single fetcher execution', async () => {
    let fetcherCalls = 0;
    const key = `test:singleflight:${Date.now()}`;
    const slowFetcher = async () => {
      fetcherCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true, seq: fetcherCalls };
    };

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        redisCacheGetOrSet({
          key,
          ttlSeconds: 30,
          fetcher: slowFetcher,
        })
      )
    );

    expect(fetcherCalls).toBe(1);
    for (const r of results) {
      expect(r.data).toEqual({ ok: true, seq: 1 });
    }
  });

  it('logs active teachers straight in without email OTP verification even when every_login policy is active', async () => {
    const pw = 'TeacherDirectLogin#2026!';
    const pwHash = await hashPasswordArgon2id(pw);
    const trustedDevicesQueries = vi.fn();

    mockDb.from.mockImplementation((table: string) => {
      if (table === 'auth_rate_limits') {
        return makeQueryBuilder({ data: [], error: null });
      }
      if (table === 'profiles') {
        return makeQueryBuilder({
          data: {
            id: 'prof-t1',
            email: 'teacher@college.edu',
            full_name: 'Prof. Direct Teacher',
            role: 'teacher',
            status: 'active',
            login_email_verification_enabled: true,
            auth_credentials: { password_hash: pwHash, hash_algorithm: 'argon2id' },
            mfa_totp_factors: [],
          },
          error: null,
        });
      }
      if (table === 'teachers') {
        return makeQueryBuilder({ data: { id: 'teach-1', approval_status: 'approved', is_active: true }, error: null });
      }
      if (table === 'trusted_devices') {
        return {
          select: () => {
            trustedDevicesQueries();
            return makeQueryBuilder({ data: null, error: null });
          },
          upsert: () => Promise.resolve({ data: null, error: null }),
        };
      }
      if (table === 'auth_sessions') {
        return {
          insert: () => makeQueryBuilder({ data: { id: 'sess-t-direct' }, error: null }),
        };
      }
      return makeQueryBuilder({ data: null, error: null });
    });

    const req = Readable.from([JSON.stringify({ email: 'teacher@college.edu', password: pw })]) as unknown as IncomingMessage;
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json', 'user-agent': 'Vitest-Browser/1.0' };
    req.socket = { remoteAddress: '127.0.0.1' } as IncomingMessage['socket'];

    const { res, getResult } = createMockRes();
    const handled = await handleAuthRoute('/login', req, res);

    expect(handled).toBe(true);
    const out = getResult();
    expect(out.status).toBe(200);
    expect(out.json?.role).toBe('teacher');
    expect(out.json?.emailChallengeRequired).toBeUndefined();
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled();
    expect(trustedDevicesQueries).not.toHaveBeenCalled();
  });

  it('issues session-only cookie without Max-Age on browser close policy and clears caches cleanly', () => {
    const fakeReq = { headers: { 'x-forwarded-proto': 'https' } } as unknown as IncomingMessage;
    const sessionOnlyCookie = buildSessionCookie('raw-tok-1', null, fakeReq);
    expect(sessionOnlyCookie).toContain('HttpOnly');
    expect(sessionOnlyCookie).not.toContain('Max-Age=');

    const persistentCookie = buildSessionCookie('raw-tok-2', 3600, fakeReq);
    expect(persistentCookie).toContain('Max-Age=3600');

    sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, '1');
    sessionStorage.setItem('other-temp-key', 'secret');
    clearSensitiveBrowserState({ preserveTabFlag: true });
    expect(sessionStorage.getItem(TAB_SESSION_STORAGE_KEY)).toBe('1');
    expect(sessionStorage.getItem('other-temp-key')).toBeNull();

    clearSensitiveBrowserState();
    expect(sessionStorage.getItem(TAB_SESSION_STORAGE_KEY)).toBeNull();
  });

  it('extracts QR token from full scanned URL and records student_qr_checkin', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'institution_settings') {
        return makeQueryBuilder({ data: { enable_qr_attendance: true }, error: null });
      }
      if (table === 'students') {
        return makeQueryBuilder({ data: { id: 'stud-1', division_id: 'div-1', batch_id: null }, error: null });
      }
      if (table === 'qr_attendance_tokens') {
        return {
          ...makeQueryBuilder({
            data: {
              id: 'qr-tok-1',
              subject_id: 'sub-1',
              division_id: 'div-1',
              batch_id: null,
              session_date: '2026-12-15',
              subject: { code: 'BCA501', name: 'Cloud Computing' },
            },
            error: null,
          }),
          or: function () { return this; },
          gt: function () { return this; },
          is: function () { return this; },
          order: function () { return this; },
        };
      }
      if (table === 'qr_checkins') {
        return {
          insert: (row: Record<string, unknown>) => {
            inserted.push(row);
            return Promise.resolve({ data: null, error: null });
          },
        };
      }
      return makeQueryBuilder({ data: null, error: null });
    });

    const { res, getResult } = createMockRes();
    const handled = await handleGatewayRpc(
      'student_qr_checkin',
      { p_token_or_pin: 'https://attendify-olive-eta.vercel.app/student/qr-checkin?token=abc123def456' },
      studentSession,
      res
    );

    expect(handled).toBe(true);
    const out = getResult();
    expect(out.status).toBe(200);
    expect(out.json?.ok).toBe(true);
    expect(out.json?.subject_code).toBe('BCA501');
    expect(inserted).toEqual([{ qr_token_id: 'qr-tok-1', student_id: 'stud-1' }]);
  });

  it('returns 409 Conflict when student tries duplicate QR check-in', async () => {
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'institution_settings') {
        return makeQueryBuilder({ data: { enable_qr_attendance: true }, error: null });
      }
      if (table === 'students') {
        return makeQueryBuilder({ data: { id: 'stud-1', division_id: 'div-1', batch_id: null }, error: null });
      }
      if (table === 'qr_attendance_tokens') {
        return {
          ...makeQueryBuilder({
            data: { id: 'qr-tok-1', subject_id: 'sub-1', division_id: 'div-1', batch_id: null, session_date: '2026-12-15' },
            error: null,
          }),
          or: function () { return this; },
          gt: function () { return this; },
          is: function () { return this; },
          order: function () { return this; },
        };
      }
      if (table === 'qr_checkins') {
        return {
          insert: () => Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key value' } }),
        };
      }
      return makeQueryBuilder({ data: null, error: null });
    });

    const { res, getResult } = createMockRes();
    await handleGatewayRpc('student_qr_checkin', { p_token_or_pin: '482910' }, studentSession, res);
    expect(getResult().status).toBe(409);
  });

  it('creates subject without nonexistent is_active column and assigns it to the teacher', async () => {
    const insertedSubjects: Array<Record<string, unknown>> = [];
    const insertedAssignments: Array<Record<string, unknown>> = [];

    mockDb.from.mockImplementation((table: string) => {
      if (table === 'teachers') {
        return makeQueryBuilder({ data: { id: 'teach-1', department_id: 'dept-1', approval_status: 'approved', is_active: true }, error: null });
      }
      if (table === 'subjects') {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedSubjects.push(row);
            return makeQueryBuilder({ data: { id: 'sub-new-102' }, error: null });
          },
        };
      }
      if (table === 'teacher_subject_assignments') {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedAssignments.push(row);
            return Promise.resolve({ data: null, error: null });
          },
        };
      }
      return makeQueryBuilder({ data: null, error: null });
    });

    const { res, getResult } = createMockRes();
    const handled = await handleGatewayRpc(
      'teacher_add_own_subject_allocation',
      {
        p_division_id: 'div-1',
        p_academic_year_id: 'ay-1',
        p_semester_id: 'sem-1',
        p_course_id: 'course-1',
        p_code: '102',
        p_name: 'Python',
        p_credits: 4,
        p_lecture_type: 'Theory',
        p_total_planned_lectures: 40,
      },
      teacherSession,
      res
    );

    expect(handled).toBe(true);
    expect(getResult().status).toBe(204);
    expect(insertedSubjects).toHaveLength(1);
    expect('is_active' in insertedSubjects[0]).toBe(false);
    expect(insertedSubjects[0].created_by_teacher_id).toBe('teach-1');
    expect(insertedSubjects[0].code).toBe('102');
    expect(insertedSubjects[0].name).toBe('Python');
    expect(insertedAssignments[0]).toEqual({
      teacher_id: 'teach-1',
      subject_id: 'sub-new-102',
      division_id: 'div-1',
      academic_year_id: 'ay-1',
      semester_id: 'sem-1',
    });
  });
});
