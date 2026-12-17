import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  GraduationCap,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { evaluatePasswordStrength, maskEmailAddress } from '../../utils/security';
import type { AcademicYear, Course, Division, Semester } from '../../types/database';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { ConnectivityBanner } from '../../components/ui/ConnectivityBanner';
import { isTurnstileConfigured, TurnstileWidget } from '../../components/ui/TurnstileWidget';
import { OtpSixDigitInput, PasswordStrengthField } from '../../components/auth/OtpAndPasswordWidgets';
import { isNativeAndroid, startNativePkceBrowserFlow } from '../../lib/native';

type RegistrationStep = 'info' | 'otp' | 'password';
type OtpUiState = 'idle' | 'verifying' | 'verified' | 'incorrect' | 'expired' | 'locked' | 'delivery_error';

export function StudentRegisterPage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const [courses, setCourses] = useState<Course[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);

  const [step, setStep] = useState<RegistrationStep>('info');
  const [fullName, setFullName] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [prnNumber, setPrnNumber] = useState('');
  const [email, setEmail] = useState('');
  const [courseId, setCourseId] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [divisionId, setDivisionId] = useState('');

  // Server-bound OTP challenge & short-lived registration authorization token (held strictly in React memory)
  const [challengeId, setChallengeId] = useState<string>('');
  const [maskedEmail, setMaskedEmail] = useState<string>('');
  const [registrationToken, setRegistrationToken] = useState<string>('');
  const [otpCode, setOtpCode] = useState('');
  const [otpExpirySec, setOtpExpirySec] = useState(300);
  const [resendCooldownSec, setResendCooldownSec] = useState(60);
  const [otpState, setOtpState] = useState<OtpUiState>('idle');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>(undefined);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (auth.profile?.status === 'pending_admin_approval') {
      navigate('/account/pending', { replace: true });
    }
  }, [auth.profile, navigate]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    Promise.all([
      supabase.from('courses').select('*').order('name'),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
      supabase.from('semesters').select('*').order('semester_number'),
      supabase.from('divisions').select('*').order('name'),
    ]).then(([cRes, ayRes, sRes, dRes]) => {
      if (cRes.data) setCourses(cRes.data as Course[]);
      if (ayRes.data) setAcademicYears(ayRes.data as AcademicYear[]);
      if (sRes.data) setSemesters(sRes.data as Semester[]);
      if (dRes.data) setDivisions(dRes.data as Division[]);
    });
  }, []);

  useEffect(() => {
    if (step !== 'otp') return;
    const timer = window.setInterval(() => {
      setOtpExpirySec((s) => {
        if (s <= 1) {
          setOtpState((prev) => (prev === 'verified' ? prev : 'expired'));
          return 0;
        }
        return s - 1;
      });
      setResendCooldownSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const filteredSemesters = semesters.filter(
    (s) => (!courseId || s.course_id === courseId) && (!academicYearId || s.academic_year_id === academicYearId)
  );
  const filteredDivisions = divisions.filter((d) => !semesterId || d.semester_id === semesterId);

  const studentInfo = {
    fullName,
    rollNumber,
    prnNumber,
    email,
    courseId,
    academicYearId,
    semesterId,
    divisionId,
  };

  const handleTurnstileVerify = useCallback((token: string) => setTurnstileToken(token), []);
  const handleTurnstileExpire = useCallback(() => setTurnstileToken(undefined), []);

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (
      !fullName.trim() ||
      !rollNumber.trim() ||
      !prnNumber.trim() ||
      !email.trim() ||
      !courseId ||
      !academicYearId ||
      !semesterId ||
      !divisionId
    ) {
      setErrorMsg('Please complete all required personal and academic fields.');
      return;
    }

    setSubmitting(true);
    const res = await auth.startStudentOtpSignup(studentInfo, turnstileToken);
    setSubmitting(false);
    setTurnstileResetSignal((c) => c + 1);
    setTurnstileToken(undefined);

    if (res.error || !res.challengeId) {
      setErrorMsg(res.error ?? 'Failed to dispatch verification email via Brevo.');
      return;
    }

    setChallengeId(res.challengeId);
    setMaskedEmail(res.maskedEmail ?? maskEmailAddress(email));
    setOtpCode('');
    setOtpState('idle');
    setOtpExpirySec(res.expiresInSeconds ?? 300);
    setResendCooldownSec(res.resendCooldownSeconds ?? 60);
    setStep('otp');
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!/^\d{6}$/.test(otpCode)) {
      setOtpState('incorrect');
      setErrorMsg('Please enter all 6 numeric digits from your verification email.');
      return;
    }

    setSubmitting(true);
    setOtpState('verifying');
    const res = await auth.verifyStudentSignupOtp(challengeId, email, otpCode);
    setSubmitting(false);

    if (res.error || !res.registrationToken) {
      if (res.code === 'EXPIRED') setOtpState('expired');
      else if (res.code === 'MAX_ATTEMPTS') setOtpState('locked');
      else setOtpState('incorrect');
      setErrorMsg(res.error ?? 'Verification code could not be confirmed.');
      return;
    }

    setOtpState('verified');
    setRegistrationToken(res.registrationToken);
    setStep('password');
  };

  const handleResendOtp = async () => {
    if (resendCooldownSec > 0 || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    const firstName = fullName.trim().split(/\s+/)[0] || 'Student';
    const res = await auth.resendStudentOtp(email, firstName, turnstileToken);
    setSubmitting(false);
    setTurnstileResetSignal((n) => n + 1);
    setTurnstileToken(undefined);

    if (res.error || !res.challengeId) {
      setOtpState('delivery_error');
      setErrorMsg(res.error ?? 'Unable to resend verification code.');
      return;
    }

    setChallengeId(res.challengeId);
    setMaskedEmail(res.maskedEmail ?? maskEmailAddress(email));
    setOtpCode('');
    setOtpState('idle');
    setOtpExpirySec(300);
    setResendCooldownSec(60);
  };

  const handleStep3Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const strength = evaluatePasswordStrength(password, auth.settings?.password_min_length ?? 12);
    if (!strength.valid) {
      setErrorMsg(strength.feedback);
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const res = await auth.completeStudentSignupPassword(registrationToken, password, studentInfo);
    setSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error);
      return;
    }

    navigate('/account/pending', { replace: true });
  };

  const steps = [
    { key: 'info', label: '1. Your Details' },
    { key: 'otp', label: '2. Verify Email' },
    { key: 'password', label: '3. Secure Password' },
    { key: 'approval', label: '4. Institution Approval' },
  ] as const;

  const activeIndex = steps.findIndex((s) => s.key === step);
  const minsLeft = Math.floor(otpExpirySec / 60);
  const secsLeft = String(otpExpirySec % 60).padStart(2, '0');

  if (isNativeAndroid()) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#09090B]">
        <ConnectivityBanner />
        <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-md space-y-5">
            <div className="flex items-center justify-between">
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-sm text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-white"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Sign In
              </Link>
              <BrandLogo />
            </div>
            <div className="card-surface p-6 sm:p-8 shadow-card space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="font-display text-xl font-bold">Student Registration</h1>
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    Opens in your secure system browser so Cloudflare Turnstile and email verification run on the verified Attendify domain.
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
                    await startNativePkceBrowserFlow('/register');
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Unable to launch system browser.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="w-full py-3 rounded-xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Continue Registration in Browser
              </button>
              <p className="text-xs text-center text-[#64748B] dark:text-[#A1A1AA]">
                After submitting and receiving approval, return to Attendify and sign in.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#09090B]">
      <ConnectivityBanner />
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-xl space-y-5">
          <div className="flex items-center justify-between">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-sm text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-white"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Home
            </Link>
            <BrandLogo />
          </div>

          {/* 4-Stage Registration Progress Tracker */}
          <nav aria-label="Registration progress" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {steps.map((item, idx) => (
              <div
                key={item.key}
                className={`px-3 py-2 rounded-xl text-center text-[11px] font-semibold border transition-colors ${
                  idx === activeIndex
                    ? 'bg-[#4F46E5] text-white border-[#4F46E5] shadow-sm'
                    : idx < activeIndex
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#059669] dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : 'bg-white dark:bg-[#18181B] text-[#64748B] dark:text-[#A1A1AA] border-[#E2E8F0] dark:border-[#3F3F46]'
                }`}
              >
                {item.label}
              </div>
            ))}
          </nav>

          <div className="card-surface p-6 sm:p-8 shadow-card space-y-5">
            {step === 'info' && (
              <>
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center shrink-0">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="font-display text-xl font-bold">Student Registration</h1>
                    <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                      Stage 1 of 4: Enter your enrollment details. Password creation unlocks only after email verification.
                    </p>
                  </div>
                </div>

                {errorMsg && (
                  <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300">
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleStep1Submit} className="space-y-4">
                  <div>
                    <label htmlFor="s-name" className="block text-xs font-semibold mb-1.5">Full Name</label>
                    <input
                      id="s-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="input-field"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-roll" className="block text-xs font-semibold mb-1.5">Roll Number</label>
                      <input
                        id="s-roll"
                        type="text"
                        required
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.target.value)}
                        placeholder="CSE5A01"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label htmlFor="s-prn" className="block text-xs font-semibold mb-1.5">PRN / Enrollment Number</label>
                      <input
                        id="s-prn"
                        type="text"
                        required
                        value={prnNumber}
                        onChange={(e) => setPrnNumber(e.target.value)}
                        placeholder="PRN2024001"
                        className="input-field"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="s-email" className="block text-xs font-semibold mb-1.5">Institutional Email</label>
                    <input
                      id="s-email"
                      type="email"
                      inputMode="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student@institution.edu"
                      className="input-field"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-course" className="block text-xs font-semibold mb-1.5">Course</label>
                      <select
                        id="s-course"
                        required
                        value={courseId}
                        onChange={(e) => {
                          setCourseId(e.target.value);
                          setSemesterId('');
                          setDivisionId('');
                        }}
                        className="input-field"
                      >
                        <option value="">Select Course</option>
                        {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="s-year" className="block text-xs font-semibold mb-1.5">Academic Year</label>
                      <select
                        id="s-year"
                        required
                        value={academicYearId}
                        onChange={(e) => {
                          setAcademicYearId(e.target.value);
                          setSemesterId('');
                          setDivisionId('');
                        }}
                        className="input-field"
                      >
                        <option value="">Select Academic Year</option>
                        {academicYears.map((ay) => <option key={ay.id} value={ay.id}>{ay.label}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="s-sem" className="block text-xs font-semibold mb-1.5">Semester</label>
                      <select
                        id="s-sem"
                        required
                        value={semesterId}
                        onChange={(e) => {
                          setSemesterId(e.target.value);
                          setDivisionId('');
                        }}
                        className="input-field"
                      >
                        <option value="">Select Semester</option>
                        {filteredSemesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="s-div" className="block text-xs font-semibold mb-1.5">Division</label>
                      <select
                        id="s-div"
                        required
                        value={divisionId}
                        onChange={(e) => setDivisionId(e.target.value)}
                        className="input-field"
                      >
                        <option value="">Select Division</option>
                        {filteredDivisions.map((d) => <option key={d.id} value={d.id}>Division {d.name}</option>)}
                      </select>
                    </div>
                  </div>

                  <TurnstileWidget
                    action="register_start"
                    onVerify={handleTurnstileVerify}
                    onExpire={handleTurnstileExpire}
                    resetSignal={turnstileResetSignal}
                  />

                  <button type="submit" disabled={submitting} className="btn-primary w-full">
                    {submitting ? 'Sending 6-Digit Verification Code...' : 'Continue & Verify Email'}
                  </button>
                </form>

                <p className="pt-3 border-t border-[#E2E8F0] dark:border-[#3F3F46] text-center text-xs text-[#64748B] dark:text-[#A1A1AA]">
                  Already verified and approved?{' '}
                  <Link to="/login" className="font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline">
                    Sign In
                  </Link>
                </p>
              </>
            )}

            {step === 'otp' && (
              <div className="space-y-5">
                <div className="text-center space-y-3">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center border border-indigo-200/60 dark:border-indigo-800/50">
                    <ShieldCheck className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h1 className="font-display text-2xl font-bold">Verify your email</h1>
                    <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                      We sent a 6-digit single-use verification code to{' '}
                      <strong className="text-[#0F172A] dark:text-[#FAFAFA] font-mono">{maskedEmail}</strong>
                    </p>
                  </div>
                </div>

                {/* Accessible State Banners */}
                {otpState === 'verifying' && (
                  <div role="status" className="p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-xs text-[#4F46E5] flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
                    Checking verification code...
                  </div>
                )}
                {otpState === 'verified' && (
                  <div role="status" className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-xs text-[#059669] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    Email verified successfully.
                  </div>
                )}
                {errorMsg && (otpState === 'incorrect' || otpState === 'expired' || otpState === 'locked' || otpState === 'delivery_error') && (
                  <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <form onSubmit={handleVerifyOtp} className="space-y-5">
                  <OtpSixDigitInput
                    value={otpCode}
                    onChange={setOtpCode}
                    disabled={submitting || otpState === 'locked'}
                    autoFocus
                  />

                  {isTurnstileConfigured() && (
                    <TurnstileWidget
                      action="register_resend"
                      onVerify={handleTurnstileVerify}
                      onExpire={handleTurnstileExpire}
                      resetSignal={turnstileResetSignal}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    <span className="inline-flex items-center gap-1.5 tabular-metrics">
                      <Clock className="w-3.5 h-3.5" />
                      {otpExpirySec > 0 ? `Expires in ${minsLeft}:${secsLeft}` : 'Code expired'}
                    </span>
                    <button
                      type="button"
                      disabled={resendCooldownSec > 0 || submitting}
                      onClick={() => void handleResendOtp()}
                      className="inline-flex items-center gap-1 font-semibold text-[#4F46E5] dark:text-[#818CF8] disabled:opacity-45 hover:underline tabular-metrics"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {resendCooldownSec > 0 ? `Resend code (${resendCooldownSec}s)` : 'Resend verification code'}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || otpCode.length < 6 || otpState === 'locked' || otpExpirySec === 0}
                    className="btn-primary w-full"
                  >
                    {submitting ? 'Verifying Email...' : 'Verify Email'}
                  </button>
                </form>

                <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#18181B] border border-[#E2E8F0] dark:border-[#3F3F46] text-[11px] text-[#64748B] dark:text-[#A1A1AA] flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>Never share this verification code with anyone. Attendify staff will never ask you for your code.</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setStep('info');
                    setErrorMsg(null);
                    setOtpState('idle');
                  }}
                  className="w-full text-center text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                >
                  Change email address
                </button>
              </div>
            )}

            {step === 'password' && (
              <>
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-[#059669] flex items-center justify-center shrink-0">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className="font-display text-xl font-bold">Secure Password Setup</h1>
                    <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                      <span className="font-semibold">{maskedEmail}</span> verified. Choose a strong password (15+ characters recommended for password-only accounts).
                    </p>
                  </div>
                </div>

                {errorMsg && (
                  <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300">
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleStep3Submit} className="space-y-4">
                  <PasswordStrengthField
                    id="reg-password"
                    label="New Password"
                    value={password}
                    onChange={setPassword}
                    confirmValue={confirmPassword}
                    onConfirmChange={setConfirmPassword}
                    minLength={auth.settings?.password_min_length ?? 12}
                  />

                  <button type="submit" disabled={submitting} className="btn-primary w-full">
                    {submitting ? 'Securing Account with Argon2id...' : 'Create Password & Submit Application'}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
