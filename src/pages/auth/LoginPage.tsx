import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, ShieldCheck, GraduationCap, UserCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { ConnectivityBanner } from '../../components/ui/ConnectivityBanner';
import { getDashboardPathForRole } from '../../components/routes/ProtectedRoute';
import type { UserRole } from '../../types/database';

export function LoginPage({ portalRole }: { portalRole: UserRole }) {
  const { signIn, user, profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user && profile) {
      navigate(getDashboardPathForRole(profile.role), { replace: true });
    }
  }, [user, profile, navigate]);

  const meta = {
    teacher: {
      title: 'Teacher Sign In',
      subtitle: 'Access your assigned subjects, timetable, and classroom attendance sheet.',
      icon: UserCheck,
      registerPath: '/register/teacher',
      registerLabel: 'Register as a Teacher',
    },
    student: {
      title: 'Student Sign In',
      subtitle: 'View live attendance percentages, history calendar, and recovery predictions.',
      icon: GraduationCap,
      registerPath: '/register/student',
      registerLabel: 'Register as a Student',
    },
    admin: {
      title: 'Administrator Console',
      subtitle: 'Manage academic structure, approve faculty, verify students, and audit logs.',
      icon: ShieldCheck,
      registerPath: null,
      registerLabel: null,
    },
  }[portalRole];

  const Icon = meta.icon;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your email and password.');
      return;
    }

    setSubmitting(true);
    const { error, role } = await signIn(email, password);
    setSubmitting(false);

    if (error) {
      setErrorMsg(error);
      return;
    }

    showToast('Signed in successfully', { variant: 'success' });
    navigate(getDashboardPathForRole(role ?? portalRole), { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-slate-950">
      <ConnectivityBanner />
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md space-y-6">
          <div className="flex items-center justify-between">
            <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-[#64748B] hover:text-[#0F172A] dark:hover:text-white">
              <ArrowLeft className="w-4 h-4" />
              Home
            </Link>
            <BrandLogo />
          </div>

          <div className="card-surface p-7 sm:p-8 shadow-card">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-indigo-400 flex items-center justify-center">
                <Icon className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">{meta.title}</h1>
                <p className="text-xs text-[#64748B] dark:text-slate-400">{meta.subtitle}</p>
              </div>
            </div>

            {/* Role switch links */}
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 mb-6 text-xs font-semibold">
              {(['student', 'teacher', 'admin'] as const).map((r) => (
                <Link
                  key={r}
                  to={`/login/${r}`}
                  className={`py-1.5 text-center rounded-md capitalize transition-colors ${
                    portalRole === r
                      ? 'bg-white dark:bg-slate-900 text-[#4F46E5] dark:text-indigo-300 shadow-sm'
                      : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-slate-200'
                  }`}
                >
                  {r}
                </Link>
              ))}
            </div>

            {errorMsg && (
              <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1.5">
                  Institutional Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@institution.edu"
                    className="input-field pl-10"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-password" className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                    Password
                  </label>
                  <Link to="/forgot-password" className="text-xs font-medium text-[#4F46E5] dark:text-indigo-400 hover:underline">
                    Forgot password?
                  </Link>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="input-field pl-10 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-2.5 text-[#64748B] hover:text-[#0F172A]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>

            {meta.registerPath && (
              <p className="mt-5 text-center text-xs text-[#64748B] dark:text-slate-400">
                Need an account?{' '}
                <Link to={meta.registerPath} className="font-semibold text-[#4F46E5] dark:text-indigo-400 hover:underline">
                  {meta.registerLabel}
                </Link>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
