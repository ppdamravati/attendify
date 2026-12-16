import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockDb, redisGetMock, redisSetMock, redisDelMock } = vi.hoisted(() => ({
  mockDb: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
  redisGetMock: vi.fn(),
  redisSetMock: vi.fn(),
  redisDelMock: vi.fn(),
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
  };
});

vi.mock('../server/lib/redis', async () => {
  const actual = await vi.importActual<typeof import('../server/lib/redis')>('../server/lib/redis');
  return {
    ...actual,
    redisGetJson: (...args: unknown[]) => redisGetMock(...args),
    redisSetJson: (...args: unknown[]) => redisSetMock(...args),
    redisDeleteKeys: (...args: unknown[]) => redisDelMock(...args),
  };
});

import { getSessionFromRequest, revokeCurrentSession, revokeUserSessions } from '../server/services/sessions';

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

function makeReq(method: string, url: string, headers: Record<string, string> = {}): IncomingMessage {
  return Object.assign(Readable.from([]), {
    method,
    url,
    headers,
    socket: { remoteAddress: '127.0.0.1' },
  }) as unknown as IncomingMessage;
}

describe('Server Session Expiry, Suspension & Cache Revocation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.rpc.mockResolvedValue({ data: 1, error: null });
    redisGetMock.mockResolvedValue(null);
    redisSetMock.mockResolvedValue(undefined);
    redisDelMock.mockResolvedValue(undefined);
  });

  it('enforces server-side idle expiry, absolute expiry, and instant suspension revocation', async () => {
    const rawToken = 'opaque-session-token-1234567890';
    const cookieHeader = `attendify_sid=${rawToken}`;
    const revokedReasons: string[] = [];

    // 1. Expired idleExpiresAtMs in Redis cache -> falls back to DB -> revokes expired DB row and returns null
    redisGetMock.mockResolvedValueOnce({
      context: {
        sessionId: 'sess-idle-exp',
        userId: 'usr-1',
        email: 'u@college.edu',
        role: 'student',
        profileStatus: 'active',
        aalLevel: 'aal1',
        hasVerifiedMfa: false,
        isRestricted: false,
        pendingChallengeId: null,
        csrfToken: 'csrf',
        deviceHash: 'dev',
        createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      },
      idleExpiresAtMs: Date.now() - 5000,
      absoluteExpiresAtMs: Date.now() + 86_400_000,
    });
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'auth_sessions') {
        return {
          ...qb({
            data: {
              id: 'sess-idle-exp',
              user_id: 'usr-1',
              revoked_at: null,
              idle_expires_at: new Date(Date.now() - 5000).toISOString(),
              absolute_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
              profile: { id: 'usr-1', email: 'u@college.edu', role: 'student', status: 'active' },
            },
            error: null,
          }),
          update: (patch: { revoked_reason?: string }) => {
            if (patch?.revoked_reason) revokedReasons.push(patch.revoked_reason);
            return qb({ data: null, error: null });
          },
        };
      }
      return qb({ data: null, error: null });
    });

    const idleCtx = await getSessionFromRequest(makeReq('GET', '/api/auth/session', { cookie: cookieHeader }));
    expect(idleCtx).toBeNull();
    expect(revokedReasons).toContain('Expired');

    // 2. Expired absolute_expires_at in DB lookup -> returns null and marks Expired
    revokedReasons.length = 0;
    redisGetMock.mockResolvedValueOnce(null);
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'auth_sessions') {
        return {
          ...qb({
            data: {
              id: 'sess-abs-exp',
              user_id: 'usr-1',
              aal_level: 'aal1',
              is_restricted: false,
              pending_challenge_id: null,
              csrf_token: 'csrf',
              device_hash: 'dev',
              created_at: new Date().toISOString(),
              revoked_at: null,
              idle_expires_at: new Date(Date.now() + 3600_000).toISOString(),
              absolute_expires_at: new Date(Date.now() - 1000).toISOString(),
              profile: { id: 'usr-1', email: 'u@college.edu', role: 'student', status: 'active' },
            },
            error: null,
          }),
          update: (patch: { revoked_reason?: string }) => {
            if (patch?.revoked_reason) revokedReasons.push(patch.revoked_reason);
            return qb({ data: null, error: null });
          },
        };
      }
      return qb({ data: null, error: null });
    });

    const absCtx = await getSessionFromRequest(makeReq('GET', '/api/auth/session', { cookie: cookieHeader }));
    expect(absCtx).toBeNull();
    expect(revokedReasons).toContain('Expired');

    // 3. Suspended account -> immediately revokes DB session & returns null
    revokedReasons.length = 0;
    redisGetMock.mockResolvedValueOnce(null);
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'auth_sessions') {
        return {
          ...qb({
            data: {
              id: 'sess-susp',
              user_id: 'usr-susp',
              aal_level: 'aal1',
              is_restricted: false,
              pending_challenge_id: null,
              csrf_token: 'csrf',
              device_hash: 'dev',
              created_at: new Date().toISOString(),
              revoked_at: null,
              idle_expires_at: new Date(Date.now() + 3600_000).toISOString(),
              absolute_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
              profile: { id: 'usr-susp', email: 's@college.edu', role: 'student', status: 'suspended' },
            },
            error: null,
          }),
          update: (patch: { revoked_reason?: string }) => {
            if (patch?.revoked_reason) revokedReasons.push(patch.revoked_reason);
            return qb({ data: null, error: null });
          },
        };
      }
      return qb({ data: null, error: null });
    });

    const suspCtx = await getSessionFromRequest(makeReq('GET', '/api/auth/session', { cookie: cookieHeader }));
    expect(suspCtx).toBeNull();
    expect(revokedReasons).toContain('Account suspended/disabled');

    // 4. Explicit revocation helpers clear DB & Redis keys
    mockDb.from.mockImplementation((table: string) => {
      if (table === 'auth_sessions') {
        return qb({ data: [{ token_hash: 'hash-1' }], error: null });
      }
      return qb({ data: null, error: null });
    });
    await revokeCurrentSession(
      makeReq('POST', '/api/auth/logout', { cookie: cookieHeader }),
      { setHeader: vi.fn() } as unknown as ServerResponse
    );
    await revokeUserSessions('usr-susp', null, 'Admin suspended user');
    expect(redisDelMock).toHaveBeenCalled();
  });
});
