import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Row {
  [key: string]: unknown;
}

interface DbStore {
  settings: Row;
  profiles: Row[];
  students: Row[];
  teachers: Row[];
  authSessions: Row[];
  nativeAuthCodes: Row[];
  nativeRefreshTokens: Row[];
  trustedDevices: Row[];
  qrTokens: Row[];
  qrCheckins: Row[];
  attempts: Row[];
  auditLogs: Row[];
  deviceRequests: Row[];
  rateLimits: Row[];
}

let store: DbStore;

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
    headers,
  };
}

function makeReq(
  method: string,
  body?: Record<string, unknown>,
  opts?: { bearerToken?: string; cookieSid?: string; csrfToken?: string; url?: string }
): IncomingMessage {
  const req = Readable.from(body ? [JSON.stringify(body)] : []) as unknown as IncomingMessage;
  req.method = method;
  if (opts?.url) req.url = opts.url;
  req.headers = {
    'content-type': 'application/json',
    'user-agent': 'AttendifyAndroid/2.0 (Android 16)',
    ...(opts?.bearerToken ? { authorization: `Bearer ${opts.bearerToken}` } : {}),
    ...(opts?.cookieSid ? { cookie: `attendify_sid=${encodeURIComponent(opts.cookieSid)}` } : {}),
    ...(opts?.csrfToken ? { 'x-attendify-csrf': opts.csrfToken } : {}),
  };
  req.socket = { remoteAddress: '10.0.0.10' } as IncomingMessage['socket'];
  return req;
}

function getTable(tableName: string): Row[] {
  switch (tableName) {
    case 'institution_settings':
      return [store.settings];
    case 'profiles':
      return store.profiles;
    case 'students':
      return store.students;
    case 'teachers':
      return store.teachers;
    case 'auth_sessions':
      return store.authSessions;
    case 'native_auth_codes':
      return store.nativeAuthCodes;
    case 'native_refresh_tokens':
      return store.nativeRefreshTokens;
    case 'trusted_devices':
      return store.trustedDevices;
    case 'qr_attendance_tokens':
      return store.qrTokens;
    case 'qr_checkins':
      return store.qrCheckins;
    case 'presence_guard_attempts':
      return store.attempts;
    case 'security_audit_logs':
      return store.auditLogs;
    case 'attendance_device_requests':
      return store.deviceRequests;
    case 'auth_rate_limits':
      return store.rateLimits;
    default:
      return [];
  }
}

