import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

  const {
  mockDb,
  redisGetMock,
  redisSetMock,
  redisDelMock,
  mockSessionForGateway,
} = vi.hoisted(() => ({
  mockDb: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
  redisGetMock: vi.fn(),
  redisSetMock: vi.fn(),
  redisDelMock: vi.fn(),
  mockSessionForGateway: { current: null as Record<string, unknown> | null },
}));

vi.mock('../server/lib/env', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/env')>('../server/lib/env');
  return {
    ...actual,
    getServerConfig: () => ({
      ...actual.getServerConfig(),
      supabaseUrl: 'https://mock-project.supabase.co',
      supabaseSecretKey: 'mock-secret-key-value-12345',
      sessionSecret: 'test-session-secret-000111222333444',
      upstashRedisUrl: '',
      upstashRedisToken: '',
    }),
    getServerDb: () => mockDb,
    getCachedInstitutionSettings: vi.fn().mockResolvedValue({
      require_admin_mfa: true,
      require_login_email_verification_policy: 'new_device',
      daily_email_budget: 300,
    }),
  };
});

vi.mock('../server/lib/redis', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/redis')>('../server/lib/redis');
  return {
    ...actual,
    redisGetJson: (...args: unknown[]) => redisGetMock(...args),
    redisSetJson: (...args: unknown[]) => redisSetMock(...args),
    redisDeleteKeys: (...args: unknown[]) => redisDelMock(...args),
    invalidateAttendanceMutationCaches: vi.fn().mockResolvedValue(undefined),
    invalidateTimetableCaches: vi.fn().mockResolvedValue(undefined),
    invalidateNotificationUnreadCache: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../server/services/sessions', async () => {
  const actual = await vi.importActual<typeof import('../server/services/sessions')>('../server/services/sessions');
  return {
    ...actual,
    getSessionFromRequest: () => Promise.resolve(mockSessionForGateway.current),
  };
});

import { dispatchApiRequest } from '../server/router';

function qb(resolved: unknown) {
  const b: Record<string, unknown> = {
    select: () => b,
    insert: () => b,
    upsert: () => b,
    update: () => b,
    delete: () => b,
    eq: () => b,
    neq: () => b,
    in: () => b,
    lte: () => b,
    gte: () => b,
    gt: () => b,
    is: () => b,
    order: () => b,
    limit: () => b,
    maybeSingle: () => Promise.resolve(resolved),
    single: () => Promise.resolve(resolved),
    then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      Promise.resolve(resolved).then(onFulfilled, onRejected),
  };
  return b;
}

function makeReq(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): IncomingMessage {
  const payload = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  return Object.assign(stream, {
    method,
    url,
    headers: { 'content-type': 'application/json', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
  }) as unknown as IncomingMessage;
}

function makeRes() {
  const chunks: Buffer[] = [];
  let sent = false;
  const res = {
    statusCode: 200,
    get headersSent() {
      return sent;
    },
    setHeader: vi.fn(),
    end: vi.fn((chunk?: Buffer | string) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      sent = true;
    }),
  } as unknown as ServerResponse;
  return {
    res,
    read: () => {
      const txt = Buffer.concat(chunks).toString('utf8');
      let json: Record<string, unknown> = {};
      try {
        json = txt ? JSON.parse(txt) : {};
      } catch {
        json = { raw: txt };
      }
      return { status: res.statusCode, json };
    },
  };
}

