import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPasswordArgon2id } from '../server/lib/crypto';
import { TRUSTED_DEVICE_COOKIE_NAME } from '../server/lib/http';

// Shared in-memory DB state backing trusted_devices & auth flows cleanly across steps
interface TrustedRow {
  id: string;
  user_id: string;
  device_hash: string;
  token_hash: string | null;
  device_label: string | null;
  user_agent_summary: string | null;
  last_ip_hash: string | null;
  first_seen_at: string;
  last_seen_at: string;
  last_verified_otp_at: string | null;
  expires_at: string | null;
  is_trusted: boolean;
  revoked_at: string | null;
  revoked_reason: string | null;
}

const state = {
  trustedRows: [] as TrustedRow[],
  otpChallenges: new Map<string, { id: string; otp: string; email: string; metadata: Record<string, unknown>; consumed: boolean }>(),
  profiles: new Map<string, Record<string, unknown>>(),
  credentials: new Map<string, string>(),
  students: new Map<string, Record<string, unknown>>(),
  teachers: new Map<string, Record<string, unknown>>(),
  sessions: new Map<string, { id: string; tokenHash: string; userId: string; role: string; isRestricted: boolean; pendingChallengeId: string | null; csrfToken: string }>(),
  emailCalls: [] as Array<{ to: string; template: string }>,
  redisMap: new Map<string, string>(),
  forceOtpFailMode: 'none' as 'none' | 'cooldown' | 'brevo_fail',
};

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
    getStatus: () => (res as unknown as { statusCode: number }).statusCode,
    getHeaders: () => headers,
    getCookies: (): Record<string, string> => {
      const sc = headers['set-cookie'];
      const arr = Array.isArray(sc) ? sc : sc ? [String(sc)] : [];
      const out: Record<string, string> = {};
      for (const line of arr) {
        const kv = line.split(';')[0];
        const eq = kv.indexOf('=');
        if (eq > 0) out[kv.slice(0, eq).trim()] = decodeURIComponent(kv.slice(eq + 1).trim());
      }
      return out;
    },
    getRawSetCookies: (): string[] => {
      const sc = headers['set-cookie'];
      return Array.isArray(sc) ? sc.map(String) : sc ? [String(sc)] : [];
    },
    json: () => JSON.parse(body || '{}') as Record<string, unknown>,
  };
}

function makeReq(
  method: string,
  body: Record<string, unknown> | undefined,
  opts?: { cookies?: Record<string, string>; headers?: Record<string, string> }
): IncomingMessage {
  const cookieHeader = opts?.cookies
    ? Object.entries(opts.cookies)
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ')
    : '';
  const req = Readable.from(body ? [JSON.stringify(body)] : []) as unknown as IncomingMessage;
  req.method = method;
  req.headers = {
    'content-type': 'application/json',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
    ...(opts?.headers ?? {}),
  };
  req.socket = { remoteAddress: '10.0.0.5' } as IncomingMessage['socket'];
  return req;
}

