import React, { Suspense, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import QRCode from 'qrcode';
import { ShieldAlert, Clock, KeyRound, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { evaluatePasswordStrength } from '../../utils/security';
import type { Profile, Student, Teacher, UserRole } from '../../types/database';
import { BrandedLoader } from '../ui/BrandLogo';
import { AppErrorBoundary } from '../ui/ErrorPages';
import { DashboardLayout } from '../layout/DashboardLayout';
import { PasswordStrengthField, OtpSixDigitInput } from '../auth/OtpAndPasswordWidgets';

export function isRoleProfileReady(
  profile: Profile | null,
  student: Student | null,
  teacher: Teacher | null
): boolean {
  if (!profile || profile.status !== 'active') return false;
  if (profile.role === 'teacher') {
    return Boolean(teacher && teacher.approval_status === 'approved' && teacher.is_active);
  }
  if (profile.role === 'student') {
    return Boolean(student && student.verification_status === 'verified' && student.is_active);
  }
  return true;
}

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  children?: React.ReactNode;
}

export function getDashboardPathForRole(role: UserRole | undefined): string {
  if (role === 'admin') return '/admin/dashboard';
  if (role === 'teacher') return '/teacher/dashboard';
  if (role === 'hod') return '/hod/dashboard';
  if (role === 'parent') return '/parent/dashboard';
  return '/student/dashboard';
}

export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const {
    user,
    profile,
    teacher,
    student,
    hodDepartments = [],
    parentLinks = [],
    settings,
    loading,
    restricted = false,
    authError,
    aalLevel = 'aal1',
    hasVerifiedMfa = false,
    signOut,
    updatePassword,
    setupMfaFactor,
    confirmMfaFactor,
    verifyMfaLogin,
    refreshAuthData,
  } = useAuth();
  const location = useLocation();

  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [passErr, setPassErr] = useState<string | null>(null);
  const [savingPass, setSavingPass] = useState(false);

  const [enrollQrDataUrl, setEnrollQrDataUrl] = useState<string | null>(null);
  const [enrollSecretManual, setEnrollSecretManual] = useState<string | null>(null);
  const [recoveryCodesShown, setRecoveryCodesShown] = useState<string[] | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [mfaErr, setMfaErr] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);

  if (loading) {
    return <BrandedLoader message="Verifying your workspace..." />;
  }

  if (!user || !profile || restricted) {
    if (authError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
          <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
            <ShieldAlert className="w-10 h-10 text-[#DC2626] mx-auto" />
            <h1 className="text-xl font-bold">Connection Issue</h1>
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">{authError}</p>
            <div className="flex justify-center gap-2">
              <button type="button" onClick={() => void refreshAuthData()} className="btn-primary">
                Retry
              </button>
              <a href="/login" className="btn-secondary">
                Sign In
              </a>
            </div>
          </div>
        </div>
      );
    }
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (['suspended', 'inactive', 'disabled', 'rejected'].includes(profile.status)) {
    return <Navigate to="/account/restricted" replace />;
  }

  if (
    ['pending_admin_approval', 'pending', 'pending_email_verification', 'pending_password_setup'].includes(
      profile.status
    )
  ) {
    return <Navigate to="/account/pending" replace />;
  }

  if (!allowedRoles.includes(profile.role)) {
    return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
  }

  // First-login password change gate
  if (profile.must_change_password) {
    const minLen = settings?.password_min_length ?? 12;
    const handleFirstLoginPassword = async (e: React.FormEvent) => {
      e.preventDefault();
      setPassErr(null);
      const strength = evaluatePasswordStrength(newPass, minLen);
      if (!strength.valid) {
        setPassErr(strength.feedback);
        return;
      }
      if (newPass !== confirmPass) {
        setPassErr('Passwords do not match.');
        return;
      }
      setSavingPass(true);
      const { error } = await updatePassword(newPass);
      setSavingPass(false);
      if (error) setPassErr(error);
    };

    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 space-y-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
            <KeyRound className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold">Password Update Required</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            For institutional security, please choose a strong password before continuing.
          </p>
          {passErr && <p className="text-xs text-[#DC2626]">{passErr}</p>}
          <form onSubmit={handleFirstLoginPassword} className="space-y-4">
            <PasswordStrengthField
              id="first-login-pass"
              label="New Password"
              value={newPass}
              onChange={setNewPass}
              confirmValue={confirmPass}
              onConfirmChange={setConfirmPass}
              minLength={minLen}
            />
            <div className="flex gap-2">
              <button type="submit" disabled={savingPass} className="btn-primary flex-1">
                {savingPass ? 'Updating...' : 'Update Password'}
              </button>
              <button type="button" onClick={() => void signOut()} className="btn-secondary">
                Sign Out
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Fail closed: require TOTP AAL2 whenever admin MFA policy is enabled (default true) OR factor is enrolled
  const adminMfaRequired = profile.role === 'admin' && (hasVerifiedMfa || settings?.require_admin_mfa !== false);
  if ((adminMfaRequired && aalLevel !== 'aal2') || recoveryCodesShown) {
    const handleStartEnroll = async () => {
      setMfaErr(null);
      setMfaBusy(true);
      const res = await setupMfaFactor();
      if (res.error || !res.otpauthUri) {
        setMfaBusy(false);
        setMfaErr(res.error ?? 'Could not initialize authenticator setup.');
        return;
      }
      const qrUrl = await QRCode.toDataURL(res.otpauthUri, { width: 220, margin: 1 });
      setEnrollQrDataUrl(qrUrl);
      setEnrollSecretManual(res.secretManual ?? null);
      setMfaBusy(false);
    };

    const handleConfirmMfa = async (e: React.FormEvent) => {
      e.preventDefault();
      setMfaErr(null);
      setMfaBusy(true);
      if (hasVerifiedMfa) {
        const res = await verifyMfaLogin(totpCode);
        setMfaBusy(false);
        if (res.error) setMfaErr(res.error);
        return;
      }
      const res = await confirmMfaFactor(totpCode);
      setMfaBusy(false);
      if (res.error) {
        setMfaErr(res.error);
        return;
      }
      if (res.recoveryCodes && res.recoveryCodes.length > 0) {
        setRecoveryCodesShown(res.recoveryCodes);
      }
    };

    if (recoveryCodesShown) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
          <div className="card-surface max-w-md w-full p-8 space-y-4">
            <h1 className="text-xl font-bold text-[#059669]">Save Your Single-Use Recovery Codes</h1>
            <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
              Store these recovery codes safely. Each code works once if you lose access to your authenticator app. They will not be shown again.
            </p>
            <div className="grid grid-cols-2 gap-2 p-4 rounded-xl elevated-surface font-mono text-xs font-semibold text-center">
              {recoveryCodesShown.map((rc) => (
                <div key={rc} className="py-1.5 px-2 rounded bg-white dark:bg-[#18181B] border border-[#E2E8F0] dark:border-[#3F3F46]">
                  {rc}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setRecoveryCodesShown(null)}
              className="btn-primary w-full"
            >
              I Have Saved These Codes &rarr; Enter Admin Console
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 space-y-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold">
            {hasVerifiedMfa ? 'Administrator MFA Step-Up Required' : 'Mandatory Administrator 2FA Setup'}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
            {hasVerifiedMfa
              ? 'Institutional policy requires TOTP AAL2 verification before opening privileged administrator actions.'
              : 'Administrator accounts require an authenticator app (Google Authenticator / Microsoft Authenticator / Authy) with encrypted TOTP protection.'}
          </p>
          {mfaErr && <p className="text-xs text-[#DC2626]">{mfaErr}</p>}

          {!hasVerifiedMfa && !enrollQrDataUrl ? (
            <div className="flex gap-2">
              <button type="button" onClick={() => void handleStartEnroll()} disabled={mfaBusy} className="btn-primary flex-1">
                {mfaBusy ? 'Generating Secret...' : 'Set Up Authenticator App'}
              </button>
              <button type="button" onClick={() => void signOut()} className="btn-secondary">
                Sign Out
              </button>
            </div>
          ) : (
            <form onSubmit={handleConfirmMfa} className="space-y-4">
              {enrollQrDataUrl && (
                <div className="space-y-2 text-center">
                  <div className="p-3 rounded-xl bg-white border border-[#E2E8F0] inline-block">
                    <img src={enrollQrDataUrl} alt="TOTP Setup QR Code" className="w-44 h-44" />
                  </div>
                  {enrollSecretManual && (
                    <p className="text-[11px] font-mono text-[#64748B] break-all">
                      Manual key: {enrollSecretManual}
                    </p>
                  )}
                </div>
              )}
              <OtpSixDigitInput value={totpCode} onChange={setTotpCode} disabled={mfaBusy} autoFocus />
              <div className="flex gap-2">
                <button type="submit" disabled={mfaBusy || totpCode.length < 6} className="btn-primary flex-1">
                  {mfaBusy ? 'Verifying...' : 'Verify & Unlock Admin Console'}
                </button>
                <button type="button" onClick={() => void signOut()} className="btn-secondary">
                  Sign Out
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  if (profile.role === 'parent' && settings?.enable_parent_portal === false) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-[#D97706] mx-auto" />
          <h1 className="text-xl font-bold">Parent Portal Disabled</h1>
          <p className="text-sm text-[#64748B]">Your institution currently has the Parent &amp; Guardian Portal disabled.</p>
          <button type="button" onClick={() => void signOut()} className="btn-primary mx-auto">Sign Out</button>
        </div>
      </div>
    );
  }

  if (profile.role === 'hod' && settings?.enable_hod_portal === false) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-[#D97706] mx-auto" />
          <h1 className="text-xl font-bold">HOD Portal Disabled</h1>
          <p className="text-sm text-[#64748B]">Department coordinator portal access is currently disabled by administrator settings.</p>
          <button type="button" onClick={() => void signOut()} className="btn-primary mx-auto">Sign Out</button>
        </div>
      </div>
    );
  }

  if (profile.role === 'hod' && hodDepartments.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <Clock className="w-10 h-10 text-[#D97706] mx-auto" />
          <h1 className="text-xl font-bold">Department Assignment Pending</h1>
          <p className="text-sm text-[#64748B]">An administrator must assign your HOD profile to at least one department.</p>
          <button type="button" onClick={() => void signOut()} className="btn-primary mx-auto">Sign Out</button>
        </div>
      </div>
    );
  }

  if (profile.role === 'parent' && parentLinks.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <Clock className="w-10 h-10 text-[#D97706] mx-auto" />
          <h1 className="text-xl font-bold">Student-Guardian Link Pending</h1>
          <p className="text-sm text-[#64748B]">Your guardian account awaits verified student linking by the administrator.</p>
          <div className="flex justify-center gap-2">
            <button type="button" onClick={() => void refreshAuthData()} className="btn-secondary">Refresh</button>
            <button type="button" onClick={() => void signOut()} className="btn-primary">Sign Out</button>
          </div>
        </div>
      </div>
    );
  }

  if (profile.role === 'teacher' && (!teacher || teacher.approval_status !== 'approved' || !teacher.is_active)) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <Clock className="w-10 h-10 text-[#D97706] mx-auto" />
          <h1 className="text-xl font-bold">Faculty Record Verification Incomplete</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Your faculty workspace record could not be loaded or is still pending active institutional assignment.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => void refreshAuthData()} className="btn-primary">
              Retry Sync
            </button>
            <button type="button" onClick={() => void signOut()} className="btn-secondary">
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (profile.role === 'student' && (!student || student.verification_status !== 'verified' || !student.is_active)) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <Clock className="w-10 h-10 text-[#D97706] mx-auto" />
          <h1 className="text-xl font-bold">Student Enrollment Sync Required</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Your verified student enrollment details are still loading or require institutional confirmation.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => void refreshAuthData()} className="btn-primary">
              Retry Sync
            </button>
            <button type="button" onClick={() => void signOut()} className="btn-secondary">
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <DashboardLayout role={profile.role}>
      <AppErrorBoundary>
        <Suspense
          fallback={
            <div className="space-y-4 py-4">
              <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-zinc-800 animate-pulse" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-24 rounded-xl bg-slate-200 dark:bg-zinc-800 animate-pulse" />
                ))}
              </div>
            </div>
          }
        >
          {children ?? <Outlet />}
        </Suspense>
      </AppErrorBoundary>
    </DashboardLayout>
  );
}
