import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockDb,
  mockCfg,
  verifySignatureMock,
  publishJsonMock,
  mockSession,
  redisClaimMock,
} = vi.hoisted(() => ({
  mockDb: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
  mockCfg: {
    supabaseUrl: 'https://mock.supabase.co',
    supabaseSecretKey: 'mock-secret-key',
    appUrl: 'https://attendify-olive-eta.vercel.app',
    turnstileSecretKey: 'mock-turnstile-secret',
    qstashUrl: 'https://qstash.upstash.io',
    qstashToken: 'mock-qstash-token',
    qstashCurrentSigningKey: 'sig_current_test_key',
    qstashNextSigningKey: 'sig_next_test_key',
    firebaseProjectId: 'attendify-staging',
    firebaseClientEmail: 'fcm@attendify.iam.gserviceaccount.com',
    firebasePrivateKey: '',
    sentryDsn: '',
    betterstackHeartbeatUrl: 'https://uptime.betterstack.com/api/v1/heartbeat/test123',
    statusReport: {
      hasSupabaseUrl: true,
      hasSupabaseSecretKey: true,
      supabaseConfigured: true,
      redisConfigured: false,
      brevoConfigured: false,
      brevoSenderConfigured: false,
      turnstileConfigured: true,
      qstashConfigured: true,
      fcmConfigured: false,
      sentryConfigured: false,
      betterstackConfigured: true,
      explicitOtpSecret: true,
      explicitSessionSecret: true,
      explicitMfaKey: true,
    },
  },
  verifySignatureMock: vi.fn(),
  publishJsonMock: vi.fn(),
  mockSession: { current: null as Record<string, unknown> | null },
  redisClaimMock: vi.fn(),
}));

vi.mock('@upstash/qstash', () => ({
  Client: class {
    publishJSON = (...args: unknown[]) => publishJsonMock(...args);
  },
  Receiver: class {
    verify = (...args: unknown[]) => verifySignatureMock(...args);
  },
}));

vi.mock('../server/lib/env', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/env')>('../server/lib/env');
  return {
    ...actual,
    getServerConfig: () => ({
      ...actual.getServerConfig(),
      ...mockCfg,
    }),
    getServerDb: () => mockDb,
    getCachedInstitutionSettings: vi.fn().mockResolvedValue({ require_admin_mfa: true, daily_email_budget: 300 }),
  };
});

vi.mock('../server/lib/redis', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/redis')>('../server/lib/redis');
  return {
    ...actual,
    redisClaimTurnstileTokenOnce: (...args: unknown[]) => redisClaimMock(...args),
    redisIncrementDailyCounter: vi.fn().mockResolvedValue(1),
    redisAcquireCooldownLock: vi.fn().mockResolvedValue(false),
    pingRedisHealth: vi.fn().mockResolvedValue({
      configured: false,
      connected: false,
      pingMs: null,
      dbSize: null,
      circuitOpen: false,
      telemetry: { hits: 0, misses: 0, hitRatePct: 0, sets: 0, invalidations: 0, rateLimitOps: 0, errors: 0, bypassedByCircuit: 0, commandsEstimated: 0, lastLatencyMs: null },
    }),
  };
});

vi.mock('../server/services/sessions', async () => {
  const actual = await vi.importActual<typeof import('../server/services/sessions')>('../server/services/sessions');
  return {
    ...actual,
    getSessionFromRequest: () => Promise.resolve(mockSession.current),
  };
});

import { verifyTurnstileServer } from '../server/lib/http';
import { sanitizeSentryEvent } from '../server/lib/sentry';
import { sanitizeClientSentryEvent } from '../src/lib/sentry';
import { dispatchApiRequest } from '../server/router';
import { enqueueBackgroundJob, handleQstashCallback, runDailyMaintenanceTask, todayKolkataKey } from '../server/services/qstash';

function qb(resolved: unknown, onInsert?: (rows: unknown) => void, onUpdate?: (patch: unknown) => void) {
  const b: Record<string, unknown> = {
    select: () => b,
    insert: (rows: unknown) => {
      onInsert?.(rows);
      return b;
    },
    upsert: (rows: unknown) => {
      onInsert?.(rows);
      return b;
    },
    update: (patch: unknown) => {
      onUpdate?.(patch);
      return b;
    },
    delete: () => b,
    eq: () => b,
    neq: () => b,
    in: () => b,
    is: () => b,
    gt: () => b,
    lt: () => b,
    lte: () => b,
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
  const raw = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return Object.assign(Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []), {
    method,
    url,
    headers: { 'content-type': 'application/json', host: 'attendify-olive-eta.vercel.app', ...headers },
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
    end: vi.fn((c?: Buffer | string) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      sent = true;
    }),
  } as unknown as ServerResponse;
  return {
    res,
    read: () => {
      const text = Buffer.concat(chunks).toString('utf8');
      return { status: res.statusCode, json: text ? JSON.parse(text) : {} };
    },
  };
}

