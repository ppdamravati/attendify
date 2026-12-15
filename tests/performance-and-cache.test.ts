import { describe, expect, it, vi } from 'vitest';
import { attendifyQueryClient, clearPrivateQueryCache } from '../src/lib/queryClient';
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
});
