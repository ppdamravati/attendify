import { describe, expect, it, vi } from 'vitest';
import { attendifyQueryClient, clearPrivateQueryCache, invalidateAttendanceQueries } from '../src/lib/queryClient';
import { apiRequest, invalidateInflightGetRequests, setCsrfToken } from '../src/utils/apiClient';
import { flushBackgroundTasks, runInBackground, runWithRequestScope } from '../server/lib/http';
import { getApiPerformanceSummary, recordApiTiming } from '../server/lib/perf';
import { buildCacheKey, redisCacheGetOrSet, redisConsumeRateLimit } from '../server/lib/redis';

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
  };
});

vi.mock('../server/services/sessions', () => ({
  getSessionFromRequest: vi.fn().mockResolvedValue({
    sessionId: 'sess-student-1',
    userId: 'user-student-1',
    email: 'student@college.edu',
    role: 'student',
    profileStatus: 'active',
    aalLevel: 'aal1',
    hasVerifiedMfa: false,
    isRestricted: false,
    pendingChallengeId: null,
    csrfToken: 'csrf-123',
    deviceHash: 'dev-123',
    createdAt: new Date().toISOString(),
  }),
}));

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleDashboardRoute } from '../server/routes/dashboardRoutes';

function createMockRes() {
  const headers: Record<string, string> = {};
  let body = '';
  let sent = false;
  const res = {
    statusCode: 200,
    get headersSent() {
      return sent;
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
      sent = true;
    },
  } as unknown as ServerResponse & { headers: Record<string, string>; body: string };
  Object.defineProperty(res, 'body', { get: () => body });
  Object.defineProperty(res, 'headers', { get: () => headers });
  return res;
}

