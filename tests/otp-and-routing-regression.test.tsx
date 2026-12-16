import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { QueryClientProvider } from '@tanstack/react-query';
import { ProtectedRoute, isRoleProfileReady } from '../src/components/routes/ProtectedRoute';
import { AccountPendingPage } from '../src/pages/auth/AccountStatusPages';
import { AppErrorBoundary } from '../src/components/ui/ErrorPages';
import { hasCompleteRoleContext } from '../src/contexts/AuthContext';
import { attendifyQueryClient } from '../src/lib/queryClient';
import {
  CHUNK_RELOAD_GUARD_KEY,
  clearSensitiveBrowserState,
  TAB_SESSION_STORAGE_KEY,
} from '../src/utils/security';

const mockUseAuth = vi.fn();

vi.mock('../src/contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../src/contexts/AuthContext')>('../src/contexts/AuthContext');
  return {
    ...actual,
    useAuth: () => mockUseAuth(),
  };
});

function createResCapture() {
  let body = '';
  const headers: Record<string, string | string[]> = {};
  const res = {
    statusCode: 200,
    headersSent: false,
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    setHeader(k: string, v: string | string[]) {
      headers[k.toLowerCase()] = v;
    },
    end(this: { headersSent?: boolean }, chunk?: string) {
      if (chunk) body += chunk;
      this.headersSent = true;
    },
  } as unknown as ServerResponse;
  return {
    res,
    json: () => JSON.parse(body || '{}') as Record<string, unknown>,
  };
}

