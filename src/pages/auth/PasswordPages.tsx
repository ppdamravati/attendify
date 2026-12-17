import React, { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, KeyRound, MailCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { evaluatePasswordStrength, maskEmailAddress } from '../../utils/security';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { TurnstileWidget } from '../../components/ui/TurnstileWidget';
import { OtpSixDigitInput, PasswordStrengthField } from '../../components/auth/OtpAndPasswordWidgets';
import { isNativeAndroid, startNativePkceBrowserFlow } from '../../lib/native';

export function ForgotPasswordPage() {
  const { sendPasswordReset, verifyRecoveryOtp, completeRecoveryReset, settings } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [step, setStep] = useState<'email' | 'otp' | 'reset' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>(undefined);
  const [resetSignal, setResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleVerify = useCallback((token: string) => setTurnstileToken(token), []);
  const handleExpire = useCallback(() => setTurnstileToken(undefined), []);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await sendPasswordReset(email, turnstileToken);
    setSubmitting(false);
    setResetSignal((c) => c + 1);
    setTurnstileToken(undefined);

    if (res.error) {
      setErrorMsg(res.error);
      return;
    }

    setChallengeId(res.challengeId ?? '');
    setMaskedEmail(res.maskedEmail ?? maskEmailAddress(email));
    setStep('otp');
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await verifyRecoveryOtp(challengeId, email, otp);
    setSubmitting(false);
    if (res.error || !res.recoveryToken) {
      setErrorMsg(res.error ?? 'Invalid or expired recovery code.');
      return;
    }
    setRecoveryToken(res.recoveryToken);
    setStep('reset');
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const strength = evaluatePasswordStrength(newPassword, settings?.password_min_length ?? 12);
    if (!strength.valid) {
      setErrorMsg(strength.feedback);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    const res = await completeRecoveryReset(email, recoveryToken, newPassword);
    setSubmitting(false);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    showToast('Password updated and active sessions revoked', { variant: 'success' });
    setStep('done');
  };

  if (isNativeAndroid()) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="w-full max-w-md space-y-6">
          <div className="flex items-center justify-between">
            <Link to="/login" className="inline-flex items-center gap-1.5 text-sm text-[#64748B] hover:text-[#0F172A] dark:hover:text-white">
              <ArrowLeft className="w-4 h-4" />
              Back to Login
            </Link>
            <BrandLogo />
          </div>
          <div className="card-surface p-7 shadow-card space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-lg font-bold">Password Recovery</h1>
                <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                  Opens securely in your system browser for Cloudflare Turnstile verification and OTP reset.
                </p>
              </div>
            </div>
            {errorMsg && (
              <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300">
                {errorMsg}
              </div>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setErrorMsg(null);
                setSubmitting(true);
                try {
                  await startNativePkceBrowserFlow('/forgot-password');
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Unable to launch system browser.');
                } finally {
                  setSubmitting(false);
                }
              }}
              className="w-full py-3 rounded-xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold text-sm transition-colors disabled:opacity-60"
            >
              {submitting ? 'Opening Browser...' : 'Reset Password in Browser'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/login" className="inline-flex items-center gap-1.5 text-sm text-[#64748B] hover:text-[#0F172A] dark:hover:text-white">
            <ArrowLeft className="w-4 h-4" />
            Back to Login
          </Link>
          <BrandLogo />
        </div>
        <div className="card-surface p-7 shadow-card space-y-4">
          {step === 'email' && (
            <form onSubmit={handleStart} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold">Recover Password</h1>
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    Enter your institutional email to receive a 6-digit recovery code.
                  </p>
                </div>
              </div>
              {errorMsg && <p role="alert" className="text-xs text-[#DC2626]">{errorMsg}</p>}
              <div>
                <label htmlFor="reset-email" className="block text-xs font-semibold mb-1.5">
                  Institutional Email
                </label>
                <input
                  id="reset-email"
                  type="email"
                  inputMode="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@institution.edu"
                  className="input-field"
                />
              </div>
              <TurnstileWidget action="recovery_start" onVerify={handleVerify} onExpire={handleExpire} resetSignal={resetSignal} />
              <button type="submit" disabled={submitting} className="btn-primary w-full">
                {submitting ? 'Sending Recovery Code...' : 'Send Recovery Code'}
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
                  <MailCheck className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold">Recovery Request Received</h1>
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    If an institutional account matches <span className="font-semibold">{maskedEmail}</span>, a 6-digit code was dispatched.
                  </p>
                </div>
              </div>
              {errorMsg && <p role="alert" className="text-xs text-[#DC2626]">{errorMsg}</p>}
              <OtpSixDigitInput value={otp} onChange={setOtp} disabled={submitting} autoFocus />
              <button type="submit" disabled={submitting || otp.length < 6} className="btn-primary w-full">
                {submitting ? 'Verifying...' : 'Verify Recovery Code'}
              </button>
            </form>
          )}

          {step === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <h1 className="text-lg font-bold">Set a New Password</h1>
              {errorMsg && <p role="alert" className="text-xs text-[#DC2626]">{errorMsg}</p>}
              <PasswordStrengthField
                id="recovery-pass"
                label="New Password"
                value={newPassword}
                onChange={setNewPassword}
                confirmValue={confirmPassword}
                onConfirmChange={setConfirmPassword}
                minLength={settings?.password_min_length ?? 12}
              />
              <button type="submit" disabled={submitting} className="btn-primary w-full">
                {submitting ? 'Updating Password...' : 'Reset Password'}
              </button>
            </form>
          )}

          {step === 'done' && (
            <div className="text-center space-y-3 py-3">
              <CheckCircle2 className="w-10 h-10 text-[#059669] mx-auto" />
              <h1 className="text-lg font-bold">Password Updated</h1>
              <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
                Your password has been changed cleanly and all active sessions have been signed out.
              </p>
              <button type="button" onClick={() => navigate('/login')} className="btn-primary w-full">
                Sign In with New Password
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const { updatePassword, settings } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const minLen = settings?.password_min_length ?? 12;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const strength = evaluatePasswordStrength(password, minLen);
    if (!strength.valid) {
      setErrorMsg(strength.feedback);
      return;
    }
    if (password !== confirm) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setSaving(true);
    const { error } = await updatePassword(password);
    setSaving(false);
    if (error) {
      setErrorMsg(error);
      return;
    }
    showToast('Password updated and other devices signed out', { variant: 'success' });
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="w-full max-w-md card-surface p-7 shadow-card space-y-4">
        <BrandLogo />
        <h1 className="text-lg font-bold">Choose a New Password</h1>
        <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
          Updating your password automatically revokes other active sessions.
        </p>
        {errorMsg && (
          <div role="alert" className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-[#DC2626]">
            {errorMsg}
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <PasswordStrengthField
            id="new-pass"
            label="New Password"
            value={password}
            onChange={setPassword}
            confirmValue={confirm}
            onConfirmChange={setConfirm}
            minLength={minLen}
          />
          <button type="submit" disabled={saving} className="btn-primary w-full">
            {saving ? 'Updating Password...' : 'Update Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