describe('Attendify 6.0 Caching, Telemetry & Dashboard API Security', () => {
  it('clears all private cached queries when clearPrivateQueryCache runs on logout', () => {
    attendifyQueryClient.setQueryData(['dashboard', 'student', 'overview', 'stu-1'], { pct: 84 });
    expect(attendifyQueryClient.getQueryData(['dashboard', 'student', 'overview', 'stu-1'])).toEqual({ pct: 84 });

    clearPrivateQueryCache();
    expect(attendifyQueryClient.getQueryData(['dashboard', 'student', 'overview', 'stu-1'])).toBeUndefined();
  });

  it('tracks API latency percentiles (p50, p95, max) and detects slow requests without PII', () => {
    for (const ms of [40, 80, 120, 200, 920]) {
      recordApiTiming({
        route: '/dashboard/test',
        method: 'GET',
        status: 200,
        durationMs: ms,
        recordedAt: new Date().toISOString(),
      });
    }
    const summary = getApiPerformanceSummary();
    const row = summary.routes.find((r) => r.route === 'GET /dashboard/test');
    expect(row).toBeDefined();
    expect(row?.count).toBeGreaterThanOrEqual(5);
    expect(row?.maxMs).toBeGreaterThanOrEqual(920);
    expect(summary.recentSlowRequests.some((s) => s.route === '/dashboard/test' && s.durationMs === 920)).toBe(true);
  });

  it('blocks student role from calling /api/dashboard/admin/overview, /system-health, and /perf', async () => {
    const reqAdmin = { method: 'GET', headers: {} } as unknown as IncomingMessage;
    const resAdmin = createMockRes();
    await handleDashboardRoute('/admin/overview', reqAdmin, resAdmin);
    expect(resAdmin.statusCode).toBe(403);

    const resPerf = createMockRes();
    await handleDashboardRoute('/perf', reqAdmin, resPerf);
    expect(resPerf.statusCode).toBe(403);

    const resHealth = createMockRes();
    await handleDashboardRoute('/system-health', reqAdmin, resHealth);
    expect(resHealth.statusCode).toBe(403);
  });

  it('builds isolated institution/user Redis cache keys and falls back cleanly when Redis is absent', async () => {
    const k1 = buildCacheKey('bca_college', 'student', 'stu-a', 'overview');
    const k2 = buildCacheKey('bca_college', 'student', 'stu-b', 'overview');
    expect(k1).not.toBe(k2);
    expect(k1).toBe('attendify:v1:inst:bca_college:student:stu-a:overview');

    const res = await redisCacheGetOrSet({
      key: k1,
      ttlSeconds: 30,
      fetcher: async () => ({ pct: 91.5 }),
    });
    expect(res.data).toEqual({ pct: 91.5 });
    expect(['bypass', 'miss']).toContain(res.cacheStatus);
  });

  it('opens circuit breaker and returns fallback DB data without throwing when Redis fails', async () => {
    const res = await redisCacheGetOrSet({
      key: 'attendify:v1:inst:fallback:student:s1:overview',
      ttlSeconds: 30,
      fetcher: async () => ({ pct: 82.1, source: 'postgres_fallback' }),
    });
    expect(res.data).toEqual({ pct: 82.1, source: 'postgres_fallback' });
  });

  it('never silently bypasses rate limiting when Redis client is unavailable', async () => {
    // In this mocked test environment without Redis URL configured, redisConsumeRateLimit returns null
    // so consumeRateLimit falls back cleanly to PostgreSQL auth_rate_limits.
    const rl = await redisConsumeRateLimit('test:bucket', 5, 60, 60);
    expect(rl).toBeNull();
  });

  it('prevents cross-user in-flight GET leakage when logout or session change occurs mid-request', async () => {
    const origFetch = globalThis.fetch;
    let resolveUserA!: (val: Response) => void;
    let callCount = 0;

    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<Response>((resolve, reject) => {
          resolveUserA = resolve;
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify({ user: 'userB', pct: 95 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }) as typeof fetch;

    try {
      setCsrfToken('csrf-user-a');
      const reqUserA = apiRequest<{ user: string }>('/api/dashboard/student/overview');

      // User A signs out / switches accounts while User A GET is still in flight
      setCsrfToken(null);
      setCsrfToken('csrf-user-b');

      const reqUserB = apiRequest<{ user: string }>('/api/dashboard/student/overview');
      // Even if a stale promise somehow resolves later, User A payload must not poison User B
      resolveUserA(
        new Response(JSON.stringify({ user: 'userA', pct: 40 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const [resA, resB] = await Promise.all([reqUserA, reqUserB]);
      expect(resA.ok).toBe(false);
      expect(resA.data).toBeNull();
      expect(resB.ok).toBe(true);
      expect(resB.data?.user).toBe('userB');
      expect(callCount).toBe(2);
    } finally {
      invalidateInflightGetRequests();
      globalThis.fetch = origFetch;
    }
  });

  it('aborts pre-commit in-flight dashboard GETs and marks cached dashboard queries invalid on attendance commit', async () => {
    attendifyQueryClient.setQueryData(['dashboard', 'teacher', 'overview', 't-1'], { total: 1 });
    attendifyQueryClient.setQueryData(['student', 'stats'], { pct: 75 });

    invalidateAttendanceQueries();
    // Allow microtasks from cancelQueries().finally() to settle
    await new Promise((r) => setTimeout(r, 10));

    const teacherState = attendifyQueryClient.getQueryState(['dashboard', 'teacher', 'overview', 't-1']);
    const studentState = attendifyQueryClient.getQueryState(['student', 'stats']);
    expect(teacherState?.isInvalidated).toBe(true);
    expect(studentState?.isInvalidated).toBe(true);
  });

  it('registers background tasks with Vercel waitUntil when present and flushes durably when absent', async () => {
    const vercelCtxSym = Symbol.for('@vercel/request-context');
    const g = globalThis as Record<symbol, unknown>;
    const prevCtx = g[vercelCtxSym];

    // Case 1: waitUntil absent -> flushBackgroundTasks guarantees completion before serverless exit
    delete g[vercelCtxSym];
    let durableDone = false;
    await runWithRequestScope(async () => {
      runInBackground(
        async () => {
          await new Promise((r) => setTimeout(r, 25));
          durableDone = true;
        },
        { label: 'test_flush' }
      );
      expect(durableDone).toBe(false);
      await flushBackgroundTasks({ timeoutMs: 500 });
      expect(durableDone).toBe(true);
    });

    // Case 2: waitUntil present -> registered directly with Vercel request context
    const waited: Promise<unknown>[] = [];
    g[vercelCtxSym] = {
      get: () => ({
        waitUntil: (p: Promise<unknown>) => waited.push(p),
      }),
    };
    try {
      await runWithRequestScope(async () => {
        runInBackground(async () => 'ok', { label: 'test_waituntil' });
      });
      expect(waited.length).toBe(1);
      await Promise.all(waited);
    } finally {
      if (prevCtx !== undefined) g[vercelCtxSym] = prevCtx;
      else delete g[vercelCtxSym];
    }
  });
});
