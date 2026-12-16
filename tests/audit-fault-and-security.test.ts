import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApiPerformanceSummary, recordApiTiming } from '../server/lib/perf';
import { HttpError, consumeRateLimit } from '../server/lib/http';
import { redisCacheGetOrSet, redisSetJson } from '../server/lib/redis';
import { dispatchApiRequest } from '../server/router';
import { sendTransactionalEmail } from '../server/services/brevo';
import type { ActiveSessionContext } from '../server/services/sessions';

const {
  mockDb,
  getSessionMock,
  mockConfigState,
} = vi.hoisted(() => {
  return {
    mockDb: {
      from: vi.fn(),
      rpc: vi.fn(),
    },
    getSessionMock: vi.fn(),
    mockConfigState: {
      upstashRedisUrl: '',
      upstashRedisToken: '',
      brevoApiKey: 'mock-brevo-key',
      brevoSenderEmail: 'no-reply@attendify.app',
      brevoSenderName: 'Attendify',
      supabaseUrl: 'https://mock-project.supabase.co',
      supabaseSecretKey: 'mock-secret-key-value-12345',
    },
  };
});

vi.mock('../server/lib/env', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/env')>('../server/lib/env');
  return {
    ...actual,
    getServerConfig: () => ({
      ...actual.getServerConfig(),
      supabaseUrl: mockConfigState.supabaseUrl,
      supabaseSecretKey: mockConfigState.supabaseSecretKey,
      upstashRedisUrl: mockConfigState.upstashRedisUrl,
      upstashRedisToken: mockConfigState.upstashRedisToken,
      brevoApiKey: mockConfigState.brevoApiKey,
      brevoSenderEmail: mockConfigState.brevoSenderEmail,
      brevoSenderName: mockConfigState.brevoSenderName,
      statusReport: {
        hasSupabaseUrl: Boolean(mockConfigState.supabaseUrl),
        hasSupabaseSecretKey: Boolean(mockConfigState.supabaseSecretKey),
        supabaseConfigured: Boolean(mockConfigState.supabaseUrl && mockConfigState.supabaseSecretKey),
        redisConfigured: Boolean(mockConfigState.upstashRedisUrl && mockConfigState.upstashRedisToken),
        brevoConfigured: Boolean(mockConfigState.brevoApiKey),
        brevoSenderConfigured: Boolean(mockConfigState.brevoSenderEmail),
        turnstileConfigured: false,
        explicitOtpSecret: true,
        explicitSessionSecret: true,
        explicitMfaKey: true,
      },
    }),
    getServerDb: () => mockDb,
    getCachedInstitutionSettings: vi.fn().mockResolvedValue({
      require_login_email_verification_policy: 'new_device',
      daily_email_budget: 300,
    }),
  };
});

vi.mock('../server/services/sessions', async () => {
  const actual = await vi.importActual<typeof import('../server/services/sessions')>('../server/services/sessions');
  return {
    ...actual,
    getSessionFromRequest: (...args: unknown[]) => getSessionMock(...args),
  };
});

