import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '../src/contexts/ThemeContext';
import { ToastProvider } from '../src/contexts/ToastContext';
import { ConnectivityProvider } from '../src/contexts/ConnectivityContext';
import { ProtectedRoute } from '../src/components/routes/ProtectedRoute';
import { StudentRegisterPage } from '../src/pages/auth/StudentRegisterPage';
import { ForgotPasswordPage } from '../src/pages/auth/PasswordPages';
import { AccountPendingPage } from '../src/pages/auth/AccountStatusPages';
import { OtpSixDigitInput } from '../src/components/auth/OtpAndPasswordWidgets';
import { evaluatePasswordStrength, maskEmailAddress } from '../src/utils/security';
import {
  computeOtpHmac,
  constantTimeEqualHex,
  createTotpSetup,
  decryptMfaSecret,
  encryptMfaSecret,
  generateNumericOtp,
  generateRecoveryCodes,
  hashPasswordArgon2id,
  verifyPasswordArgon2id,
  verifyTotpCode,
} from '../server/lib/crypto';
import { renderAttendifyEmail } from '../server/services/emailTemplates';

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

describe('Attendify 5.0 Server Crypto, Auth, OTP, MFA, Email Templates & RBAC', () => {
  it('hashes and verifies passwords with Argon2id ($argon2id$ PHC format)', async () => {
    const hash = await hashPasswordArgon2id('CorrectHorseBatteryStaple!2026');
    expect(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(await verifyPasswordArgon2id('CorrectHorseBatteryStaple!2026', hash)).toBe(true);
    expect(await verifyPasswordArgon2id('WrongPassword!2026', hash)).toBe(false);
  });

  it('binds HMAC-SHA256 OTPs strictly to purpose, email, and challengeId', () => {
    const otp = generateNumericOtp();
    expect(otp).toMatch(/^\d{6}$/);
    const hmac1 = computeOtpHmac('registration', 'student@edu.in', 'ch-1', otp);
    const hmacSame = computeOtpHmac('registration', 'STUDENT@edu.in ', 'ch-1', otp);
    const hmacWrongPurpose = computeOtpHmac('password_recovery', 'student@edu.in', 'ch-1', otp);
    const hmacWrongChallenge = computeOtpHmac('registration', 'student@edu.in', 'ch-2', otp);

    expect(constantTimeEqualHex(hmac1, hmacSame)).toBe(true);
    expect(constantTimeEqualHex(hmac1, hmacWrongPurpose)).toBe(false);
    expect(constantTimeEqualHex(hmac1, hmacWrongChallenge)).toBe(false);
  });

  it('encrypts/decrypts TOTP MFA secrets with AES-256-GCM, verifies codes, and blocks TOTP replay', async () => {
    const { secretBase32, otpauthUri } = createTotpSetup('admin@edu.in');
    expect(otpauthUri).toContain('otpauth://totp/Attendify');

    const encrypted = encryptMfaSecret(secretBase32);
    expect(encrypted.encryptedSecret).not.toBe(secretBase32);
    const decrypted = decryptMfaSecret(encrypted.encryptedSecret, encrypted.iv, encrypted.authTag);
    expect(decrypted).toBe(secretBase32);

    const { TOTP, Secret } = await import('otpauth');
    const code = new TOTP({ issuer: 'Attendify', algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secretBase32) }).generate();

    const firstCheck = verifyTotpCode(secretBase32, code, null);
    expect(firstCheck.valid).toBe(true);
    expect(firstCheck.timestep).not.toBeNull();

    // Replay check within same timestep must be blocked
    const replayCheck = verifyTotpCode(secretBase32, code, firstCheck.timestep);
    expect(replayCheck.valid).toBe(false);
    expect(replayCheck.replayed).toBe(true);

    const recovery = generateRecoveryCodes(8);
    expect(recovery).toHaveLength(8);
    expect(recovery[0]).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  });

  it('renders responsive HTML & plain-text Brevo templates while escaping injected HTML', () => {
    const rendered = renderAttendifyEmail(
      'account_rejected',
      { firstName: '<script>alert(1)</script>', guidance: 'Check <img src=x onerror=alert(1)> PRN' },
      'https://attendify-olive-eta.vercel.app'
    );
    expect(rendered.htmlContent).not.toContain('<script>');
    expect(rendered.htmlContent).not.toContain('<img src=x');
    expect(rendered.htmlContent).toContain('max-width:600px');
    expect(rendered.textContent).toContain('Guidance:');
  });

  it('enforces minimum 12-character passwords, rejects common passwords, and supports 64+ passphrases', () => {
    expect(evaluatePasswordStrength('Short1!').valid).toBe(false);
    expect(evaluatePasswordStrength('password1234').valid).toBe(false);
    expect(evaluatePasswordStrength('ValidPass123!@#').valid).toBe(true);
    const longPassphrase = 'amber river mountain forest galaxy notebook candle telescope summit!';
    expect(longPassphrase.length).toBeGreaterThan(64);
    expect(evaluatePasswordStrength(longPassphrase).valid).toBe(true);
  });

  it('masks email addresses consistently without exposing full local-part', () => {
    expect(maskEmailAddress('aarav.sharma@college.edu')).toBe('aa******@college.edu');
  });

  it('supports 6-digit numeric OTP paste cleanly', () => {
    const onChange = vi.fn();
    render(<OtpSixDigitInput value="" onChange={onChange} />);
    const inputs = screen.getAllByRole('textbox');
    expect(inputs).toHaveLength(6);

    fireEvent.paste(inputs[0], {
      clipboardData: { getData: () => '482910' },
    });
    expect(onChange).toHaveBeenCalledWith('482910');
  });

  it('prevents password entry in Stage 1 of student registration before OTP verification', () => {
    mockUseAuth.mockReturnValue({
      startStudentOtpSignup: vi.fn(),
      verifyStudentSignupOtp: vi.fn(),
      completeStudentSignupPassword: vi.fn(),
      resendStudentOtp: vi.fn(),
      profile: null,
      settings: null,
    });
    renderWithProviders(<StudentRegisterPage />);

    expect(screen.getByText(/Stage 1 of 4/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^New Password$/i)).not.toBeInTheDocument();
  });

  it('blocks pending_admin_approval students from dashboards and renders approval review tracker', () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'u-test', email_confirmed_at: '2026-12-01T00:00:00Z' },
      profile: {
        id: 'u-test',
        role: 'student',
        full_name: 'Test Student',
        email: 't@edu.in',
        status: 'pending_admin_approval',
        email_verified_at: '2026-12-01T00:00:00Z',
        password_set_at: '2026-12-01T00:05:00Z',
        created_at: '2026-12-01T00:00:00Z',
      },
      application: { application_ref: 'APP-ABC12345', created_at: '2026-12-01T00:00:00Z' },
      student: null,
      teacher: null,
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/student/dashboard"
          element={
            <ProtectedRoute allowedRoles={['student']}>
              <div>Protected Student Attendance</div>
            </ProtectedRoute>
          }
        />
        <Route path="/account/pending" element={<AccountPendingPage />} />
      </Routes>,
      ['/student/dashboard']
    );

    expect(screen.queryByText('Protected Student Attendance')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Your application is under review\./i })).toBeInTheDocument();
    expect(screen.getByText('APP-ABC12345')).toBeInTheDocument();
  });

  it('enforces mandatory TOTP MFA step-up when admin has require_admin_mfa enabled without AAL2', () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'admin-1' },
      profile: { id: 'admin-1', role: 'admin', full_name: 'Admin', email: 'a@edu.in', status: 'active' },
      settings: { require_admin_mfa: true },
      aalLevel: 'aal1',
      hasVerifiedMfa: true,
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/admin/security-center"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <div>Secret Admin Security Center</div>
            </ProtectedRoute>
          }
        />
      </Routes>,
      ['/admin/security-center']
    );

    expect(screen.queryByText('Secret Admin Security Center')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Administrator MFA Step-Up Required/i })).toBeInTheDocument();
  });

  it('fails closed and forces Mandatory Administrator 2FA Setup when admin has missing MFA enrollment', () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'admin-2' },
      profile: { id: 'admin-2', role: 'admin', full_name: 'Admin 2', email: 'a2@edu.in', status: 'active' },
      settings: {},
      aalLevel: 'aal1',
      hasVerifiedMfa: false,
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/admin/security-center"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <div>Secret Admin Security Center</div>
            </ProtectedRoute>
          }
        />
      </Routes>,
      ['/admin/security-center']
    );

    expect(screen.queryByText('Secret Admin Security Center')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Mandatory Administrator 2FA Setup/i })).toBeInTheDocument();
  });

  it('renders generic forgot-password recovery message without confirming email existence', async () => {
    mockUseAuth.mockReturnValue({
      sendPasswordReset: vi.fn().mockResolvedValue({ error: null, challengeId: 'c1', maskedEmail: 'no***@college.edu' }),
    });
    renderWithProviders(<ForgotPasswordPage />);

    fireEvent.change(screen.getByLabelText(/Institutional Email/i), { target: { value: 'nobody@college.edu' } });
    fireEvent.submit(screen.getByRole('button', { name: /Send Recovery Code/i }).closest('form')!);

    expect(await screen.findByText(/Recovery Request Received/i)).toBeInTheDocument();
    expect(screen.getByText(/If an institutional account matches/i)).toBeInTheDocument();
  });
});
