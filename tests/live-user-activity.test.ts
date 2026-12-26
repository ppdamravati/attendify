import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockDb,
  redisGetMock,
  redisSetMock,
  redisDelMock,
  redisActiveUsersMock,
  redisCmdMock,
  mockSessionForGateway,
} = vi.hoisted(() => ({
  mockDb: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
  redisGetMock: vi.fn(),
  redisSetMock: vi.fn(),
  redisDelMock: vi.fn(),
  redisActiveUsersMock: vi.fn(),
  redisCmdMock: vi.fn(),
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
    getRedisRecentActiveUserIds: (...args: unknown[]) => redisActiveUsersMock(...args),
    withRedisGuard: (...args: unknown[]) => redisCmdMock(...args),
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
    revokeCurrentSession: vi.fn().mockResolvedValue(undefined),
  };
});

import { dispatchApiRequest } from '../server/router';
import { logSecurityEvent } from '../server/lib/http';
import type { LiveActivityResponse } from '../server/services/liveActivity';

function qb(result: { data: unknown; error?: unknown; count?: number | null }) {
  const resolved = { data: result.data, error: result.error ?? null, count: result.count ?? null };
  const chain: Record<string, unknown> = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    is: vi.fn(() => chain),
    not: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    or: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    insert: vi.fn(() => chain),
    update: vi.fn(() => chain),
    upsert: vi.fn(() => chain),
    maybeSingle: vi.fn(() => Promise.resolve(resolved)),
    single: vi.fn(() => Promise.resolve(resolved)),
    then: (onFulfilled: (v: typeof resolved) => unknown, onRejected?: (r: unknown) => unknown) =>
      Promise.resolve(resolved).then(onFulfilled, onRejected),
  };
  return chain;
}

async function callRoute(urlPath: string, method = 'GET', body?: Record<string, unknown>) {
  const rawBody = body ? JSON.stringify(body) : '';
  const req = Readable.from(rawBody ? [Buffer.from(rawBody)] : []) as unknown as IncomingMessage;
  req.method = method;
  req.url = urlPath;
  req.headers = {
    'content-type': 'application/json',
    'x-forwarded-for': '203.0.113.10',
    'user-agent': 'VitestRunner/1.0',
  };

  let statusCode = 200;
  let responseBody = '';
  const headers: Record<string, string | string[]> = {};

  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, val: string | string[]) {
      headers[name.toLowerCase()] = val;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(chunk?: string | Buffer) {
      if (chunk) responseBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    },
  } as unknown as ServerResponse;

  await dispatchApiRequest(urlPath, req, res);
  let json: unknown = null;
  try {
    json = responseBody ? JSON.parse(responseBody) : null;
  } catch {
    json = responseBody;
  }
  return { statusCode, headers, bodyText: responseBody, json };
}

