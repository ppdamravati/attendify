import type { ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { redisCacheGetOrSet } from '../server/lib/redis';
import { handleGatewayRpc } from '../server/services/rpcBridge';
import type { ActiveSessionContext } from '../server/services/sessions';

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
      upstashRedisUrl: '',
      upstashRedisToken: '',
      statusReport: {
        hasSupabaseUrl: true,
        hasSupabaseSecretKey: true,
        supabaseConfigured: true,
        redisConfigured: false,
        brevoConfigured: false,
        brevoSenderConfigured: false,
        turnstileConfigured: false,
        explicitOtpSecret: true,
        explicitSessionSecret: true,
        explicitMfaKey: true,
      },
    }),
    getServerDb: () => mockDb,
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
});