describe('API Gateway RBAC Allowlists, Traversal Defense & Session Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionForGateway.current = null;
    redisGetMock.mockResolvedValue(null);
    redisSetMock.mockResolvedValue(undefined);
    redisDelMock.mockResolvedValue(undefined);
  });

  it('blocks single-encoded, double-encoded, and null-byte path traversal probes with 400', async () => {
    mockSessionForGateway.current = {
      sessionId: 'sess-adm',
      userId: 'usr-adm',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      aalLevel: 'aal2',
      hasVerifiedMfa: true,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'csrf-adm',
      deviceHash: 'dev-adm',
      createdAt: new Date().toISOString(),
    };

    const probes = [
      '/rest/v1/%2e%2e/auth/v1/admin/users',
      '/rest/v1/%252e%252e%252fauth%252fv1%252fusers',
      '/rest/v1/students%00',
      '/rest/v1/students//extra',
      '/rest/v1/students\\..\\profiles',
    ];

    for (const p of probes) {
      const req = makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: p }, { 'x-attendify-csrf': 'csrf-adm' });
      const r = makeRes();
      await dispatchApiRequest('/api/db/rest', req, r.res);
      expect(r.read().status).toBe(400);
    }
  });

  it('enforces student-to-student IDOR isolation and blocks disallowed student RPCs', async () => {
    mockSessionForGateway.current = {
      sessionId: 'sess-s1',
      userId: 'usr-s1',
      email: 's1@college.edu',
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
    mockDb.from.mockImplementation(() => qb({ data: null, error: null }));

    const rOtherStudent = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/attendance_records?student_id=eq.stud-2' }),
      rOtherStudent.res
    );
    expect(rOtherStudent.read().status).toBe(403);

    const rOtherProfile = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/students?id=eq.stud-2' }),
      rOtherProfile.res
    );
    expect(rOtherProfile.read().status).toBe(403);

    const rOtherStatsRpc = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq(
        'POST',
        '/api/db/rest',
        { method: 'POST', pathAndQuery: '/rest/v1/rpc/get_student_subject_stats', payload: { p_student_id: 'stud-2' } },
        { 'x-attendify-csrf': 'csrf-s1' }
      ),
      rOtherStatsRpc.res
    );
    expect(rOtherStatsRpc.read().status).toBe(403);
  });

  it('enforces teacher-to-teacher isolation on drafts, QR tokens, check-ins, and shared subject deletions', async () => {
    mockSessionForGateway.current = {
      sessionId: 'sess-t1',
      userId: 'usr-t1',
      email: 't1@college.edu',
      role: 'teacher',
      profileStatus: 'active',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'csrf-t1',
      deviceHash: 'dev-t1',
      createdAt: new Date().toISOString(),
    };

    mockDb.from.mockImplementation((table: string) => {
      if (table === 'teachers') {
        return qb({ data: { id: 'teach-1', approval_status: 'approved', is_active: true }, error: null });
      }
      if (table === 'qr_attendance_tokens') {
        return qb({ data: null, error: null }); // Not owned by teach-1
      }
      if (table === 'teacher_subject_assignments') {
        return qb({ data: [{ teacher_id: 'teach-1' }, { teacher_id: 'teach-2' }], error: null });
      }
      return qb({ data: null, error: null });
    });

    const rDraftIdor = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/attendance_drafts?teacher_id=eq.teach-2' }),
      rDraftIdor.res
    );
    expect(rDraftIdor.read().status).toBe(403);

    const rQrCheckinsIdor = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/qr_checkins?qr_token_id=eq.tok-other-teacher' }),
      rQrCheckinsIdor.res
    );
    expect(rQrCheckinsIdor.read().status).toBe(403);

    const rAdminTable = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq(
        'POST',
        '/api/db/rest',
        { method: 'POST', pathAndQuery: '/rest/v1/fine_payments', payload: { amount: 1 } },
        { 'x-attendify-csrf': 'csrf-t1' }
      ),
      rAdminTable.res
    );
    expect(rAdminTable.read().status).toBe(403);

    const rSharedDelete = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq(
        'POST',
        '/api/db/rest',
        { method: 'POST', pathAndQuery: '/rest/v1/rpc/delete_subject_and_analytics', payload: { p_subject_id: 'sub-shared' } },
        { 'x-attendify-csrf': 'csrf-t1' }
      ),
      rSharedDelete.res
    );
    expect(rSharedDelete.read().status).toBe(403);
  });

  it('blocks parent cross-student access and HOD cross-department actions', async () => {
    // Parent isolation
    mockSessionForGateway.current = {
      sessionId: 'sess-p1',
      userId: 'usr-p1',
      email: 'p1@college.edu',
      role: 'parent',
      profileStatus: 'active',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'csrf-p1',
      deviceHash: 'dev-p1',
      createdAt: new Date().toISOString(),
    };
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'parent_student_links') {
        return qb({ data: [{ student_id: 'stud-child-1' }], error: null });
      }
      return qb({ data: null, error: null });
    });

    const rParentOtherRpc = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq(
        'POST',
        '/api/db/rest',
        { method: 'POST', pathAndQuery: '/rest/v1/rpc/get_student_subject_stats', payload: { p_student_id: 'stud-stranger' } },
        { 'x-attendify-csrf': 'csrf-p1' }
      ),
      rParentOtherRpc.res
    );
    expect(rParentOtherRpc.read().status).toBe(403);

    // HOD cross-department isolation
    mockSessionForGateway.current = {
      sessionId: 'sess-h1',
      userId: 'usr-h1',
      email: 'hod@college.edu',
      role: 'hod',
      profileStatus: 'active',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'csrf-h1',
      deviceHash: 'dev-h1',
      createdAt: new Date().toISOString(),
    };
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'hod_departments') {
        return qb({ data: [{ department_id: 'dept-cs' }], error: null });
      }
      return qb({ data: null, error: null });
    });

    const rHodCrossDept = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq(
        'POST',
        '/api/db/rest',
        {
          method: 'POST',
          pathAndQuery: '/rest/v1/announcements',
          payload: { title: 'Notice', body: 'Test', target_department_id: 'dept-mech' },
        },
        { 'x-attendify-csrf': 'csrf-h1' }
      ),
      rHodCrossDept.res
    );
    expect(rHodCrossDept.read().status).toBe(403);
  });

  it('enforces fail-closed Admin MFA (AAL2) across gateway, dashboard, and admin endpoints for missing or insufficient MFA', async () => {
    const cases = [
      { hasVerifiedMfa: true, aalLevel: 'aal1' as const, label: 'enrolled-but-aal1' },
      { hasVerifiedMfa: false, aalLevel: 'aal1' as const, label: 'missing-mfa-aal1' },
    ];

    for (const c of cases) {
      mockSessionForGateway.current = {
        sessionId: `sess-${c.label}`,
        userId: 'usr-adm',
        email: 'admin@college.edu',
        role: 'admin',
        profileStatus: 'active',
        aalLevel: c.aalLevel,
        hasVerifiedMfa: c.hasVerifiedMfa,
        isRestricted: false,
        pendingChallengeId: null,
        csrfToken: 'csrf-adm',
        deviceHash: 'dev-adm',
        createdAt: new Date().toISOString(),
      };

      const endpoints: Array<[string, string, unknown?, Record<string, string>?]> = [
        ['POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/students' }, { 'x-attendify-csrf': 'csrf-adm' }],
        ['GET', '/api/admin/security/overview'],
        ['POST', '/api/admin/accounts/status', { targetUserId: 'u2', newStatus: 'suspended', reason: 'test' }, { 'x-attendify-csrf': 'csrf-adm' }],
        ['GET', '/api/dashboard/admin/overview'],
        ['GET', '/api/dashboard/system-health'],
      ];

      for (const [m, u, b, h] of endpoints) {
        const resObj = makeRes();
        await dispatchApiRequest(u, makeReq(m, u, b, h ?? {}), resObj.res);
        expect(resObj.read().status, `${c.label} on ${u}`).toBe(403);
      }
    }
  });

  it('blocks PostgREST nested select resource embedding bypass attempts on /api/db/rest and /api/db/query', async () => {
    // 1. Public query trying to embed students PII via /api/db/rest
    mockSessionForGateway.current = null;
    const pubJoin = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/courses?select=*,students(*)' }),
      pubJoin.res
    );
    expect(pubJoin.read().status).toBe(403);

    // 2. Teacher trying to embed auth_credentials via profiles join on /api/db/rest
    mockSessionForGateway.current = {
      sessionId: 'sess-t1',
      userId: 'usr-t1',
      email: 't1@college.edu',
      role: 'teacher',
      profileStatus: 'active',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'csrf-t1',
      deviceHash: 'dev-t1',
      createdAt: new Date().toISOString(),
    };
    const teacherCredJoin = makeRes();
    await dispatchApiRequest(
      '/api/db/rest',
      makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/teachers?select=*,profile:profiles(*,auth_credentials(*))' }),
      teacherCredJoin.res
    );
    expect(teacherCredJoin.read().status).toBe(403);

    // 3. Public /api/db/query attempting nested join
    const queryPubJoin = makeRes();
    await dispatchApiRequest(
      '/api/db/query',
      makeReq('POST', '/api/db/query', { table: 'departments', operation: 'select', select: '*,auth_credentials(*)' }),
      queryPubJoin.res
    );
    expect(queryPubJoin.read().status).toBe(403);
  });
});