function createQueryBuilder(resolved: unknown) {
  const builder: Record<string, unknown> = {
    select: () => builder,
    insert: () => builder,
    upsert: () => builder,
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

function makeReq(method: string, url: string, bodyObj?: unknown, extraHeaders: Record<string, string> = {}): IncomingMessage {
  const raw = typeof bodyObj === 'string' ? bodyObj : bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(raw ? [raw] : []) as unknown as IncomingMessage;
  stream.method = method;
  stream.url = url;
  stream.headers = {
    'content-type': 'application/json',
    'user-agent': 'Vitest-Chaos/1.0',
    ...extraHeaders,
  };
  stream.socket = { remoteAddress: '127.0.0.1' } as IncomingMessage['socket'];
  return stream;
}

function makeRes() {
  const headers: Record<string, string | string[]> = {};
  let body = '';
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader: (k: string, v: string | string[]) => {
      headers[k.toLowerCase()] = v;
    },
    end: (chunk?: string | Buffer) => {
      body = chunk ? chunk.toString() : '';
      res.headersSent = true;
    },
  };
  return {
    res: res as unknown as ServerResponse,
    read: () => {
      let json: Record<string, unknown> | null = null;
      try {
        json = body ? (JSON.parse(body) as Record<string, unknown>) : null;
      } catch {
        json = null;
      }
      return { status: res.statusCode, headers, body, json };
    },
  };
}

const adminSession: ActiveSessionContext = {
  sessionId: 'sess-admin-1',
  userId: 'prof-admin-1',
  email: 'admin@college.edu',
  role: 'admin',
  profileStatus: 'active',
  aalLevel: 'aal2',
  hasVerifiedMfa: true,
  isRestricted: false,
  pendingChallengeId: null,
  csrfToken: 'csrf-admin-secret',
  deviceHash: 'dev-admin',
  createdAt: new Date().toISOString(),
};

const studentSession: ActiveSessionContext = {
  sessionId: 'sess-student-1',
  userId: 'prof-student-1',
  email: 'student@college.edu',
  role: 'student',
  profileStatus: 'active',
  aalLevel: 'aal1',
  hasVerifiedMfa: false,
  isRestricted: false,
  pendingChallengeId: null,
  csrfToken: 'csrf-student-secret',
  deviceHash: 'dev-student',
  createdAt: new Date().toISOString(),
  studentId: 'stud-1',
  studentDivisionId: 'div-1',
  studentAcademicYearId: 'ay-1',
  studentSemesterId: 'sem-1',
  studentCourseId: 'course-1',
};

describe('Audit: HTTP Status Codes, Chaos/Outages, Security & Memory Bounds', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfigState.upstashRedisUrl = '';
    mockConfigState.upstashRedisToken = '';
    mockConfigState.brevoApiKey = 'mock-brevo-key';
    getSessionMock.mockResolvedValue(null);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('handles HTTP 400 malformed JSON, 404 unknown route, and 413 oversized payload cleanly', async () => {
    // 400 malformed JSON
    const req400 = makeReq('POST', '/api/auth/login', '{bad-json');
    const res400 = makeRes();
    await dispatchApiRequest('/api/auth/login', req400, res400.res);
    expect(res400.read().status).toBe(400);

    // 404 unknown route
    const req404 = makeReq('GET', '/api/nonexistent/endpoint');
    const res404 = makeRes();
    await dispatchApiRequest('/api/nonexistent/endpoint', req404, res404.res);
    expect(res404.read().status).toBe(404);

    // 413 oversized body (> 65536 bytes on auth endpoint)
    const oversized = JSON.stringify({ pad: 'A'.repeat(70_000) });
    const req413 = makeReq('POST', '/api/auth/login', oversized);
    const res413 = makeRes();
    await dispatchApiRequest('/api/auth/login', req413, res413.res);
    expect(res413.read().status).toBe(413);
  });

  it('blocks path traversal SSRF attempts, 405 methods, and blocked tables with 400/403/405', async () => {
    getSessionMock.mockResolvedValue(adminSession);

    // Path traversal out of /rest/v1/ into /auth/v1/
    const reqTraversal = makeReq(
      'POST',
      '/api/db/rest',
      { method: 'GET', pathAndQuery: '/rest/v1/../../auth/v1/admin/users' },
      { 'x-attendify-csrf': adminSession.csrfToken }
    );
    const resTraversal = makeRes();
    await dispatchApiRequest('/api/db/rest', reqTraversal, resTraversal.res);
    expect(resTraversal.read().status).toBe(400);

    // Disallowed HTTP method TRACE -> 405
    const reqMethod = makeReq(
      'POST',
      '/api/db/rest',
      { method: 'TRACE', pathAndQuery: '/rest/v1/students' },
      { 'x-attendify-csrf': adminSession.csrfToken }
    );
    const resMethod = makeRes();
    await dispatchApiRequest('/api/db/rest', reqMethod, resMethod.res);
    expect(resMethod.read().status).toBe(405);

    // Hard-blocked credential table -> 403 even for admin
    const reqBlocked = makeReq(
      'POST',
      '/api/db/rest',
      { method: 'GET', pathAndQuery: '/rest/v1/auth_credentials' },
      { 'x-attendify-csrf': adminSession.csrfToken }
    );
    const resBlocked = makeRes();
    await dispatchApiRequest('/api/db/rest', reqBlocked, resBlocked.res);
    expect(resBlocked.read().status).toBe(403);

    // Unauthenticated student dashboard -> 401
    getSessionMock.mockResolvedValueOnce(null);
    const req401 = makeReq('GET', '/api/dashboard/student/overview');
    const res401 = makeRes();
    await dispatchApiRequest('/api/dashboard/student/overview', req401, res401.res);
    expect(res401.read().status).toBe(401);
  });

  it('normalizes Supabase upstream 502 HTML errors and 504 timeouts into structured JSON', async () => {
    getSessionMock.mockResolvedValue(adminSession);

    // Upstream returns Cloudflare HTML 502 page
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('<html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      })
    ) as typeof fetch;

    const req502 = makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/departments' });
    const res502 = makeRes();
    await dispatchApiRequest('/api/db/rest', req502, res502.res);
    const out502 = res502.read();
    expect(out502.status).toBe(502);
    expect(out502.json?.error).toMatch(/Upstream database error/i);

    // Upstream times out -> AbortError -> HTTP 504
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    globalThis.fetch = vi.fn().mockRejectedValue(abortErr) as typeof fetch;

    const req504 = makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/departments' });
    const res504 = makeRes();
    await dispatchApiRequest('/api/db/rest', req504, res504.res);
    expect(res504.read().status).toBe(504);

    // Upstream connection refused -> HTTP 503
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed')) as typeof fetch;
    const req503 = makeReq('POST', '/api/db/rest', { method: 'GET', pathAndQuery: '/rest/v1/departments' });
    const res503 = makeRes();
    await dispatchApiRequest('/api/db/rest', req503, res503.res);
    expect(res503.read().status).toBe(503);
  });

  it('prevents Redis cache poisoning and returns 503 when PostgreSQL queries fail', async () => {
    getSessionMock.mockResolvedValue(studentSession);
    mockDb.rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: fetch failed' } });
    mockDb.from.mockImplementation(() =>
      createQueryBuilder({ data: null, count: null, error: { message: 'TypeError: fetch failed' } })
    );

    const req = makeReq('GET', '/api/dashboard/student/overview');
    const res = makeRes();
    await dispatchApiRequest('/api/dashboard/student/overview', req, res.res);
    expect(res.read().status).toBe(503);
  });

  it('recovers cleanly from Redis outage (rate limit fallback + singleflight error cleanup)', async () => {
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'auth_rate_limits') {
        return createQueryBuilder({
          data: { bucket_key: 'b1', window_start: new Date().toISOString(), attempt_count: 6, blocked_until: null },
          error: null,
        });
      }
      return createQueryBuilder({ data: null, error: null });
    });

    // When Redis is unavailable, consumeRateLimit enforces PostgreSQL rate limiting -> 429 block
    const rate = await consumeRateLimit('b1', 5, 900, 300);
    expect(rate.allowed).toBe(false);
    expect(rate.retryAfterSeconds).toBeGreaterThan(0);

    // Singleflight rejection must clean up inflight Map so subsequent retry runs cleanly
    let attempt = 0;
    const key = `test:fault-recovery:${Date.now()}`;
    await expect(
      redisCacheGetOrSet({
        key,
        ttlSeconds: 30,
        fetcher: async () => {
          attempt += 1;
          throw new HttpError(503, 'Simulated DB blip');
        },
      })
    ).rejects.toThrow(/Simulated DB blip/);

    const recovered = await redisCacheGetOrSet({
      key,
      ttlSeconds: 30,
      fetcher: async () => {
        attempt += 1;
        return { recovered: true };
      },
    });
    expect(attempt).toBe(2);
    expect(recovered.data).toEqual({ recovered: true });
    expect(await redisSetJson(key, { x: 1 }, 10)).toBe(false); // redis unconfigured in test
  });

  it('retries transient Brevo 503 failure, logs delivery failure, and enforces rate bounds without throwing', async () => {
    const loggedStatuses: string[] = [];
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'email_delivery_logs') {
        return {
          ...createQueryBuilder({ data: null, count: 0, error: null }),
          insert: (row: { status: string }) => {
            loggedStatuses.push(row.status);
            return Promise.resolve({ data: null, error: null });
          },
        };
      }
      if (table === 'institution_settings') {
        return createQueryBuilder({ data: { daily_email_budget: 300 }, error: null });
      }
      return createQueryBuilder({ data: null, error: null });
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Service Unavailable' }), { status: 503 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendTransactionalEmail({
      recipientEmail: 'user@college.edu',
      recipientName: 'Test User',
      templateKey: 'login_verification_code',
      variables: { firstName: 'Test', otp: '123456', requestedAt: 'Now', deviceInfo: 'Test' },
      idempotencyKey: `chaos-brevo-${Date.now()}`,
    });

    expect(result.status).toBe('failed');
    expect(result.httpStatus).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 initial attempt + 1 retry
    expect(loggedStatuses).toContain('failed');
  });

  it('bounds in-memory API timing samples cleanly to prevent memory leaks under high request volume', () => {
    for (let i = 0; i < 600; i += 1) {
      recordApiTiming({
        route: '/dashboard/student/overview',
        method: 'GET',
        status: 200,
        durationMs: 12,
        recordedAt: new Date().toISOString(),
      });
    }
    const summary = getApiPerformanceSummary();
    expect(summary.sampleCount).toBeLessThanOrEqual(250);
  });

  it('handles graceful server-side concurrency under real Node http server without unhandled rejections', async () => {
    getSessionMock.mockResolvedValue(studentSession);
    mockDb.rpc.mockResolvedValue({ data: [{ subject_id: 's1', total_conducted: 10, effective_attended: 9 }], error: null });
    mockDb.from.mockImplementation(() => createQueryBuilder({ data: [], error: null }));

    const srv = http.createServer((q, s) => {
      void dispatchApiRequest(q.url || '/', q, s);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    try {
      const resList = await Promise.all(
        Array.from({ length: 20 }, () => origFetch(`http://127.0.0.1:${port}/api/dashboard/student/subjects`))
      );
      expect(resList.every((r) => r.status === 200)).toBe(true);
    } finally {
      srv.close();
    }
  });
});