describe('Phase 2 Production Integrations: QStash, Better Stack, FCM, Turnstile & Sentry', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSession.current = null;
    redisClaimMock.mockResolvedValue(true);
    mockCfg.turnstileSecretKey = 'mock-turnstile-secret';
    mockCfg.betterstackHeartbeatUrl = 'https://uptime.betterstack.com/api/v1/heartbeat/test123';
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('rejects unsigned or invalid QStash callbacks with 401 and deduplicates completed jobs', async () => {
    // 1. Missing Upstash-Signature header -> 401
    const rMissing = makeRes();
    await handleQstashCallback(makeReq('POST', '/api/jobs/qstash', { jobType: 'daily_maintenance' }), rMissing.res);
    expect(rMissing.read().status).toBe(401);

    // 2. Invalid Upstash-Signature -> 401
    verifySignatureMock.mockResolvedValueOnce(false);
    const rBadSig = makeRes();
    await handleQstashCallback(
      makeReq('POST', '/api/jobs/qstash', { jobType: 'daily_maintenance' }, { 'upstash-signature': 'tampered' }),
      rBadSig.res
    );
    expect(rBadSig.read().status).toBe(401);

    // 3. Valid signature + already completed idempotency key -> skips safely
    verifySignatureMock.mockResolvedValueOnce(true);
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'background_job_executions') {
        return qb({ data: { id: 'exec-1', status: 'completed' }, error: null });
      }
      return qb({ data: null, error: null });
    });

    const rDup = makeRes();
    await handleQstashCallback(
      makeReq(
        'POST',
        '/api/jobs/qstash',
        { jobType: 'attendance_submitted_batch', idempotencyKey: 'job-dup-1' },
        { 'upstash-signature': 'valid-sig', 'upstash-message-id': 'msg-1' }
      ),
      rDup.res
    );
    expect(rDup.read().status).toBe(200);
    expect(rDup.read().json.idempotentSkip).toBe(true);
  });

  it('keeps transactional outbox durable when QStash publish fails cleanly without throwing', async () => {
    const updatedOutbox: unknown[] = [];
    mockDb.from.mockImplementation(() => qb({ data: { id: 'outbox-1' }, error: null }, undefined, (p) => updatedOutbox.push(p)));
    publishJsonMock.mockRejectedValueOnce(new Error('QStash 503 Unavailable'));

    const res = await enqueueBackgroundJob({
      jobType: 'attendance_submitted_batch',
      idempotencyKey: `outbox-fallback-${Date.now()}`,
      payload: { userIds: ['u1'], title: 'Attendance', body: 'Updated' },
    });

    expect(res.queued).toBe(false);
    expect(res.fallbackPending).toBe(true);
    expect(res.outboxId).toBe('outbox-1');
    expect(updatedOutbox.some((u) => JSON.stringify(u).includes('QStash 503 Unavailable'))).toBe(true);
  });

  it('pings Better Stack heartbeat ONLY after daily maintenance succeeds and skips heartbeat on failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    // 1. Failure inside maintenance -> heartbeat MUST NOT fire
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'system_maintenance_runs') return qb({ data: { id: 'maint-fail' }, error: null });
      if (table === 'auth_sessions') throw new Error('Simulated DB connection drop');
      return qb({ data: null, error: null });
    });

    await expect(runDailyMaintenanceTask('qstash_schedule')).rejects.toThrow('Simulated DB connection drop');
    expect(fetchMock).not.toHaveBeenCalled();

    // 2. Clean maintenance completion -> heartbeat MUST fire
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'system_maintenance_runs') return qb({ data: { id: 'maint-ok' }, error: null });
      if (table === 'institution_settings') return qb({ data: { min_attendance_percentage: 75 }, error: null });
      return qb({ data: [], error: null });
    });

    const okRes = await runDailyMaintenanceTask('qstash_schedule');
    expect(okRes.heartbeatSent).toBe(true);
    expect(okRes.heartbeatStatus).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('uptime.betterstack.com');
  });

  it('validates Turnstile tokens strictly, enforces action & hostname, and blocks token reuse', async () => {
    // 1. Missing token -> 400 failed
    const missing = await verifyTurnstileServer('', makeReq('POST', '/api/auth/login'), { expectedAction: 'login' });
    expect(missing.verified).toBe(false);

    // 2. Reused token blocked immediately via Redis NX replay claim
    redisClaimMock.mockResolvedValueOnce(false);
    const reused = await verifyTurnstileServer('valid-length-token-123456', makeReq('POST', '/api/auth/login'), { expectedAction: 'login' });
    expect(reused.verified).toBe(false);
    expect(reused.error).toMatch(/already used/i);

    // 3. Wrong action rejected even if siteverify success=true
    redisClaimMock.mockResolvedValueOnce(true);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, action: 'register_start', hostname: 'attendify-olive-eta.vercel.app' }), { status: 200 })
    ) as typeof fetch;
    const wrongAct = await verifyTurnstileServer('fresh-token-1234567890', makeReq('POST', '/api/auth/login'), { expectedAction: 'login' });
    expect(wrongAct.verified).toBe(false);

    // 4. Valid token, action, and hostname passes cleanly
    redisClaimMock.mockResolvedValueOnce(true);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, action: 'login', hostname: 'attendify-olive-eta.vercel.app' }), { status: 200 })
    ) as typeof fetch;
    const good = await verifyTurnstileServer('fresh-token-9876543210', makeReq('POST', '/api/auth/login'), { expectedAction: 'login' });
    expect(good.verified).toBe(true);
  });

  it('binds FCM device registration strictly to authenticated userId and enforces CSRF', async () => {
    mockSession.current = {
      sessionId: 's1',
      userId: 'user-owner-1',
      email: 'student@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'csrf-owner',
      deviceHash: 'dev',
      createdAt: new Date().toISOString(),
    };

    // Missing CSRF -> 403
    const rNoCsrf = makeRes();
    await dispatchApiRequest(
      '/api/notifications/devices/register',
      makeReq('POST', '/api/notifications/devices/register', { token: 'A'.repeat(48) }),
      rNoCsrf.res
    );
    expect(rNoCsrf.read().status).toBe(403);

    // Valid CSRF writes with user_id = session.userId
    const insertedRows: Array<Record<string, unknown>> = [];
    mockDb.from.mockImplementation(() => qb({ data: null, error: null }, (row) => insertedRows.push(row as Record<string, unknown>)));

    const rOk = makeRes();
    await dispatchApiRequest(
      '/api/notifications/devices/register',
      makeReq(
        'POST',
        '/api/notifications/devices/register',
        { token: 'FcmToken'.repeat(8), platform: 'android_pwa' },
        { 'x-attendify-csrf': 'csrf-owner' }
      ),
      rOk.res
    );
    expect(rOk.read().status).toBe(200);
    expect(insertedRows[0]?.user_id).toBe('user-owner-1');
  });

  it('scrubs secrets, cookies, OTPs, emails, and student attendance PII from server & client Sentry events', () => {
    const dirty = {
      message: 'Failed auth for rahul.patil@college.edu',
      user: { id: 'u1', email: 'rahul@college.edu' },
      request: {
        cookies: { attendify_sid: 'secret-cookie' },
        headers: { authorization: 'Bearer topsecretjwt', 'x-attendify-csrf': 'csrf123' },
        data: { password: 'MySecretPassword!123', otp: '654321' },
      },
      extra: {
        prnNumber: 'PRN2026001',
        rollNumber: 'BCA404',
        attendancePct: 72.5,
      },
    };

    const serverClean = sanitizeSentryEvent(structuredClone(dirty));
    expect(serverClean.user).toBeUndefined();
    expect(JSON.stringify(serverClean)).not.toContain('secret-cookie');
    expect(JSON.stringify(serverClean)).not.toContain('topsecretjwt');
    expect(JSON.stringify(serverClean)).not.toContain('rahul.patil@college.edu');
    expect(JSON.stringify(serverClean)).not.toContain('PRN2026001');
    expect(JSON.stringify(serverClean)).not.toContain('MySecretPassword');

    const clientClean = sanitizeClientSentryEvent(structuredClone(dirty));
    expect(clientClean.user).toBeUndefined();
    expect(JSON.stringify(clientClean)).not.toContain('rahul.patil@college.edu');
    expect(JSON.stringify(clientClean)).not.toContain('PRN2026001');
  });

  it('derives distinct deterministic Asia/Kolkata daily_maintenance keys across UTC 18:30 rollovers and recovers stale >5m worker locks', async () => {
    const day1 = new Date('2026-12-16T18:31:00Z'); // 2026-12-17 00:01 IST
    const day2 = new Date('2026-12-17T18:31:00Z'); // 2026-12-18 00:01 IST
    expect(todayKolkataKey(day1)).toBe('2026-12-17');
    expect(todayKolkataKey(day2)).toBe('2026-12-18');
    expect(todayKolkataKey(day1)).not.toBe(todayKolkataKey(day2));

    // Stale >5m processing record must recover and complete
    verifySignatureMock.mockResolvedValue(true);
    const execUpdates: Array<Record<string, unknown>> = [];
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'background_job_executions') {
        return qb(
          {
            data: {
              id: 'exec-stale-1',
              status: 'processing',
              started_at: new Date(Date.now() - 400_000).toISOString(),
            },
            error: null,
          },
          undefined,
          (patch) => execUpdates.push(patch as Record<string, unknown>)
        );
      }
      if (table === 'system_maintenance_runs') return qb({ data: { id: 'maint-rec' }, error: null });
      if (table === 'institution_settings') return qb({ data: { min_attendance_percentage: 75 }, error: null });
      return qb({ data: [], error: null });
    });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 })) as typeof fetch;

    const r = makeRes();
    await handleQstashCallback(
      makeReq(
        'POST',
        '/api/jobs/qstash',
        { jobType: 'daily_maintenance', idempotencyKey: 'static-should-not-block' },
        { 'upstash-signature': 'sig', 'upstash-message-id': 'msg_stale_rec' }
      ),
      r.res
    );

    const out = r.read();
    expect(out.status).toBe(200);
    expect(out.json.idempotentSkip).toBeUndefined();
    expect(execUpdates.some((u) => u.status === 'completed')).toBe(true);
  });

  it('rejects spoofed Host headers in Turnstile and restricts /api/health?probe=1 to verified AAL2 admins', async () => {
    // 1. Spoofed Host header + non-allowed hostname must be rejected
    redisClaimMock.mockResolvedValueOnce(true);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, action: 'login', hostname: 'evil-attendify.vercel.app' }), { status: 200 })
    ) as typeof fetch;
    const spoofed = await verifyTurnstileServer(
      'fresh-token-spoof-check-123',
      makeReq('POST', '/api/auth/login', undefined, { host: 'evil-attendify.vercel.app' }),
      { expectedAction: 'login' }
    );
    expect(spoofed.verified).toBe(false);
    expect(spoofed.error).toMatch(/hostname mismatch/i);

    // 2. Unauthenticated /api/health stays minimal 200, while ?probe=1 returns 403
    mockSession.current = null;
    const rPlain = makeRes();
    await dispatchApiRequest('/api/health', makeReq('GET', '/api/health'), rPlain.res);
    const plain = rPlain.read();
    expect(plain.status).toBe(200);
    expect(plain.json.config).toBeUndefined();

    const rProbeUnauth = makeRes();
    await dispatchApiRequest('/api/health?probe=1', makeReq('GET', '/api/health?probe=1'), rProbeUnauth.res);
    expect(rProbeUnauth.read().status).toBe(403);

    // 3. AAL1 student on ?probe=1 -> 403
    mockSession.current = {
      sessionId: 's-stu',
      userId: 'stu-1',
      email: 's@college.edu',
      role: 'student',
      profileStatus: 'active',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'c',
      deviceHash: 'd',
      createdAt: new Date().toISOString(),
    };
    const rProbeStu = makeRes();
    await dispatchApiRequest('/api/health?probe=1', makeReq('GET', '/api/health?probe=1'), rProbeStu.res);
    expect(rProbeStu.read().status).toBe(403);

    // 4. Verified AAL2 admin on ?probe=1 -> 200 with dependency report
    mockSession.current = {
      sessionId: 's-adm',
      userId: 'adm-1',
      email: 'admin@college.edu',
      role: 'admin',
      profileStatus: 'active',
      aalLevel: 'aal2',
      hasVerifiedMfa: true,
      isRestricted: false,
      pendingChallengeId: null,
      csrfToken: 'c',
      deviceHash: 'd',
      createdAt: new Date().toISOString(),
    };
    mockDb.from.mockImplementation(() => qb({ data: { id: 'settings-1' }, error: null }));
    const rProbeAdm = makeRes();
    await dispatchApiRequest('/api/health?probe=1', makeReq('GET', '/api/health?probe=1'), rProbeAdm.res);
    expect(rProbeAdm.read().status).toBe(200);
    expect(rProbeAdm.read().json.databaseOk).toBe(true);
  });
});