describe('OTP Hydration, Redirect-Loop Prevention & Error Recovery Regression Suite', () => {
  it('enforces complete role context check before skipping /api/auth/session hydration', () => {
    expect(
      hasCompleteRoleContext({
        profile: { role: 'student', status: 'active' } as never,
        student: null,
      })
    ).toBe(false);
    expect(
      hasCompleteRoleContext({
        profile: { role: 'teacher', status: 'active' } as never,
        teacher: null,
      })
    ).toBe(false);
    expect(
      hasCompleteRoleContext({
        profile: { role: 'student', status: 'active' } as never,
        student: { id: 'stu-1' } as never,
      })
    ).toBe(true);
    expect(
      hasCompleteRoleContext({
        profile: { role: 'admin', status: 'active' } as never,
      })
    ).toBe(true);
    expect(
      hasCompleteRoleContext({
        profile: { role: 'student', status: 'pending_admin_approval' } as never,
        student: null,
      })
    ).toBe(true);
  });

  it('prevents infinite /student/dashboard <-> /account/pending redirect loop when active student lacks entity', () => {
    const partialAuth = {
      user: { id: 'u1', email: 'stu@college.edu' },
      profile: {
        id: 'u1',
        email: 'stu@college.edu',
        full_name: 'Student One',
        role: 'student' as const,
        status: 'active',
        created_at: new Date().toISOString(),
      },
      student: null,
      teacher: null,
      application: null,
      hodDepartments: [],
      parentLinks: [],
      settings: null,
      loading: false,
      authError: null,
      aalLevel: 'aal1' as const,
      hasVerifiedMfa: false,
      refreshAuthData: vi.fn(),
      signOut: vi.fn(),
    };
    mockUseAuth.mockReturnValue(partialAuth);
    expect(isRoleProfileReady(partialAuth.profile as never, null, null)).toBe(false);

    render(
      <QueryClientProvider client={attendifyQueryClient}>
        <MemoryRouter initialEntries={['/student/dashboard']}>
          <Routes>
            <Route element={<ProtectedRoute allowedRoles={['student']} />}>
              <Route path="/student/dashboard" element={<div>Student Dashboard Loaded</div>} />
            </Route>
            <Route path="/account/pending" element={<AccountPendingPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByText('Student Enrollment Sync Required')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry Sync/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign Out/i })).toBeInTheDocument();
  });

  it('renders Connection Issue recovery screen when session verification fails instead of blank page', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      profile: null,
      student: null,
      teacher: null,
      hodDepartments: [],
      parentLinks: [],
      settings: null,
      loading: false,
      authError: 'Network error communicating with authentication server.',
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      refreshAuthData: vi.fn(),
      signOut: vi.fn(),
    });

    render(
      <QueryClientProvider client={attendifyQueryClient}>
        <MemoryRouter initialEntries={['/student/dashboard']}>
          <Routes>
            <Route element={<ProtectedRoute allowedRoles={['student']} />}>
              <Route path="/student/dashboard" element={<div>Dashboard</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByText('Connection Issue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Sign In/i })).toBeInTheDocument();
  });

  it('renders recoverable AppErrorBoundary UI for dynamic chunk failures and preserves CHUNK_RELOAD_GUARD_KEY on unload', () => {
    sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, '1');
    sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, '1');
    clearSensitiveBrowserState({ preserveTabFlag: true });
    expect(sessionStorage.getItem(TAB_SESSION_STORAGE_KEY)).toBe('1');
    expect(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBe('1');

    const Bomb = () => {
      throw new Error('Failed to fetch dynamically imported module: https://attendify.example/assets/Chunk-123.js');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(
        <MemoryRouter>
          <AppErrorBoundary>
            <Bomb />
          </AppErrorBoundary>
        </MemoryRouter>
      );
      expect(screen.getByText('A newer version of Attendify is available')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Reload Application/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it('hydrates complete student and teacher records directly from /login-email-verify and /mfa/verify', async () => {
    vi.resetModules();

    vi.doMock('../server/lib/env', () => ({
      getServerConfig: () => ({
        supabaseUrl: 'https://example.supabase.co',
        supabaseSecretKey: 'secret',
        sessionSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        otpHmacSecret: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
        statusReport: { supabaseConfigured: true },
      }),
      getCachedInstitutionSettings: async () => ({ id: 'inst-1', min_attendance_percentage: 75, student_trusted_device_days: 90 }),
      getServerDb: () => ({
        from: (table: string) => {
          const chain: Record<string, unknown> = {
            select: () => chain,
            eq: () => chain,
            is: () => chain,
            update: () => chain,
            upsert: () => Promise.resolve({ data: null, error: null }),
            insert: () => (table === 'trusted_devices' ? chain : Promise.resolve({ data: null, error: null })),
            maybeSingle: async () => {
              if (table === 'profiles') {
                return {
                  data: {
                    id: 'stu-user-1',
                    email: 'student@college.edu',
                    full_name: 'Student Verified',
                    role: 'student',
                    status: 'active',
                    created_at: new Date().toISOString(),
                  },
                  error: null,
                };
              }
              if (table === 'students') {
                return {
                  data: {
                    id: 'stud-row-1',
                    profile_id: 'stu-user-1',
                    full_name: 'Student Verified',
                    roll_number: 'BCA101',
                    prn_number: 'PRN101',
                    verification_status: 'verified',
                    is_active: true,
                  },
                  error: null,
                };
              }
              if (table === 'mfa_totp_factors') {
                return {
                  data: {
                    id: 'fac-1',
                    verified_at: new Date().toISOString(),
                    encrypted_secret: 'enc',
                    iv: 'iv',
                    auth_tag: 'tag',
                    last_used_timestep: null,
                  },
                  error: null,
                };
              }
              if (table === 'mfa_recovery_codes') {
                return { data: { id: 'rec-1' }, error: null };
              }
              return { data: null, error: null };
            },
          };
          return chain;
        },
      }),
    }));

    vi.doMock('../server/lib/redis', () => ({
      getRedisKeyPrefix: () => 'attendify:test:v1',
      getInstitutionSettingsWithRedis: async () => ({ id: 'inst-1', min_attendance_percentage: 75, student_trusted_device_days: 90 }),
      redisPeekRateBuckets: async () => [],
      redisGetJson: async () => null,
      redisSetJson: async () => true,
      redisDeleteKeys: async () => 0,
    }));
    vi.doMock('../server/services/sessions', () => ({
      getSessionFromRequest: async () => ({
        sessionId: 'sess-1',
        userId: 'stu-user-1',
        email: 'student@college.edu',
        role: 'student',
        profileStatus: 'active',
        aalLevel: 'aal1',
        hasVerifiedMfa: false,
        isRestricted: true,
        pendingChallengeId: 'ch-1',
        csrfToken: 'csrf-old',
        deviceHash: 'dev-1',
        createdAt: new Date().toISOString(),
      }),
      promoteRestrictedSession: async () => ({ sessionId: 'sess-1', csrfToken: 'csrf-new' }),
      createServerSession: async () => ({ sessionId: 'sess-2', csrfToken: 'csrf-2' }),
      revokeCurrentSession: async () => undefined,
      revokeUserSessions: async () => undefined,
      verifyCsrfHeader: () => true,
    }));
    vi.doMock('../server/services/otp', () => ({
      verifyOtpChallenge: async () => ({
        ok: true,
        challenge: { id: 'ch-1', metadata: { rememberMe: false } },
      }),
      createOtpChallenge: async () => ({ ok: true }),
      consumeChallengeAuthorizationToken: async () => ({ ok: true }),
    }));
    vi.doMock('../server/lib/crypto', async () => {
      const actual = await vi.importActual<typeof import('../server/lib/crypto')>('../server/lib/crypto');
      return {
        ...actual,
        decryptMfaSecret: () => 'JBSWY3DPEHPK3PXP',
        verifyTotpCode: () => ({ valid: true, replayed: false, timestep: 100 }),
      };
    });
    vi.doMock('../server/lib/http', async () => {
      const actual = await vi.importActual<typeof import('../server/lib/http')>('../server/lib/http');
      return {
        ...actual,
        logSecurityEvent: async () => true,
      };
    });

    const { handleAuthRoute } = await import('../server/routes/authRoutes');

    const capOtp = createResCapture();
    const reqOtp = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { otp: '123456' },
    } as unknown as IncomingMessage;
    await handleAuthRoute('/login-email-verify', reqOtp, capOtp.res);
    const otpBody = capOtp.json();
    expect(otpBody.ok).toBe(true);
    expect((otpBody.profile as { role?: string })?.role).toBe('student');
    expect((otpBody.student as { id?: string; verification_status?: string })?.id).toBe('stud-row-1');
    expect((otpBody.student as { verification_status?: string })?.verification_status).toBe('verified');

    const capMfa = createResCapture();
    const reqMfa = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { code: '123456' },
    } as unknown as IncomingMessage;
    await handleAuthRoute('/mfa/verify', reqMfa, capMfa.res);
    const mfaBody = capMfa.json();
    expect(mfaBody.ok).toBe(true);
    expect(mfaBody.aalLevel).toBe('aal2');
    expect((mfaBody.student as { id?: string })?.id).toBe('stud-row-1');
  });
});
