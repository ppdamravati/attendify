import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ExternalLink, Eye, EyeOff, Lock, Mail, MailCheck, ShieldCheck, Smartphone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { isNativeAndroid, isNativeApp, startNativePkceBrowserFlow } from '../../lib/native';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { ConnectivityBanner } from '../../components/ui/ConnectivityBanner';
import { isTurnstileConfigured, TurnstileWidget } from '../../components/ui/TurnstileWidget';
import { OtpSixDigitInput } from '../../components/auth/OtpAndPasswordWidgets';
import { getDashboardPathForRole } from '../../components/routes/ProtectedRoute';

export function LoginPage() {
  const {
    signIn,
    verifyMfaLogin,
    verifyLoginEmailOtp,
    signInWithNativeBrowser,
    signOut,
    mfaFactorIdRequired,
    emailChallengeRequired,
    loginCaptchaRequired,
    restricted = false,
    user,
    profile,
    sessionExpired,
    clearSessionExpired,
  } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nativeNext = searchParams.get('native_next');
  const safeNativeNext = nativeNext && nativeNext.startsWith('/auth/native-bridge?') ? nativeNext : null;
  const nativeApp = isNativeApp();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>(undefined);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const routeByStatusAndRole = useCallback(
    (role?: string, status?: string) => {
      if (status && status !== 'active') {
        if (['suspended', 'inactive', 'disabled', 'rejected'].includes(status)) {
          return '/account/restricted';
        }
        return '/account/pending';
      }
      return getDashboardPathForRole(role as Parameters<typeof getDashboardPathForRole>[0]);
    },
    []
  );

  useEffect(() => {
    if (user && profile && !restricted && !mfaFactorIdRequired && !emailChallengeRequired) {
      if (safeNativeNext && !nativeApp) {
        navigate(safeNativeNext, { replace: true });
        return;
      }
      navigate(routeByStatusAndRole(profile.role, profile.status), { replace: true });
    }
  }, [user, profile, restricted, mfaFactorIdRequired, emailChallengeRequired, navigate, routeByStatusAndRole, safeNativeNext, nativeApp]);

  const handleTurnstileVerify = useCallback((token: string) => setTurnstileToken(token), []);
  const handleTurnstileExpire = useCallback(() => setTurnstileToken(undefined), []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    clearSessionExpired?.();

    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    const res = await signIn(email, password, rememberMe, turnstileToken);
    setSubmitting(false);
    setTurnstileResetSignal((c) => c + 1);
    setTurnstileToken(undefined);

    if (res.error) {
      setErrorMsg(res.error);
      if (res.accountStatus === 'suspended') {
        navigate('/account/restricted');
      }
      return;
    }

    if (res.mfaRequired) {
      setInfoMsg('Enter the 6-digit code from your authenticator app or a single-use recovery code.');
      return;
    }

    if (res.emailChallengeRequired) {
      setInfoMsg(`Verification code sent to ${res.emailChallengeRequired.maskedEmail}.`);
      return;
    }

    showToast('Welcome back', { variant: 'success' });
    if (safeNativeNext && !nativeApp) {
      navigate(safeNativeNext, { replace: true });
      return;
    }
    navigate(routeByStatusAndRole(res.role, res.accountStatus), { replace: true });
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await verifyMfaLogin(mfaCode);
    setSubmitting(false);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    if (res.emailChallengeRequired) {
      setInfoMsg(`Security verification sent to ${res.emailChallengeRequired.maskedEmail}.`);
      return;
    }
    showToast('Two-factor verification passed', { variant: 'success' });
    if (safeNativeNext && !nativeApp) {
      navigate(safeNativeNext, { replace: true });
      return;
    }
    navigate(getDashboardPathForRole(res.role), { replace: true });
  };

  const handleEmailChallengeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await verifyLoginEmailOtp(emailOtpCode);
    setSubmitting(false);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    showToast('Device verified', { variant: 'success' });
    if (safeNativeNext && !nativeApp) {
      navigate(safeNativeNext, { replace: true });
      return;
    }
    navigate(getDashboardPathForRole(res.role), { replace: true });
  };

  const handleLaunchNativeAuth = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    const res = await signInWithNativeBrowser();
    setSubmitting(false);
    if (res.error) {
      setErrorMsg(res.error);
    }
  };

  return (
    <div className="min-h-screen pt-safe pb-safe flex flex-col bg-[#F8FAFC] dark:bg-[#09090B]">
      <ConnectivityBanner />

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2">
        <div className="hidden lg:flex flex-col justify-between p-12 bg-[#0B1222] dark:bg-[#111827] text-white border-r border-slate-800 dark:border-[#3F3F46] relative overflow-hidden">
          <div className="pointer-events-none absolute -top-28 -left-24 w-96 h-96 rounded-full bg-indigo-500/20 blur-3xl animate-floatSlow" />
          <div className="pointer-events-none absolute -bottom-28 -right-24 w-96 h-96 rounded-full bg-emerald-500/15 blur-3xl animate-floatAlt" />
          <div className="relative flex items-center justify-between">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#4F46E5] flex items-center justify-center">
                <span className="font-display font-bold text-white text-lg">A</span>
              </div>
              <div>
                <p className="font-display font-bold text-lg leading-none">Attendify</p>
                <p className="text-[11px] text-slate-400">Your classroom. Connected.</p>
              </div>
            </Link>
            <Link to="/" className="text-xs font-medium text-slate-400 hover:text-white transition-colors">
              &larr; Back to website
            </Link>
          </div>

          <div className="max-w-md space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-[#818CF8] text-xs font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              Independent Argon2id &amp; HttpOnly Cookie Security
            </div>
            <h2 className="font-display text-3xl font-bold leading-tight">
              Attendance, intelligently simplified.
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Sign in once with your institutional email and password. Attendify verifies your credentials, account status, device trust, and authorized role automatically.
            </p>

            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-medium">Sample Academic Snapshot</span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-semibold">
                  Protected Workspace
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-2.5 rounded-lg bg-slate-800/70">
                  <p className="text-[11px] text-slate-400">Overall</p>
                  <p className="text-lg font-bold tabular-metrics">88.4%</p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-800/70">
                  <p className="text-[11px] text-slate-400">Conducted</p>
                  <p className="text-lg font-bold tabular-metrics">112</p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-800/70">
                  <p className="text-[11px] text-slate-400">Status</p>
                  <p className="text-lg font-bold text-emerald-400">Good</p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Argon2id + TOTP MFA + Brevo Verification</span>
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-500">
            &copy; {new Date().getFullYear()} Attendify. Protected academic environment.
          </p>
        </div>

        <div className="flex flex-col justify-center items-center p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-10 relative overflow-hidden">
          <div className="pointer-events-none lg:hidden absolute -top-20 -right-20 w-64 h-64 rounded-full bg-indigo-500/10 blur-3xl animate-floatSlow" />
          <div className="w-full max-w-md space-y-6 relative animate-pageEnter">
            <div className="flex lg:hidden items-center justify-between">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A]"
              >
                <ArrowLeft className="w-4 h-4" />
                Home
              </Link>
              <BrandLogo showTagline />
            </div>

            <div className="card-surface p-6 sm:p-8 shadow-card space-y-6 relative overflow-hidden">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#4F46E5] via-[#6366F1] to-[#10B981]" />
              <div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A] dark:text-[#FAFAFA]">
                  Welcome back
                </h1>
                <p className="mt-1 text-sm text-[#64748B] dark:text-[#A1A1AA]">
                  Sign in with your institutional email to continue.
                </p>
              </div>

              {sessionExpired && (
                <div
                  role="status"
                  className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] dark:text-amber-300"
                >
                  Your previous session expired. Please sign in again to continue.
                </div>
              )}

              {infoMsg && (
                <div
                  role="status"
                  className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-[#059669] dark:text-emerald-300"
                >
                  {infoMsg}
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300"
                >
                  {errorMsg}
                </div>
              )}

              {nativeApp && isNativeAndroid() ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/30 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">
                      <Smartphone className="w-4 h-4 shrink-0" />
                      Secure Browser Verification (PKCE + Keystore)
                    </div>
                    <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">
                      Attendify opens an encrypted Chrome tab to complete Cloudflare Turnstile, Argon2id sign-in, student trusted-device verification, or admin TOTP MFA, then returns you safely to the app.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleLaunchNativeAuth()}
                    disabled={submitting}
                    className="btn-primary w-full"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {submitting ? 'Opening Secure Sign-In...' : 'Continue with Attendify Sign-In'}
                  </button>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void startNativePkceBrowserFlow('/register')}
                      className="btn-secondary text-xs py-2.5"
                    >
                      Register Student
                    </button>
                    <button
                      type="button"
                      onClick={() => void startNativePkceBrowserFlow('/forgot-password')}
                      className="btn-secondary text-xs py-2.5"
                    >
                      Forgot Password
                    </button>
                  </div>
                </div>
              ) : mfaFactorIdRequired ? (
                <form onSubmit={handleMfaSubmit} className="space-y-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#4F46E5]">
                    <ShieldCheck className="w-4 h-4" />
                    Authenticator App or Recovery Code
                  </div>
                  <input
                    type="text"
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456 or XXXX-XXXX"
                    className="input-field font-mono text-center text-lg tracking-widest"
                  />
                  <button type="submit" disabled={submitting || !mfaCode.trim()} className="btn-primary w-full">
                    {submitting ? 'Verifying...' : 'Verify & Sign In'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      setErrorMsg(null);
                      setInfoMsg(null);
                      await signOut().catch(() => undefined);
                    }}
                    className="btn-secondary w-full text-xs"
                  >
                    Use a different account
                  </button>
                </form>
              ) : emailChallengeRequired ? (
                <form onSubmit={handleEmailChallengeSubmit} className="space-y-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#4F46E5]">
                    <MailCheck className="w-4 h-4" />
                    Verify Your Sign-In
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    Enter the 6-digit verification code sent via Brevo to <strong>{emailChallengeRequired.maskedEmail}</strong>.
                  </p>
                  <OtpSixDigitInput value={emailOtpCode} onChange={setEmailOtpCode} disabled={submitting} autoFocus />
                  <button type="submit" disabled={submitting || emailOtpCode.length < 6} className="btn-primary w-full">
                    {submitting ? 'Verifying Device...' : 'Verify Device & Continue'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      setErrorMsg(null);
                      setInfoMsg(null);
                      setEmailOtpCode('');
                      await signOut().catch(() => undefined);
                    }}
                    className="btn-secondary w-full text-xs"
                  >
                    Start fresh / Sign in again
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="login-email" className="block text-xs font-semibold mb-1.5">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA] absolute left-3.5 top-3.5" />
                      <input
                        id="login-email"
                        type="email"
                        inputMode="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@institution.edu"
                        className="input-field pl-10"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="login-password" className="block text-xs font-semibold">
                        Password
                      </label>
                      <Link
                        to="/forgot-password"
                        className="text-xs font-medium text-[#4F46E5] dark:text-[#818CF8] hover:underline"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA] absolute left-3.5 top-3.5" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="input-field pl-10 pr-11"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((p) => !p)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1.5 p-2 rounded-lg text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-white"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {(isTurnstileConfigured() || loginCaptchaRequired) && (
                    <TurnstileWidget
                      action="login"
                      onVerify={handleTurnstileVerify}
                      onExpire={handleTurnstileExpire}
                      resetSignal={turnstileResetSignal}
                    />
                  )}

                  <label className="flex items-center gap-2.5 text-xs text-[#64748B] dark:text-[#A1A1AA] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#4F46E5]"
                    />
                    <span>Remember me on this device</span>
                  </label>

                  <button type="submit" disabled={submitting} className="btn-primary w-full">
                    {submitting ? 'Signing in...' : 'Sign In'}
                  </button>
                </form>
              )}

              <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#3F3F46] space-y-2 text-center">
                {!(nativeApp && isNativeAndroid()) && (
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    New student?{' '}
                    <Link
                      to="/register"
                      className="font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline"
                    >
                      Create Student Account
                    </Link>
                  </p>
                )}
                <div className="flex items-center justify-center gap-3 text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
                  <Link to="/privacy" className="inline-flex items-center py-2 px-2 hover:underline">
                    Privacy Policy
                  </Link>
                  <span>&middot;</span>
                  <Link to="/terms" className="inline-flex items-center py-2 px-2 hover:underline">
                    Terms of Use
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