function createQueryBuilder(tableName: string) {
  let op: 'select' | 'insert' | 'update' = 'select';
  let payload: unknown = null;
  let headOnly = false;
  const filters: Array<(r: Row) => boolean> = [];

  const exec = (): { data: unknown; error: null | { message: string; code?: string }; count?: number } => {
    const table = getTable(tableName);

    if (op === 'insert') {
      const items = Array.isArray(payload) ? (payload as Row[]) : [payload as Row];
      if (tableName === 'qr_checkins') {
        for (const item of items) {
          if (table.some((r) => r.qr_token_id === item.qr_token_id && r.student_id === item.student_id)) {
            return { data: null, error: { message: 'duplicate key', code: '23505' } };
          }
        }
      }
      const inserted = items.map((it) => ({ id: it.id ?? crypto.randomUUID(), created_at: new Date().toISOString(), ...it }));
      table.push(...inserted);
      return { data: inserted, error: null };
    }

    if (op === 'update') {
      const matched = table.filter((r) => filters.every((f) => f(r)));
      for (const row of matched) {
        Object.assign(row, payload as Row);
      }
      return { data: matched, error: null };
    }

    const rows = table.filter((r) => filters.every((f) => f(r))).map((row) => {
      const clone = { ...row };
      if (tableName === 'auth_sessions') {
        const prof = store.profiles.find((p) => p.id === clone.user_id) ?? null;
        clone.profile = prof
          ? { ...prof, mfa_totp_factors: clone.user_id === 'admin-1' ? [{ verified_at: '2026-01-01T00:00:00Z' }] : [] }
          : null;
      }
      if (tableName === 'profiles') {
        clone.mfa_totp_factors = clone.id === 'admin-1' ? [{ verified_at: '2026-01-01T00:00:00Z' }] : [];
      }
      if (tableName === 'qr_attendance_tokens') {
        clone.subject = { id: 'sub-1', code: 'BCA201', name: 'Data Structures' };
        clone.teacher = { id: 't-1', profile: { full_name: 'Prof. Kulkarni' } };
        clone.time_slot = { id: 'slot-1', label: 'Slot 1 (09:00 - 10:00)' };
      }
      return clone;
    });

    if (headOnly) {
      return { data: null, error: null, count: rows.length };
    }
    return { data: rows, error: null };
  };

  const builder: Record<string, unknown> = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.head) headOnly = true;
      return builder;
    },
    insert(data: unknown) {
      op = 'insert';
      payload = data;
      return builder;
    },
    update(data: unknown) {
      op = 'update';
      payload = data;
      return builder;
    },
    upsert(data: unknown) {
      op = 'insert';
      payload = data;
      return builder;
    },
    eq(col: string, val: unknown) {
      filters.push((r) => r[col] === val);
      return builder;
    },
    neq(col: string, val: unknown) {
      filters.push((r) => r[col] !== val);
      return builder;
    },
    in(col: string, vals: unknown[]) {
      filters.push((r) => vals.includes(r[col]));
      return builder;
    },
    is(col: string, val: unknown) {
      filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
      return builder;
    },
    gt(col: string, val: unknown) {
      filters.push((r) => String(r[col] ?? '') > String(val));
      return builder;
    },
    gte(col: string, val: unknown) {
      filters.push((r) => String(r[col] ?? '') >= String(val));
      return builder;
    },
    order() {
      return builder;
    },
    limit() {
      return builder;
    },
    maybeSingle() {
      const res = exec();
      if (res.error) return Promise.resolve({ data: null, error: res.error });
      const arr = res.data as Row[];
      return Promise.resolve({ data: arr[0] ?? null, error: null });
    },
    single() {
      const res = exec();
      if (res.error) return Promise.resolve({ data: null, error: res.error });
      const arr = res.data as Row[];
      return Promise.resolve({ data: arr[0] ?? null, error: arr[0] ? null : { message: 'Not found' } });
    },
    then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
      return Promise.resolve(exec()).then(onFulfilled, onRejected);
    },
  };

  return builder;
}