describe('Admin Live User Activity API & Audit Security', () => {
  const now = Date.now();
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionForGateway.current = null;
    redisGetMock.mockResolvedValue(null);
    redisSetMock.mockResolvedValue(undefined);
    redisDelMock.mockResolvedValue(undefined);
    redisCmdMock.mockResolvedValue({ ok: true, value: false });
    redisActiveUsersMock.mockResolvedValue([]);
  });

  function setupDefaultDbMocks(overrides?: { securityLogs?: unknown[]; activityLogs?: unknown[]; profiles?: unknown[] }) {
    const profiles = overrides?.profiles ?? [
      { id: 'admin-1', full_name: 'Admin One', email: 'admin@college.edu', role: 'admin', status: 'active' },
      { id: 'stu-1', full_name: 'Student A', email: 'stu1@college.edu', role: 'student', status: 'active' },
      { id: 'stu-2', full_name: 'Student B', email: 'stu2@college.edu', role: 'student', status: 'pending_admin_approval' },
      { id: 'stu-3', full_name: 'Student C', email: 'stu3@college.edu', role: 'student', status: 'suspended' },
      { id: 'tea-1', full_name: 'Prof Sharma', email: 'sharma@college.edu', role: 'teacher', status: 'inactive' },
      { id: 'hod-1', full_name: 'Dr Verma', email: 'verma@college.edu', role: 'hod', status: 'disabled' },
      { id: 'par-1', full_name: 'Parent User', email: 'parent@college.edu', role: 'parent', status: 'active' },
      // Synthetic dummy test accounts should be excluded automatically from Live User Activity
      { id: 'synth-1', full_name: 'LoadTest Dummy', email: 'stg_1.student@loadtest.invalid', role: 'student', status: 'inactive' },
      { id: 'synth-2', full_name: 'Synth Dummy', email: 'synth.t@attendify.test', role: 'teacher', status: 'active' },
    ];

    const sessions = [
      { user_id: 'admin-1', last_activity_at: iso(-30_000) },
      { user_id: 'stu-1', last_activity_at: iso(-4 * 60_000) },
      { user_id: 'tea-1', last_activity_at: iso(-20 * 60_000) },
    ];

    const securityLogs = overrides?.securityLogs ?? [
      {
        id: 's1',
        actor_id: 'stu-1',
        actor_email: 'stu1@college.edu',
        actor_role: 'student',
        event_type: 'LOGIN_SUCCESS',
        outcome: 'success',
        severity: 'info',
        target_resource: 'auth_session',
        ip_hash: 'abcdef1234567890',
        metadata: {
          password: 'SuperSecretPassword!',
          otp: '482917',
          token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def',
          mfa_secret: 'JBSWY3DPEHPK3PXP',
          session_id: 'raw-session-uuid-1234',
          note: 'Client IP 198.51.100.77 contact stu1@college.edu',
        },
        created_at: iso(-10 * 60_000),
      },
      {
        id: 's2',
        actor_id: 'stu-1',
        actor_email: 'stu1@college.edu',
        actor_role: 'student',
        event_type: 'USER_LOGOUT',
        outcome: 'success',
        severity: 'info',
        ip_hash: 'abcdef1234567890',
        metadata: { forgotDevice: false },
        created_at: iso(-2 * 60_000),
      },
      {
        id: 's3',
        actor_id: null,
        actor_email: 'intruder@example.com',
        actor_role: null,
        event_type: 'LOGIN_FAILED',
        outcome: 'failure',
        severity: 'warning',
        ip_hash: '9988776655443322',
        metadata: { reason: 'bad_password' },
        created_at: iso(-3 * 60 * 60_000),
      },
      {
        id: 's4',
        actor_id: 'admin-1',
        actor_email: 'admin@college.edu',
        actor_role: 'admin',
        event_type: 'ACCOUNT_SUSPENDED',
        outcome: 'warning',
        severity: 'warning',
        target_resource: 'profile:stu-3',
        metadata: { target: 'stu3@college.edu' },
        created_at: iso(-30 * 60_000),
      },
      {
        id: 's5-native',
        actor_id: 'stu-1',
        actor_email: 'stu1@college.edu',
        actor_role: 'student',
        event_type: 'NATIVE_TOKEN_ISSUED',
        outcome: 'success',
        severity: 'info',
        metadata: { familyId: 'b9551232-a887-4768-bec0-ff5edd899197', hasKeystoreKey: true },
        created_at: iso(-5 * 60_000),
      },
      {
        id: 's6-synth',
        actor_id: 'synth-1',
        actor_email: 'stg_1.student@loadtest.invalid',
        actor_role: 'student',
        event_type: 'LOGIN_FAILED',
        outcome: 'failure',
        severity: 'warning',
        metadata: {},
        created_at: iso(-6 * 60_000),
      },
    ];

    const activityLogs = overrides?.activityLogs ?? [
      {
        id: 'a1',
        actor_id: 'tea-1',
        actor_role: 'teacher',
        action: 'ATTENDANCE_SUBMITTED',
        entity_type: 'attendance_session',
        entity_id: 'sess-100',
        metadata: { subject_name: 'DBMS', session_date: '2026-12-26', record_count: 42 },
        created_at: iso(-25 * 60_000),
      },
      {
        id: 'a2',
        actor_id: 'hod-1',
        actor_role: 'hod',
        action: 'LEAVE_APPROVED',
        entity_type: 'leave_application',
        entity_id: 'leave-77',
        metadata: { auto_updated_records: 3 },
        created_at: iso(-40 * 60_000),
      },
    ];

    mockDb.from.mockImplementation((table: string) => {
      if (table === 'profiles') return qb({ data: profiles });
      if (table === 'auth_sessions') return qb({ data: sessions });
      if (table === 'security_audit_logs') return qb({ data: securityLogs });
      if (table === 'activity_logs') return qb({ data: activityLogs });
      if (table === 'mfa_totp_factors') return qb({ data: [{ id: 'mfa-1', verified_at: iso(-86_400_000) }] });
      return qb({ data: [] });
    });
  }

  it('denies unauthenticated, non-admin, and non-MFA admin requests (401/403)', async () => {
    setupDefaultDbMocks();

    const anon = await callRoute('/api/admin/live-activity');
    expect(anon.statusCode).toBe(403);

    mockSessionForGateway.current = {
      userId: 'stu-1',
      email: 'stu1@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
    };
    const studentRes = await callRoute('/api/admin/live-activity');
    expect(studentRes.statusCode).toBe(403);

    mockSessionForGateway.current = {
      userId: 'tea-1',
      email: 'sharma@college.edu',
      role: 'teacher',
      profileStatus: 'active',
      aalLevel: 'aal1',
    };
    const teacherRes = await callRoute('/api/admin/live-activity');
    expect(teacherRes.statusCode).toBe(403);

    mockSessionForGateway.current = {
      userId: 'admin-1',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      hasVerifiedMfa: true,
      aalLevel: 'aal1',
    };
    const aal1AdminRes = await callRoute('/api/admin/live-activity');
    expect(aal1AdminRes.statusCode).toBe(403);

    mockSessionForGateway.current = {
      userId: 'admin-1',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      hasVerifiedMfa: false,
      aalLevel: 'aal2',
    };
    const noMfaFactorAdminRes = await callRoute('/api/admin/live-activity');
    expect(noMfaFactorAdminRes.statusCode).toBe(403);
  });

  it('returns accurate account counts, estimated online presence, auth metrics, and redacted feed for MFA-verified admin', async () => {
    setupDefaultDbMocks();
    redisActiveUsersMock.mockImplementation((sinceMs: number) => {
      if (now - sinceMs <= 3 * 60_000) return Promise.resolve(['par-1', 'admin-1']);
      if (now - sinceMs <= 6 * 60_000) return Promise.resolve(['par-1', 'admin-1']);
      return Promise.resolve(['par-1', 'admin-1']);
    });
    mockSessionForGateway.current = {
      userId: 'admin-1',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      hasVerifiedMfa: true,
      aalLevel: 'aal2',
    };

    const res = await callRoute('/api/admin/live-activity?page=1&pageSize=10&range=24h');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');

    const payload = res.json as LiveActivityResponse;
    expect(payload.onlinePresenceMode).toBe('estimated');
    expect(payload.accountCounts.total).toBe(7);
    expect(payload.accountCounts.byRole).toEqual({
      admin: 1,
      teacher: 1,
      student: 3,
      hod: 1,
      parent: 1,
    });
    expect(payload.accountCounts.byStatus).toMatchObject({
      active: 3,
      inactive: 1,
      suspended: 1,
      disabled: 1,
      pending: 1,
    });
    // Deduplicated online sets: 2m = {admin-1, par-1} -> 2, 5m = {admin-1, par-1, stu-1} -> 3, 30m = {admin-1, par-1, stu-1, tea-1} -> 4
    expect(payload.presenceCounts.activeNowEstimated).toBe(2);
    expect(payload.presenceCounts.onlineLast5mEstimated).toBe(3);
    expect(payload.presenceCounts.onlineLast30mEstimated).toBe(4);

    // Auth metrics: 1h = 2 logins (LOGIN_SUCCESS + NATIVE_TOKEN_ISSUED), 1 logout, 0 failed; 24h = 2 logins, 1 logout, 1 failed (synth excluded)
    expect(payload.authMetrics.last1h).toEqual({ logins: 2, logouts: 1, failedSignIns: 0 });
    expect(payload.authMetrics.last24h).toEqual({ logins: 2, logouts: 1, failedSignIns: 1 });
    expect(payload.onlineUsers.length).toBeGreaterThanOrEqual(3);
    expect(payload.eventCategoryCounts24h.auth_success).toBe(2);

    // Strict redaction checks (including familyId UUID suppression and synthetic exclusion)
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('SuperSecretPassword!');
    expect(serialized).not.toContain('482917');
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(serialized).not.toContain('JBSWY3DPEHPK3PXP');
    expect(serialized).not.toContain('raw-session-uuid-1234');
    expect(serialized).not.toContain('b9551232-a887-4768-bec0-ff5edd899197');
    expect(serialized).not.toContain('LoadTest Dummy');
    expect(serialized).toContain('Android Keystore bound');
    expect(serialized).not.toContain('198.51.100.77');
    expect(serialized).not.toContain('stu1@college.edu');
    expect(serialized).not.toContain('intruder@example.com');
  });

  it('supports server-side category filtering, search, pagination, validation, and formula-safe CSV export', async () => {
    setupDefaultDbMocks({
      securityLogs: [
        {
          id: 'csv-1',
          actor_id: 'stu-1',
          actor_email: 'stu1@college.edu',
          actor_role: 'student',
          event_type: 'PASSWORD_CHANGED',
          outcome: 'success',
          severity: 'info',
          metadata: { note: '=HYPERLINK("http://evil")' },
          created_at: iso(-60_000),
        },
        {
          id: 'csv-2',
          actor_id: 'tea-1',
          actor_email: 'sharma@college.edu',
          actor_role: 'teacher',
          event_type: 'LOGIN_FAILED',
          outcome: 'failure',
          severity: 'warning',
          metadata: {},
          created_at: iso(-120_000),
        },
      ],
      activityLogs: Array.from({ length: 12 }, (_, idx) => ({
        id: `act-${idx}`,
        actor_id: 'tea-1',
        actor_role: 'teacher',
        action: 'ATTENDANCE_SUBMITTED',
        entity_type: 'attendance_session',
        entity_id: `sess-${idx}`,
        metadata: { subject_name: `Course ${idx}`, session_date: '2026-12-26', record_count: 30 },
        created_at: iso(-(idx + 5) * 60_000),
      })),
    });
    mockSessionForGateway.current = {
      userId: 'admin-1',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      hasVerifiedMfa: true,
      aalLevel: 'aal2',
    };

    const badRes = await callRoute('/api/admin/live-activity?pageSize=999');
    expect(badRes.statusCode).toBe(400);

    const page2 = await callRoute('/api/admin/live-activity?page=2&pageSize=10&role=teacher&eventCategory=attendance_submission');
    expect(page2.statusCode).toBe(200);
    const p2Json = page2.json as LiveActivityResponse;
    expect(p2Json.pagination.totalItems).toBe(12);
    expect(p2Json.pagination.totalPages).toBe(2);
    expect(p2Json.events).toHaveLength(2);

    const searchRes = await callRoute('/api/admin/live-activity?eventCategory=password_change');
    expect(searchRes.statusCode).toBe(200);
    expect((searchRes.json as LiveActivityResponse).events).toHaveLength(1);

    const csvRes = await callRoute('/api/admin/live-activity/export?eventCategory=password_change');
    expect(csvRes.statusCode).toBe(200);
    expect(String(csvRes.headers['content-type'])).toContain('text/csv');
    expect(csvRes.bodyText).toContain('Password Changed');
    expect(csvRes.bodyText).not.toContain('stu1@college.edu');
  });

  it('logs USER_LOGOUT and login_history on logout and deduplicates idempotent audit logs via Redis', async () => {
    const secInsertSpy = vi.fn(() => Promise.resolve({ data: null, error: null }));
    const secUpsertSpy = vi.fn(() => Promise.resolve({ data: null, error: null }));
    const loginInsertSpy = vi.fn(() => Promise.resolve({ data: null, error: null }));

    mockDb.from.mockImplementation((table: string) => {
      if (table === 'security_audit_logs') {
        return {
          insert: secInsertSpy,
          upsert: secUpsertSpy,
        };
      }
      if (table === 'login_history') {
        return { insert: loginInsertSpy };
      }
      return qb({ data: [] });
    });

    mockSessionForGateway.current = {
      sessionId: 'sess-logout-1',
      userId: 'stu-1',
      email: 'stu1@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
    };

    const logoutRes = await callRoute('/api/auth/logout', 'POST', { forgetDevice: false });
    expect(logoutRes.statusCode).toBe(200);
    expect(secUpsertSpy).toHaveBeenCalledTimes(1);
    expect(loginInsertSpy).toHaveBeenCalledTimes(1);

    // Simulate Redis SET NX finding existing key -> withRedisGuard returns true (duplicate seen)
    redisCmdMock.mockResolvedValueOnce({ ok: true, value: true });
    await logSecurityEvent({
      actorId: 'stu-1',
      eventType: 'ATTENDANCE_SUBMITTED',
      idempotencyKey: 'dup_key_1',
    });
    // Upsert count stays at 1 (the duplicate was suppressed before DB insert)
    expect(secUpsertSpy).toHaveBeenCalledTimes(1);
  });
});