describe('Attendify Student Persistent Trusted-Device Authentication & Security', () => {
  beforeEach(() => {
    vi.resetModules();
    state.trustedRows = [];
    state.otpChallenges.clear();
    state.profiles.clear();
    state.credentials.clear();
    state.students.clear();
    state.teachers.clear();
    state.sessions.clear();
    state.emailCalls = [];
    state.redisMap.clear();
  });

  async function setupHarness() {
    const stuPw = 'StudentTrust#2026!';
    const tchrPw = 'TeacherDirect#2026!';
    const admPw = 'AdminSecure#2026!';
    const [stuHash, tchrHash, admHash] = await Promise.all([
      hashPasswordArgon2id(stuPw),
      hashPasswordArgon2id(tchrPw),
      hashPasswordArgon2id(admPw),
    ]);

    state.profiles.set('stu-1', {
      id: 'stu-1',
      email: 'stu1@college.edu',
      full_name: 'Student One',
      role: 'student',
      status: 'active',
      created_at: new Date().toISOString(),
    });
    state.credentials.set('stu-1', stuHash);
    state.students.set('stu-1', {
      id: 'stud-row-1',
      profile_id: 'stu-1',
      full_name: 'Student One',
      email: 'stu1@college.edu',
      roll_number: 'BCA101',
      prn_number: 'PRN101',
      verification_status: 'verified',
      is_active: true,
    });

    state.profiles.set('stu-2', {
      id: 'stu-2',
      email: 'stu2@college.edu',
      full_name: 'Student Two',
      role: 'student',
      status: 'active',
      created_at: new Date().toISOString(),
    });
    state.credentials.set('stu-2', stuHash);
    state.students.set('stu-2', {
      id: 'stud-row-2',
      profile_id: 'stu-2',
      full_name: 'Student Two',
      email: 'stu2@college.edu',
      roll_number: 'BCA102',
      prn_number: 'PRN102',
      verification_status: 'verified',
      is_active: true,
    });

    state.profiles.set('tchr-1', {
      id: 'tchr-1',
      email: 'teacher@college.edu',
      full_name: 'Prof Teacher',
      role: 'teacher',
      status: 'active',
      created_at: new Date().toISOString(),
    });
    state.credentials.set('tchr-1', tchrHash);
    state.teachers.set('tchr-1', {
      id: 'teach-row-1',
      profile_id: 'tchr-1',
      faculty_id: 'FAC1',
      approval_status: 'approved',
      is_active: true,
    });

    state.profiles.set('adm-1', {
      id: 'adm-1',
      email: 'admin@college.edu',
      full_name: 'Principal Admin',
      role: 'admin',
      status: 'active',
      created_at: new Date().toISOString(),
    });
    state.credentials.set('adm-1', admHash);

    vi.doMock('../server/lib/env', () => ({
      getServerConfig: () => ({
        supabaseUrl: 'https://example.supabase.co',
        supabaseSecretKey: 'secret-key',
        brevoApiKey: 'brevo-test-key',
        brevoSenderEmail: 'noreply@attendify.edu',
        brevoSenderName: 'Attendify',
        sessionSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        otpHmacSecret: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
        mfaEncryptionKey: Buffer.alloc(32, 7),
        turnstileSecretKey: '',
        statusReport: { supabaseConfigured: true, redisConfigured: true },
      }),
      getCachedInstitutionSettings: async () => ({
        id: 'inst-1',
        require_login_email_verification_policy: 'new_device',
        student_trusted_device_days: 90,
        require_admin_mfa: true,
        enable_turnstile: false,
      }),
      getServerDb: () => ({
        rpc: async (fnName: string, args: Record<string, unknown>) => {
          if (fnName === 'revoke_user_auth_sessions') {
            let count = 0;
            for (const [sid, sess] of state.sessions.entries()) {
              if (sess.userId === args.p_user_id && sid !== args.p_except_session_id) {
                state.sessions.delete(sid);
                count += 1;
              }
            }
            return { data: count, error: null };
          }
          return { data: null, error: null };
        },
        from: (table: string) => {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          let insertPayload: Record<string, unknown> | null = null;
          let updatePayload: Record<string, unknown> | null = null;

          const execSelect = (rows: Record<string, unknown>[]) =>
            rows.filter((r) => filters.every((f) => f(r)));

          const getSource = (): Record<string, unknown>[] => {
            if (table === 'trusted_devices') return state.trustedRows as unknown as Record<string, unknown>[];
            if (table === 'profiles') {
              return [...state.profiles.values()].map((p) => ({
                ...p,
                auth_credentials: state.credentials.has(String(p.id))
                  ? { password_hash: state.credentials.get(String(p.id)) }
                  : null,
                mfa_totp_factors: p.role === 'admin' ? [{ verified_at: new Date().toISOString() }] : [],
              }));
            }
            if (table === 'students') return [...state.students.values()];
            if (table === 'teachers') return [...state.teachers.values()];
            if (table === 'auth_sessions') return [...state.sessions.values()] as unknown as Record<string, unknown>[];
            return [];
          };

          const chain: Record<string, unknown> = {
            select: () => chain,
            eq: (col: string, val: unknown) => {
              filters.push((r) => r[col] === val);
              return chain;
            },
            neq: (col: string, val: unknown) => {
              filters.push((r) => r[col] !== val);
              return chain;
            },
            is: (col: string, val: unknown) => {
              filters.push((r) => (r[col] ?? null) === val);
              return chain;
            },
            not: (col: string, op: string, val: unknown) => {
              if (op === 'is' && val === null) {
                filters.push((r) => r[col] !== null && r[col] !== undefined);
              }
              return chain;
            },
            gt: (col: string, val: string) => {
              filters.push((r) => typeof r[col] === 'string' && String(r[col]) > val);
              return chain;
            },
            in: () => chain,
            order: () => chain,
            limit: () => chain,
            maybeSingle: async () => {
              if (updatePayload && table === 'trusted_devices') {
                const matched = execSelect(state.trustedRows as unknown as Record<string, unknown>[]);
                for (const row of matched) Object.assign(row, updatePayload);
                return { data: matched[0] ?? null, error: null };
              }
              if (insertPayload && table === 'trusted_devices') {
                const newRow = {
                  id: `td-${state.trustedRows.length + 1}-${crypto.randomUUID().slice(0, 6)}`,
                  ...insertPayload,
                } as TrustedRow;
                state.trustedRows.push(newRow);
                return { data: newRow, error: null };
              }
              const matched = execSelect(getSource());
              return { data: matched[0] ?? null, error: null };
            },
            single: async () => {
              const matched = execSelect(getSource());
              return { data: matched[0] ?? null, error: null };
            },
            insert: (payload: Record<string, unknown>) => {
              insertPayload = payload;
              if (table === 'auth_sessions') {
                const id = `sess-${state.sessions.size + 1}`;
                return {
                  select: () => ({
                    single: async () => ({ data: { id }, error: null }),
                  }),
                };
              }
              return chain;
            },
            update: (payload: Record<string, unknown>) => {
              updatePayload = payload;
              if (table === 'profiles') {
                const matched = execSelect([...state.profiles.values()]);
                for (const row of matched) Object.assign(row, payload);
              }
              return chain;
            },
            upsert: (payload: Record<string, unknown>) => {
              if (table === 'auth_credentials' && payload.user_id && payload.password_hash) {
                state.credentials.set(String(payload.user_id), String(payload.password_hash));
              }
              return Promise.resolve({ data: payload, error: null });
            },
            then: (resolve: (val: { data: unknown; error: null }) => void) => {
              if (updatePayload && table === 'trusted_devices') {
                const matched = execSelect(state.trustedRows as unknown as Record<string, unknown>[]);
                for (const row of matched) Object.assign(row, updatePayload);
                return resolve({ data: matched, error: null });
              }
              if (insertPayload && table === 'trusted_devices') {
                const newRow = {
                  id: `td-${state.trustedRows.length + 1}-${crypto.randomUUID().slice(0, 6)}`,
                  ...insertPayload,
                } as TrustedRow;
                state.trustedRows.push(newRow);
                return resolve({ data: newRow, error: null });
              }
              return resolve({ data: execSelect(getSource()), error: null });
            },
          };
          return chain;
        },
      }),
    }));

    vi.doMock('../server/lib/redis', () => ({
      getRedisKeyPrefix: () => 'attendify:test:v1',
      getInstitutionSettingsWithRedis: async () => ({
        id: 'inst-1',
        require_login_email_verification_policy: 'new_device',
        student_trusted_device_days: 90,
        require_admin_mfa: true,
        enable_turnstile: false,
      }),
      redisPeekRateBuckets: async () => [],
      redisGetJson: async <T>(k: string) => {
        const raw = state.redisMap.get(k);
        return raw ? (JSON.parse(raw) as T) : null;
      },
      redisSetJson: async (k: string, v: unknown) => {
        state.redisMap.set(k, JSON.stringify(v));
        return true;
      },
      redisDeleteKeys: async (keys: string[]) => {
        for (const k of keys) state.redisMap.delete(k);
        return keys.length;
      },
    }));

    vi.doMock('../server/services/otp', () => ({
      createOtpChallenge: async ({ email, metadata }: { email: string; metadata?: Record<string, unknown> }) => {
        if (state.forceOtpFailMode === 'cooldown') {
          return {
            ok: false,
            retryAfterSeconds: 42,
            error: 'Please wait 42 seconds before requesting another verification code.',
          };
        }
        const challengeId = `ch-${state.otpChallenges.size + 1}`;
        const otp = '482913';
        state.otpChallenges.set(challengeId, { id: challengeId, otp, email, metadata: metadata ?? {}, consumed: false });
        return { ok: true, challengeId, otp };
      },
      verifyOtpChallenge: async ({ challengeId, email, otp }: { challengeId: string; email: string; otp: string }) => {
        const ch = state.otpChallenges.get(challengeId);
        if (!ch || ch.consumed || ch.email !== email || ch.otp !== otp) {
          return { ok: false, code: 'INCORRECT', error: 'Invalid OTP' };
        }
        ch.consumed = true;
        return { ok: true, challenge: ch };
      },
      consumeChallengeAuthorizationToken: async () => ({ ok: true }),
    }));

    vi.doMock('../server/services/brevo', () => ({
      sendTransactionalEmail: async ({ recipientEmail, templateKey }: { recipientEmail: string; templateKey: string }) => {
        if (state.forceOtpFailMode === 'brevo_fail') {
          return { status: 'failed' };
        }
        state.emailCalls.push({ to: recipientEmail, template: templateKey });
        return { status: 'accepted' };
      },
    }));

    vi.doMock('../server/services/sessions', () => {
      let sidCounter = 0;
      const parseSid = (req: IncomingMessage) => {
        const h = req.headers.cookie || '';
        const m = h.match(/attendify_sid=([^;]+)/);
        return m ? decodeURIComponent(m[1]) : null;
      };
      return {
        createServerSession: async ({ req, res, userId, isRestricted, pendingChallengeId }: { req: IncomingMessage; res: ServerResponse; userId: string; isRestricted?: boolean; pendingChallengeId?: string | null }) => {
          sidCounter += 1;
          const sid = `sid-${sidCounter}`;
          const csrfToken = `csrf-${sidCounter}`;
          const prof = state.profiles.get(userId);
          state.sessions.set(sid, {
            id: sid,
            tokenHash: sid,
            userId,
            role: String(prof?.role ?? 'student'),
            isRestricted: Boolean(isRestricted),
            pendingChallengeId: pendingChallengeId ?? null,
            csrfToken,
          });
          const { appendSetCookieHeader, buildSessionCookie } = await import('../server/lib/http');
          appendSetCookieHeader(res, buildSessionCookie(sid, 3600, req));
          return { sessionId: sid, csrfToken };
        },
        promoteRestrictedSession: async ({ req, res, sessionId, userId }: { req: IncomingMessage; res: ServerResponse; sessionId: string; userId: string }) => {
          state.sessions.delete(sessionId);
          sidCounter += 1;
          const sid = `sid-${sidCounter}`;
          const csrfToken = `csrf-${sidCounter}`;
          const prof = state.profiles.get(userId);
          state.sessions.set(sid, {
            id: sid,
            tokenHash: sid,
            userId,
            role: String(prof?.role ?? 'student'),
            isRestricted: false,
            pendingChallengeId: null,
            csrfToken,
          });
          const { appendSetCookieHeader, buildSessionCookie } = await import('../server/lib/http');
          appendSetCookieHeader(res, buildSessionCookie(sid, 3600, req));
          return { newSessionId: sid, csrfToken };
        },
        getSessionFromRequest: async (req: IncomingMessage, opts?: { allowRestricted?: boolean }) => {
          const sid = parseSid(req);
          if (!sid) return null;
          const s = state.sessions.get(sid);
          if (!s) return null;
          if (s.isRestricted && !opts?.allowRestricted) return null;
          const prof = state.profiles.get(s.userId);
          if (!prof) return null;
          return {
            sessionId: s.id,
            userId: s.userId,
            email: String(prof.email),
            role: prof.role as 'student' | 'teacher' | 'admin',
            profileStatus: String(prof.status),
            aalLevel: 'aal1' as const,
            hasVerifiedMfa: false,
            isRestricted: s.isRestricted,
            pendingChallengeId: s.pendingChallengeId,
            csrfToken: s.csrfToken,
            deviceHash: 'dev-hash',
            createdAt: new Date().toISOString(),
          };
        },
        verifyCsrfHeader: (req: IncomingMessage, sess: { csrfToken: string }) =>
          req.headers['x-attendify-csrf'] === sess.csrfToken,
        revokeCurrentSession: async (req: IncomingMessage, res: ServerResponse) => {
          const sid = parseSid(req);
          if (sid) state.sessions.delete(sid);
          const { appendSetCookieHeader, clearSessionCookie } = await import('../server/lib/http');
          appendSetCookieHeader(res, clearSessionCookie(req));
        },
        revokeUserSessions: async (userId: string, exceptId: string | null) => {
          let n = 0;
          for (const [sid, s] of state.sessions.entries()) {
            if (s.userId === userId && sid !== exceptId) {
              state.sessions.delete(sid);
              n += 1;
            }
          }
          return n;
        },
      };
    });

    vi.doMock('../server/lib/http', async () => {
      const actual = await vi.importActual<typeof import('../server/lib/http')>('../server/lib/http');
      return {
        ...actual,
        consumeRateLimit: async () => ({ allowed: true, attemptCount: 1, retryAfterSeconds: 0 }),
        logSecurityEvent: async () => true,
        verifyTurnstileServer: async () => ({ verified: true }),
      };
    });

    const { handleAuthRoute } = await import('../server/routes/authRoutes');
    const { revokeTrustedDevicesForUser } = await import('../server/services/trustedDevices');
    return { handleAuthRoute, revokeTrustedDevicesForUser, stuPw, tchrPw, admPw };
  }

  it('covers complete student trusted-device lifecycle: first OTP -> trust issue -> logout preserve -> OTP-free rotation -> wrong password/cross-user/forget/revoke/expiry/suspension', async () => {
    const { handleAuthRoute, revokeTrustedDevicesForUser, stuPw, tchrPw, admPw } = await setupHarness();

    // 1. First-time student login (no attendify_td cookie) requests Email OTP
    const r1 = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu1@college.edu', password: stuPw, deviceFingerprint: 'fp-1' }),
      r1.res
    );
    expect(r1.getStatus()).toBe(200);
    expect(r1.json().emailChallengeRequired).toBe(true);
    expect(state.emailCalls.filter((c) => c.template === 'login_verification_code').length).toBe(1);
    expect(state.trustedRows.length).toBe(0); // Not trusted before OTP verified!

    // 2. Successful OTP verifies device, sets HttpOnly attendify_td + attendify_sid cookies, returns full student context
    const sidRestricted = r1.getCookies().attendify_sid;
    const r2 = makeRes();
    await handleAuthRoute(
      '/login-email-verify',
      makeReq('POST', { otp: '482913' }, { cookies: { attendify_sid: sidRestricted } }),
      r2.res
    );
    expect(r2.getStatus()).toBe(200);
    expect((r2.json().student as { id?: string })?.id).toBe('stud-row-1');
    const tdToken1 = r2.getCookies()[TRUSTED_DEVICE_COOKIE_NAME];
    const sidFull1 = r2.getCookies().attendify_sid;
    expect(tdToken1).toBeTruthy();
    expect(sidFull1).toBeTruthy();
    expect(r2.getRawSetCookies().some((h) => h.startsWith(`${TRUSTED_DEVICE_COOKIE_NAME}=`) && h.includes('HttpOnly') && h.includes('Max-Age='))).toBe(true);
    expect(state.trustedRows.length).toBe(1);
    const storedHash1 = state.trustedRows[0].token_hash;
    expect(storedHash1).toBeTruthy();
    expect(storedHash1).not.toBe(tdToken1); // Raw token never stored in DB!

    // 3. Normal logout revokes session cookie, preserves attendify_td and DB trusted device row
    const r3 = makeRes();
    await handleAuthRoute(
      '/logout',
      makeReq('POST', {}, { cookies: { attendify_sid: sidFull1, [TRUSTED_DEVICE_COOKIE_NAME]: tdToken1 } }),
      r3.res
    );
    expect(r3.getStatus()).toBe(200);
    expect(r3.getCookies()[TRUSTED_DEVICE_COOKIE_NAME]).toBeUndefined(); // not cleared on normal logout
    expect(state.trustedRows[0].revoked_at).toBeNull();

    // 4. Subsequent login on same browser (different Wi-Fi IP!) skips OTP & Brevo, rotates token, returns student context
    const emailCountBefore = state.emailCalls.length;
    const r4 = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq(
        'POST',
        { email: 'stu1@college.edu', password: stuPw, deviceFingerprint: 'wiped-fp' },
        { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken1 }, headers: { 'x-forwarded-for': '203.0.113.99' } }
      ),
      r4.res
    );
    expect(r4.getStatus()).toBe(200);
    expect(r4.json().emailChallengeRequired).toBeUndefined();
    expect((r4.json().student as { id?: string })?.id).toBe('stud-row-1');
    expect(state.emailCalls.length).toBe(emailCountBefore); // Zero unnecessary Brevo emails!
    const tdToken2 = r4.getCookies()[TRUSTED_DEVICE_COOKIE_NAME];
    expect(tdToken2).toBeTruthy();
    expect(tdToken2).not.toBe(tdToken1); // Cryptographic token rotated!

    // 5. Old pre-rotation cookie tdToken1 cannot be replayed
    const rOld = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu1@college.edu', password: stuPw }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken1 } }),
      rOld.res
    );
    expect(rOld.json().emailChallengeRequired).toBe(true);

    // 6. Wrong password is rejected even with valid trusted cookie tdToken2
    const rBadPw = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu1@college.edu', password: 'WrongPassword!123' }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rBadPw.res
    );
    expect(rBadPw.getStatus()).toBe(401);

    // 7. Student Two CANNOT reuse Student One's trusted-device cookie
    const rCrossStu = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu2@college.edu', password: stuPw }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rCrossStu.res
    );
    expect(rCrossStu.json().emailChallengeRequired).toBe(true);

    // 8. Different browser family (Firefox UA presenting Chrome's cookie) requires OTP
    const rDiffBrowser = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq(
        'POST',
        { email: 'stu1@college.edu', password: stuPw },
        {
          cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 },
          headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0' },
        }
      ),
      rDiffBrowser.res
    );
    expect(rDiffBrowser.json().emailChallengeRequired).toBe(true);

    // 9. Clearing cookie requires OTP
    const rCleared = makeRes();
    await handleAuthRoute('/login', makeReq('POST', { email: 'stu1@college.edu', password: stuPw }), rCleared.res);
    expect(rCleared.json().emailChallengeRequired).toBe(true);

    // 10. Listing devices marks current browser accurately; "Sign out & forget device" revokes trust + clears cookie
    const sidValid2 = r4.getCookies().attendify_sid;
    const rList = makeRes();
    await handleAuthRoute(
      '/trusted-devices',
      makeReq('GET', undefined, { cookies: { attendify_sid: sidValid2, [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rList.res
    );
    expect(rList.getStatus()).toBe(200);
    const devices = rList.json().devices as Array<{ id: string; isCurrent: boolean }>;
    expect(devices.length).toBe(1);
    expect(devices[0].isCurrent).toBe(true);

    const rForget = makeRes();
    await handleAuthRoute(
      '/logout',
      makeReq('POST', { forgetDevice: true }, { cookies: { attendify_sid: sidValid2, [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rForget.res
    );
    expect(rForget.getStatus()).toBe(200);
    expect(rForget.getRawSetCookies().some((h) => h.startsWith(`${TRUSTED_DEVICE_COOKIE_NAME}=;`) && h.includes('Max-Age=0'))).toBe(true);
    expect(state.trustedRows[0].is_trusted).toBe(false);

    // Next login after Forget Device requires OTP
    const rAfterForget = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu1@college.edu', password: stuPw }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rAfterForget.res
    );
    expect(rAfterForget.json().emailChallengeRequired).toBe(true);

    // 11. Expired device requires OTP, and Password Change / Admin Revocation invalidates trust
    state.trustedRows[0].is_trusted = true;
    state.trustedRows[0].revoked_at = null;
    state.trustedRows[0].expires_at = new Date(Date.now() - 60_000).toISOString();
    const rExpired = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu1@college.edu', password: stuPw }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rExpired.res
    );
    expect(rExpired.json().emailChallengeRequired).toBe(true);

    // Restore valid expiry then verify password change revokes all trust rows cleanly
    state.trustedRows[0].expires_at = new Date(Date.now() + 86_400_000).toISOString();
    const revokedCount = await revokeTrustedDevicesForUser('stu-1', 'Password recovery reset');
    expect(revokedCount).toBe(1);
    expect(state.trustedRows[0].is_trusted).toBe(false);

    // 12. Suspended student account CANNOT log in even with valid trusted cookie
    state.trustedRows[0].is_trusted = true;
    state.trustedRows[0].revoked_at = null;
    state.profiles.set('stu-1', { ...state.profiles.get('stu-1'), status: 'suspended' });
    const rSusp = makeRes();
    await handleAuthRoute(
      '/login',
      makeReq('POST', { email: 'stu1@college.edu', password: stuPw }, { cookies: { [TRUSTED_DEVICE_COOKIE_NAME]: tdToken2 } }),
      rSusp.res
    );
    expect(rSusp.getStatus()).toBe(403);

    // 13. Teacher login remains direct without OTP, Admin login still demands TOTP MFA
    const rTchr = makeRes();
    await handleAuthRoute('/login', makeReq('POST', { email: 'teacher@college.edu', password: tchrPw }), rTchr.res);
    expect(rTchr.getStatus()).toBe(200);
    expect(rTchr.json().role).toBe('teacher');
    expect(rTchr.json().emailChallengeRequired).toBeUndefined();

    const rAdm = makeRes();
    await handleAuthRoute('/login', makeReq('POST', { email: 'admin@college.edu', password: admPw }), rAdm.res);
    expect(rAdm.getStatus()).toBe(200);
    expect(rAdm.json().mfaRequired).toBe(true);

    // 14. Fail-closed verification: cooldown or Brevo delivery failure NEVER bypasses OTP on untrusted student device
    state.forceOtpFailMode = 'cooldown';
    const rCooldown = makeRes();
    await handleAuthRoute('/login', makeReq('POST', { email: 'stu2@college.edu', password: stuPw }), rCooldown.res);
    expect(rCooldown.getStatus()).toBe(429);
    expect(rCooldown.getCookies().attendify_sid).toBeUndefined();

    state.forceOtpFailMode = 'brevo_fail';
    const rBrevoFail = makeRes();
    await handleAuthRoute('/login', makeReq('POST', { email: 'stu2@college.edu', password: stuPw }), rBrevoFail.res);
    expect(rBrevoFail.getStatus()).toBe(503);
    expect(rBrevoFail.getCookies().attendify_sid).toBeUndefined();
    state.forceOtpFailMode = 'none';
  });
});