describe('Attendify Android Phase 2 Security Suite (PKCE, Keystore, PresenceGuard)', () => {
  beforeEach(() => {
    vi.resetModules();

    store = {
      settings: {
        id: 'inst-1',
        enable_presence_guard: true,
        campus_name: 'HVPM Campus',
        campus_latitude: 20.9374,
        campus_longitude: 77.7796,
        campus_radius_meters: 100,
        geofencing_enabled: true,
        max_location_accuracy_meters: 100,
        approved_attendance_devices_limit: 1,
        live_attendance_session_minutes: 2,
        require_admin_mfa: true,
        auth_session_idle_minutes: 120,
        auth_session_max_hours: 24,
      },
      profiles: [
        { id: 'stu-user-1', email: 'student1@college.edu', full_name: 'Student One', role: 'student', status: 'active' },
        { id: 'stu-user-2', email: 'student2@college.edu', full_name: 'Student Two', role: 'student', status: 'active' },
        { id: 'admin-1', email: 'admin@college.edu', full_name: 'Admin', role: 'admin', status: 'active' },
      ],
      students: [
        {
          id: 'student-1',
          profile_id: 'stu-user-1',
          full_name: 'Student One',
          roll_number: '101',
          division_id: 'div-a',
          batch_id: null,
          semester_id: 'sem-1',
          academic_year_id: 'ay-1',
          verification_status: 'verified',
          is_active: true,
        },
        {
          id: 'student-2',
          profile_id: 'stu-user-2',
          full_name: 'Student Two',
          roll_number: '102',
          division_id: 'div-a',
          batch_id: null,
          semester_id: 'sem-1',
          academic_year_id: 'ay-1',
          verification_status: 'verified',
          is_active: true,
        },
      ],
      teachers: [],
      authSessions: [],
      nativeAuthCodes: [],
      nativeRefreshTokens: [],
      trustedDevices: [],
      qrTokens: [
        {
          id: 'qr-live-1',
          teacher_id: 't-1',
          subject_id: 'sub-1',
          division_id: 'div-a',
          batch_id: null,
          academic_year_id: 'ay-1',
          semester_id: 'sem-1',
          session_date: '2026-12-17',
          time_slot_id: 'slot-1',
          lecture_type: 'Theory',
          session_mode: 'presence_guard',
          rotation_seconds: 5,
          qr_secret_salt: 'test-salt-abcdef123456',
          is_active: true,
          finalized_session_id: null,
          started_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 120_000).toISOString(),
          campus_snapshot: {
            enable_presence_guard: true,
            campus_name: 'HVPM Campus',
            latitude: 20.9374,
            longitude: 77.7796,
            radius_meters: 100,
            geofencing_enabled: true,
            max_accuracy_meters: 100,
            rotation_seconds: 5,
          },
        },
      ],
      qrCheckins: [],
      attempts: [],
      auditLogs: [],
      deviceRequests: [],
      rateLimits: [],
    };

    const mockDb = {
      from: (tableName: string) => createQueryBuilder(tableName),
      rpc: (fnName: string, args: { p_user_id?: string; p_reason?: string }) => {
        if (fnName === 'revoke_user_auth_sessions' && args.p_user_id) {
          const now = new Date().toISOString();
          let n = 0;
          for (const s of store.authSessions) {
            if (s.user_id === args.p_user_id && !s.revoked_at) {
              s.revoked_at = now;
              s.revoked_reason = args.p_reason;
              n += 1;
            }
          }
          return Promise.resolve({ data: n, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
    };

    vi.doMock('../server/lib/env', () => ({
      getServerConfig: () => ({
        supabaseUrl: 'https://mock.supabase.co',
        supabaseSecretKey: 'mock-secret-key',
        otpHmacSecret: 'otp-secret-123456789012345678901234567890',
        sessionSecret: 'sess-secret-123456789012345678901234567890',
        qrSigningSecret: 'qr-secret-123456789012345678901234567890',
        mfaEncryptionKey: Buffer.alloc(32, 7),
        disablePresenceGuard: false,
        statusReport: { supabaseConfigured: true, fcmConfigured: false },
      }),
      getServerDb: () => mockDb,
      getCachedInstitutionSettings: async () => store.settings,
    }));

    vi.doMock('../server/lib/redis', () => ({
      getRedisKeyPrefix: () => 'test',
      buildCacheKey: (...p: string[]) => p.join(':'),
      CACHE_TTL: { DASHBOARD_SUMMARY: 30 },
      getInstitutionSettingsWithRedis: async () => store.settings,
      redisDeleteKeys: async () => 0,
      redisGetJson: async () => null,
      redisSetJson: async () => true,
      redisPeekRateBuckets: async () => ({}),
      redisConsumeRateLimit: async () => ({ allowed: true, attemptCount: 1, retryAfterSeconds: 0 }),
      invalidateAttendanceMutationCaches: async () => undefined,
    }));
  });

  it('enforces PKCE authorization code flow, redirect validation, MFA gating, replay detection, refresh rotation & logout revocation', async () => {
    const { hashToken } = await import('../server/lib/crypto');
    const { computePkceS256Challenge } = await import('../server/services/nativeAuth');
    const { dispatchApiRequest } = await import('../server/router');

    // Seed an active web cookie session for Student 1 & an un-MFA'd AAL1 admin session
    const webRawSid = 'web_sid_token_12345678901234567890';
    const webCsrf = 'csrf_web_1234567890';
    store.authSessions.push({
      id: 'sess-web-1',
      user_id: 'stu-user-1',
      token_hash: hashToken(webRawSid),
      csrf_token: webCsrf,
      device_hash: 'dev-1',
      auth_channel: 'web_cookie',
      aal_level: 'aal1',
      is_restricted: false,
      last_activity_at: new Date().toISOString(),
      idle_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 7200_000).toISOString(),
      revoked_at: null,
    });

    const adminSid = 'admin_aal1_sid_1234567890123456';
    const adminCsrf = 'csrf_admin_1234';
    store.authSessions.push({
      id: 'sess-admin-1',
      user_id: 'admin-1',
      token_hash: hashToken(adminSid),
      csrf_token: adminCsrf,
      device_hash: 'dev-admin',
      auth_channel: 'web_cookie',
      aal_level: 'aal1',
      is_restricted: false,
      last_activity_at: new Date().toISOString(),
      idle_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 7200_000).toISOString(),
      revoked_at: null,
    });

    const verifier = 'v'.repeat(48);
    const challenge = computePkceS256Challenge(verifier);

    // 1. Rejects untrusted redirect URI
    const badRedir = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/authorize',
      makeReq(
        'POST',
        {
          clientId: 'attendify_android',
          redirectUri: 'https://evil.example/callback',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state_token_12345678',
        },
        { cookieSid: webRawSid, csrfToken: webCsrf }
      ),
      badRedir.res
    );
    expect(badRedir.status()).toBe(400);

    // 2. Rejects Admin without verified AAL2 MFA
    const adminNoMfa = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/authorize',
      makeReq(
        'POST',
        {
          clientId: 'attendify_android',
          redirectUri: 'com.attendify.app://auth/callback',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state_token_12345678',
        },
        { cookieSid: adminSid, csrfToken: adminCsrf }
      ),
      adminNoMfa.res
    );
    expect(adminNoMfa.status()).toBe(403);

    // 3. Rejects web cookie token presented as Authorization: Bearer (channel separation!)
    const channelSpoof = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/active',
      makeReq('GET', undefined, { bearerToken: webRawSid }),
      channelSpoof.res
    );
    expect(channelSpoof.status()).toBe(401);

    // 4. Issues valid single-use PKCE authorization code
    const authRes = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/authorize',
      makeReq(
        'POST',
        {
          clientId: 'attendify_android',
          redirectUri: 'com.attendify.app://auth/callback',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state_token_12345678',
        },
        { cookieSid: webRawSid, csrfToken: webCsrf }
      ),
      authRes.res
    );
    expect(authRes.status()).toBe(200);
    const redirectUrl = new URL(String(authRes.json().redirectUrl));
    const code = redirectUrl.searchParams.get('code')!;
    expect(code.length).toBeGreaterThan(24);

    // 5. Wrong PKCE verifier rejected (401) without issuing session
    const wrongVer = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'authorization_code',
        code,
        codeVerifier: 'w'.repeat(48),
        redirectUri: 'com.attendify.app://auth/callback',
        clientId: 'attendify_android',
      }),
      wrongVer.res
    );
    expect(wrongVer.status()).toBe(401);

    // 6. Replaying already-consumed code triggers session revocation
    const replayRes = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'authorization_code',
        code,
        codeVerifier: verifier,
        redirectUri: 'com.attendify.app://auth/callback',
        clientId: 'attendify_android',
      }),
      replayRes.res
    );
    expect(replayRes.status()).toBe(401);
    expect(store.auditLogs.some((l) => l.event_type === 'NATIVE_AUTH_CODE_REPLAY_DETECTED')).toBe(true);

    // 7. Re-issue fresh code and verify clean PKCE exchange + refresh token rotation + theft reuse detection
    store.authSessions[0].revoked_at = null;
    const authRes2 = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/authorize',
      makeReq(
        'POST',
        {
          clientId: 'attendify_android',
          redirectUri: 'com.attendify.app://auth/callback',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state_token_87654321',
        },
        { cookieSid: webRawSid, csrfToken: webCsrf }
      ),
      authRes2.res
    );
    const code2 = new URL(String(authRes2.json().redirectUrl)).searchParams.get('code')!;

    const tokRes = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'authorization_code',
        code: code2,
        codeVerifier: verifier,
        redirectUri: 'com.attendify.app://auth/callback',
        clientId: 'attendify_android',
        keystoreKeyId: 'aks1_device_key_A',
      }),
      tokRes.res
    );
    expect(tokRes.status()).toBe(200);
    const tokJson = tokRes.json();
    const access1 = String(tokJson.accessToken);
    const refresh1 = String(tokJson.refreshToken);
    const csrf1 = String(tokJson.csrfToken);

    // Native Bearer token cannot call /native/authorize (web cookie session only)
    const bearerAuthorize = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/authorize',
      makeReq(
        'POST',
        {
          clientId: 'attendify_android',
          redirectUri: 'com.attendify.app://auth/callback',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state_token_99999999',
        },
        { bearerToken: access1, csrfToken: csrf1 }
      ),
      bearerAuthorize.res
    );
    expect(bearerAuthorize.status()).toBe(403);

    // Refresh token rotation succeeds once
    const rot1 = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'refresh_token',
        refreshToken: refresh1,
        keystoreKeyId: 'aks1_device_key_A',
      }),
      rot1.res
    );
    expect(rot1.status()).toBe(200);
    const refresh2 = String(rot1.json().refreshToken);
    const access2 = String(rot1.json().accessToken);
    const csrf2 = String(rot1.json().csrfToken);
    expect(refresh2).not.toBe(refresh1);

    // Reuse of OLD rotated refresh1 detects theft and revokes family!
    const theftRes = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'refresh_token',
        refreshToken: refresh1,
        keystoreKeyId: 'aks1_device_key_A',
      }),
      theftRes.res
    );
    expect(theftRes.status()).toBe(401);
    expect(store.auditLogs.some((l) => l.event_type === 'NATIVE_REFRESH_REUSE_REVOKED')).toBe(true);

    // refresh2 is now revoked too because whole family was invalidated!
    const afterTheftRes = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'refresh_token',
        refreshToken: refresh2,
      }),
      afterTheftRes.res
    );
    expect(afterTheftRes.status()).toBe(401);

    // Logout revocation clears session cleanly
    const logoutRes = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/revoke',
      makeReq('POST', { refreshToken: refresh2 }, { bearerToken: access2, csrfToken: csrf2 }),
      logoutRes.res
    );
    expect(logoutRes.status()).toBe(200);

    // 8. Concurrent refresh race on server: only 1 succeeds, concurrent sibling returns 401 and does not mint a duplicate token
    store.authSessions[0].revoked_at = null;
    const authRes3 = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/authorize',
      makeReq(
        'POST',
        {
          clientId: 'attendify_android',
          redirectUri: 'com.attendify.app://auth/callback',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state: 'state_token_concurrent_12',
        },
        { cookieSid: webRawSid, csrfToken: webCsrf }
      ),
      authRes3.res
    );
    expect(authRes3.status()).toBe(200);
    const code3 = new URL(String(authRes3.json().redirectUrl)).searchParams.get('code')!;
    const tokRes3 = makeRes();
    await dispatchApiRequest(
      '/api/auth/native/token',
      makeReq('POST', {
        grantType: 'authorization_code',
        code: code3,
        codeVerifier: verifier,
        redirectUri: 'com.attendify.app://auth/callback',
        clientId: 'attendify_android',
        keystoreKeyId: 'aks1_device_key_A',
      }),
      tokRes3.res
    );
    expect(tokRes3.status()).toBe(200);
    const sharedRefresh = String(tokRes3.json().refreshToken);

    const raceA = makeRes();
    const raceB = makeRes();
    await Promise.all([
      dispatchApiRequest(
        '/api/auth/native/token',
        makeReq('POST', {
          grantType: 'refresh_token',
          refreshToken: sharedRefresh,
          keystoreKeyId: 'aks1_device_key_A',
        }),
        raceA.res
      ),
      dispatchApiRequest(
        '/api/auth/native/token',
        makeReq('POST', {
          grantType: 'refresh_token',
          refreshToken: sharedRefresh,
          keystoreKeyId: 'aks1_device_key_A',
        }),
        raceB.res
      ),
    ]);
    const statuses = [raceA.status(), raceB.status()].sort();
    expect(statuses).toEqual([200, 401]);
  }, 15_000);

  it('enforces Android Keystore ECDSA device binding, account-switching isolation, mock GPS rejection, geofence, 5s QR expiry, and duplicate check-in block', async () => {
    const { hashToken } = await import('../server/lib/crypto');
    const { signQrSlotToken, getCurrentQrSlot } = await import('../server/services/presenceGuard');
    const { dispatchApiRequest } = await import('../server/router');

    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const spkiB64 = (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
    const keystoreKeyId = 'aks1_phone_hardware_001';

    const signStr = (msg: string) => {
      const s = crypto.createSign('SHA256');
      s.update(msg);
      s.end();
      return s.sign(privateKey).toString('base64');
    };

    const bearer1 = 'native_bearer_stu1_token_123456';
    const csrf1 = 'csrf_stu1_native_1234';
    store.authSessions.push({
      id: 'sess-nat-1',
      user_id: 'stu-user-1',
      token_hash: hashToken(bearer1),
      csrf_token: csrf1,
      device_hash: 'dev-nat-1',
      auth_channel: 'native_bearer',
      aal_level: 'aal1',
      is_restricted: false,
      last_activity_at: new Date().toISOString(),
      idle_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 7200_000).toISOString(),
      revoked_at: null,
    });

    const bearer2 = 'native_bearer_stu2_token_123456';
    const csrf2 = 'csrf_stu2_native_1234';
    store.authSessions.push({
      id: 'sess-nat-2',
      user_id: 'stu-user-2',
      token_hash: hashToken(bearer2),
      csrf_token: csrf2,
      device_hash: 'dev-nat-2',
      auth_channel: 'native_bearer',
      aal_level: 'aal1',
      is_restricted: false,
      last_activity_at: new Date().toISOString(),
      idle_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 7200_000).toISOString(),
      revoked_at: null,
    });

    // 1. Fetch active session & signed deviceBindChallenge for Student 1
    const activeRes = makeRes();
    await dispatchApiRequest(
      `/api/presence/student/active?keystoreKeyId=${keystoreKeyId}`,
      makeReq('GET', undefined, { bearerToken: bearer1, url: `/api/presence/student/active?keystoreKeyId=${keystoreKeyId}` }),
      activeRes.res
    );
    expect(activeRes.status()).toBe(200);
    const activeJson = activeRes.json() as {
      deviceStatus: { state: string; deviceBindChallenge: string };
    };
    expect(activeJson.deviceStatus.state).toBe('unregistered_eligible');

    // 2. Register Student 1's Android Keystore ECDSA public key
    const bindChallenge = activeJson.deviceStatus.deviceBindChallenge;
    const regRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/devices/register-initial',
      makeReq(
        'POST',
        {
          deviceBindChallenge: bindChallenge,
          keystoreKeyId,
          publicKeySpkiBase64: spkiB64,
          signatureBase64: signStr(bindChallenge),
          hardwareBacked: true,
          securityLevel: 'STRONGBOX',
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      regRes.res
    );
    expect(regRes.status()).toBe(200);
    expect(regRes.json().code).toBe('APPROVED');

    // 3. Student 2 tries to switch accounts on the same phone -> BOUND_TO_OTHER_STUDENT (409)
    const activeRes2 = makeRes();
    await dispatchApiRequest(
      `/api/presence/student/active?keystoreKeyId=${keystoreKeyId}`,
      makeReq('GET', undefined, { bearerToken: bearer2, url: `/api/presence/student/active?keystoreKeyId=${keystoreKeyId}` }),
      activeRes2.res
    );
    const bindChallenge2 = (activeRes2.json() as { deviceStatus: { deviceBindChallenge: string } }).deviceStatus.deviceBindChallenge;
    const hijackRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/devices/register-initial',
      makeReq(
        'POST',
        {
          deviceBindChallenge: bindChallenge2,
          keystoreKeyId,
          publicKeySpkiBase64: spkiB64,
          signatureBase64: signStr(bindChallenge2),
          hardwareBacked: true,
        },
        { bearerToken: bearer2, csrfToken: csrf2 }
      ),
      hijackRes.res
    );
    expect(hijackRes.status()).toBe(409);
    expect(hijackRes.json().code).toBe('BOUND_TO_OTHER_STUDENT');

    // 4. Student 1 prepares live session & receives signed attemptChallenge
    const prepRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/prepare',
      makeReq('POST', { sessionId: 'qr-live-1', keystoreKeyId }, { bearerToken: bearer1, csrfToken: csrf1 }),
      prepRes.res
    );
    expect(prepRes.status()).toBe(200);
    const attemptChallenge = String(prepRes.json().attemptChallenge);
    const attemptSig = signStr(attemptChallenge);

    const curSlot = getCurrentQrSlot(Date.now(), 5);
    const liveQr = signQrSlotToken({
      sessionId: 'qr-live-1',
      secretSalt: 'test-salt-abcdef123456',
      slot: curSlot,
      rotationSeconds: 5,
    }).token;
    const expiredQr = signQrSlotToken({
      sessionId: 'qr-live-1',
      secretSalt: 'test-salt-abcdef123456',
      slot: curSlot - 2,
      rotationSeconds: 5,
    }).token;

    // 5. Rejects tampered Keystore signature
    const badSigRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/checkin',
      makeReq(
        'POST',
        {
          sessionId: 'qr-live-1',
          qrToken: liveQr,
          attemptChallenge,
          keystoreKeyId,
          deviceSignature: Buffer.from('tampered-sig-bytes-01234567890123456789').toString('base64'),
          latitude: 20.9374,
          longitude: 77.7796,
          accuracyMeters: 15,
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      badSigRes.res
    );
    expect(badSigRes.status()).toBe(403);
    expect(badSigRes.json().code).toBe('KEYSTORE_SIGNATURE_INVALID');

    // 6. Rejects Android mock GPS flag
    const mockLocRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/checkin',
      makeReq(
        'POST',
        {
          sessionId: 'qr-live-1',
          qrToken: liveQr,
          attemptChallenge,
          keystoreKeyId,
          deviceSignature: attemptSig,
          latitude: 20.9374,
          longitude: 77.7796,
          accuracyMeters: 15,
          isMockLocation: true,
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      mockLocRes.res
    );
    expect(mockLocRes.status()).toBe(403);
    expect(mockLocRes.json().code).toBe('MOCK_LOCATION_SUSPECTED');

    // 7. Rejects expired 5-second QR token
    const expQrRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/checkin',
      makeReq(
        'POST',
        {
          sessionId: 'qr-live-1',
          qrToken: expiredQr,
          attemptChallenge,
          keystoreKeyId,
          deviceSignature: attemptSig,
          latitude: 20.9374,
          longitude: 77.7796,
          accuracyMeters: 12,
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      expQrRes.res
    );
    expect(expQrRes.status()).toBe(410);
    expect(expQrRes.json().code).toBe('QR_EXPIRED');

    // 8. Rejects outside-campus Haversine coordinate
    const outsideRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/checkin',
      makeReq(
        'POST',
        {
          sessionId: 'qr-live-1',
          qrToken: liveQr,
          attemptChallenge,
          keystoreKeyId,
          deviceSignature: attemptSig,
          latitude: 21.1458,
          longitude: 79.0882,
          accuracyMeters: 15,
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      outsideRes.res
    );
    expect(outsideRes.status()).toBe(403);
    expect(outsideRes.json().code).toBe('OUTSIDE_CAMPUS');

    // 9. Valid hardware signature + inside geofence + current 5s QR succeeds
    const validRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/checkin',
      makeReq(
        'POST',
        {
          sessionId: 'qr-live-1',
          qrToken: liveQr,
          attemptChallenge,
          keystoreKeyId,
          deviceSignature: attemptSig,
          latitude: 20.9374,
          longitude: 77.7796,
          accuracyMeters: 12,
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      validRes.res
    );
    expect(validRes.status()).toBe(200);
    expect(validRes.json().verificationStatus).toBe('verified');

    // 10. Duplicate attendance check-in blocked (409)
    const dupRes = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/checkin',
      makeReq(
        'POST',
        {
          sessionId: 'qr-live-1',
          qrToken: liveQr,
          attemptChallenge,
          keystoreKeyId,
          deviceSignature: attemptSig,
          latitude: 20.9374,
          longitude: 77.7796,
          accuracyMeters: 12,
        },
        { bearerToken: bearer1, csrfToken: csrf1 }
      ),
      dupRes.res
    );
    expect(dupRes.status()).toBe(409);
    expect(dupRes.json().code).toBe('DUPLICATE_CHECKIN');

    // 11. Device revocation blocks subsequent /prepare
    store.trustedDevices[0].attendance_device_revoked_at = new Date().toISOString();
    const revokedPrep = makeRes();
    await dispatchApiRequest(
      '/api/presence/student/prepare',
      makeReq('POST', { sessionId: 'qr-live-1', keystoreKeyId }, { bearerToken: bearer1, csrfToken: csrf1 }),
      revokedPrep.res
    );
    expect(revokedPrep.status()).toBe(403);
    expect(revokedPrep.json().code).toBe('DEVICE_REVOKED');
  }, 15_000);
});
