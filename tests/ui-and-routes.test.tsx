import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '../src/contexts/ThemeContext';
import { ToastProvider } from '../src/contexts/ToastContext';
import { ConnectivityProvider } from '../src/contexts/ConnectivityContext';
import { LandingPage } from '../src/pages/LandingPage';
import { LoginPage } from '../src/pages/auth/LoginPage';
import { ProtectedRoute, getDashboardPathForRole } from '../src/components/routes/ProtectedRoute';
import { StudentCalculatorPage } from '../src/pages/student/StudentCalculatorPage';
import { StudentRegisterPage } from '../src/pages/auth/StudentRegisterPage';
import { NativeBridgePage } from '../src/pages/auth/NativeBridgePage';
import { StatusBadge } from '../src/components/ui/StatusBadge';

const mockUseAuth = vi.fn();

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function renderWithProviders(ui: React.ReactElement, initialEntries = ['/']) {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <ConnectivityProvider>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
        </ConnectivityProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

describe('Attendify 2.0 Homepage, Universal Login, RBAC & Calculator', () => {
  it('renders Attendify 2.0 landing page without separate teacher/admin login links', () => {
    mockUseAuth.mockReturnValue({ user: null, profile: null });
    renderWithProviders(<LandingPage />);

    expect(screen.getByText(/Attendance made smarter\./i)).toBeInTheDocument();
    expect(screen.getByText(/Smart Attendance\. Smarter Education\./i)).toBeInTheDocument();
    expect(screen.getByText(/Parth Deshmukh/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Request Demo/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Teacher Login/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Admin Console/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Calculator$/i }));
    expect(screen.getByText(/Sample Recovery Projection/i)).toBeInTheDocument();
  });

  it('renders single universal login page without role selection dropdown or buttons', () => {
    mockUseAuth.mockReturnValue({
      signIn: vi.fn(),
      user: null,
      profile: null,
      sessionExpired: false,
      clearSessionExpired: vi.fn(),
    });
    renderWithProviders(<LoginPage />);

    expect(screen.getByRole('heading', { name: /Welcome back/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Email Address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Remember me on this device/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create Student Account/i })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('computes correct server-role dashboard redirect paths for all 5 roles', () => {
    expect(getDashboardPathForRole('student')).toBe('/student/dashboard');
    expect(getDashboardPathForRole('teacher')).toBe('/teacher/dashboard');
    expect(getDashboardPathForRole('admin')).toBe('/admin/dashboard');
    expect(getDashboardPathForRole('hod')).toBe('/hod/dashboard');
    expect(getDashboardPathForRole('parent')).toBe('/parent/dashboard');
  });

  it('redirects unauthenticated users to /login and restricts unauthorized role routes', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      profile: null,
      teacher: null,
      student: null,
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/teacher/dashboard"
          element={
            <ProtectedRoute allowedRoles={['teacher']}>
              <div>Secret Teacher View</div>
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<div>Universal Login</div>} />
      </Routes>,
      ['/teacher/dashboard']
    );

    expect(screen.queryByText('Secret Teacher View')).not.toBeInTheDocument();
    expect(screen.getByText('Universal Login')).toBeInTheDocument();

    mockUseAuth.mockReturnValue({
      user: { id: 'u1' },
      profile: { id: 'u1', role: 'student', full_name: 'Student A', email: 's@example.edu', status: 'active' },
      teacher: null,
      student: { id: 's1', verification_status: 'verified', is_active: true },
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/admin/dashboard"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <div>Admin Secret</div>
            </ProtectedRoute>
          }
        />
        <Route path="/student/dashboard" element={<div>Student Dashboard</div>} />
      </Routes>,
      ['/admin/dashboard']
    );

    expect(screen.queryByText('Admin Secret')).not.toBeInTheDocument();
    expect(screen.getByText('Student Dashboard')).toBeInTheDocument();
  });

  it('renders student registration without linking to privileged teacher signup', () => {
    mockUseAuth.mockReturnValue({ signUpStudent: vi.fn() });
    renderWithProviders(<StudentRegisterPage />);

    expect(screen.getByRole('heading', { name: /Student Registration/i })).toBeInTheDocument();
    expect(screen.queryByText(/Teacher Signup/i)).not.toBeInTheDocument();
  });

  it('renders Advanced Attendance Predictor and computes dynamic recovery counts', () => {
    mockUseAuth.mockReturnValue({
      student: null,
      settings: { min_attendance_percentage: 75, late_policy: 'count_as_present' },
    });

    renderWithProviders(<StudentCalculatorPage />);
    const inputs = screen.getAllByRole('spinbutton');
    fireEvent.change(inputs[0], { target: { value: '20' } });
    fireEvent.change(inputs[1], { target: { value: '13' } });
    fireEvent.change(inputs[2], { target: { value: '75' } });

    expect(screen.getAllByText('65%').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('8 lecture(s)')).toBeInTheDocument();
  });

  it('safely renders StatusBadge when status is undefined or null', () => {
    render(
      <>
        <StatusBadge status={undefined} />
        <StatusBadge status={null} />
      </>
    );
    expect(screen.getAllByText('system').length).toBe(2);
  });

  it('redirects restricted OTP/MFA sessions on NativeBridgePage back to /login instead of calling /native/authorize', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    mockUseAuth.mockReturnValue({
      user: { id: 'stu-1' },
      profile: { id: 'stu-1', role: 'student', full_name: 'Student A', email: 's@example.edu', status: 'active' },
      loading: false,
      restricted: true,
      emailChallengeRequired: { challengeId: 'ch-1', maskedEmail: 's***@example.edu' },
      mfaFactorIdRequired: null,
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      settings: { require_admin_mfa: true },
      signOut: vi.fn().mockResolvedValue(undefined),
    });

    const bridgeUrl =
      '/auth/native-bridge?client_id=attendify_android&redirect_uri=com.attendify.app%3A%2F%2Fauth%2Fcallback&code_challenge=' +
      'a'.repeat(43) +
      '&code_challenge_method=S256&state=state_token_1234567890';

    renderWithProviders(
      <Routes>
        <Route path="/auth/native-bridge" element={<NativeBridgePage />} />
        <Route path="/login" element={<div>Login Verification Screen</div>} />
      </Routes>,
      [bridgeUrl]
    );

    expect(screen.getByText('Login Verification Screen')).toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/auth/native/authorize'))
    ).toBe(false);
    fetchSpy.mockRestore();
  });

  it('syncs session CSRF before POST /api/auth/native/authorize and avoids duplicate calls', async () => {
    const calls: Array<{ url: string; csrf?: string | null }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : (input as Request).url;
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({ url, csrf: headers?.['X-Attendify-CSRF'] ?? null });
      if (url.endsWith('/api/auth/session')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            restricted: false,
            csrfToken: 'fresh_csrf_token_abc',
            aalLevel: 'aal1',
            hasVerifiedMfa: false,
            profile: { id: 'stu-1', role: 'student', status: 'active', full_name: 'Student A' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/auth/native/authorize')) {
        return new Response(
          JSON.stringify({ ok: true, redirectUrl: 'com.attendify.app://auth/callback?code=c1&state=state_token_1234567890' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    mockUseAuth.mockReturnValue({
      user: { id: 'stu-1' },
      profile: { id: 'stu-1', role: 'student', full_name: 'Student A', email: 's@example.edu', status: 'active' },
      loading: false,
      restricted: false,
      emailChallengeRequired: null,
      mfaFactorIdRequired: null,
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      settings: { require_admin_mfa: true },
      signOut: vi.fn().mockResolvedValue(undefined),
    });

    const bridgeUrl =
      '/auth/native-bridge?client_id=attendify_android&redirect_uri=com.attendify.app%3A%2F%2Fauth%2Fcallback&code_challenge=' +
      'b'.repeat(43) +
      '&code_challenge_method=S256&state=state_token_1234567890';

    renderWithProviders(
      <Routes>
        <Route path="/auth/native-bridge" element={<NativeBridgePage />} />
        <Route path="/login" element={<div>Login Screen</div>} />
      </Routes>,
      [bridgeUrl]
    );

    await vi.waitFor(() => {
      expect(calls.some((c) => c.url.endsWith('/api/auth/native/authorize'))).toBe(true);
    });
    const authCalls = calls.filter((c) => c.url.endsWith('/api/auth/native/authorize'));
    expect(authCalls).toHaveLength(1);
    expect(authCalls[0].csrf).toBe('fresh_csrf_token_abc');
    fetchSpy.mockRestore();
  });
});
