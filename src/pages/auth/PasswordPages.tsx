import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { BrandLogo } from '../../components/ui/BrandLogo';

export function ForgotPasswordPage() {
  const { sendPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const { error } = await sendPasswordReset(email);
    setSubmitting(false);
    if (error) {
      setErrorMsg(error);
      return;
    }
    setSent(true);
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-slate-950">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/login/student" className="inline-flex items-center gap-1.5 text-sm text-[#64748B] hover:text-[#0F172A]">
            <ArrowLeft className="w-4 h-4" />
            Back to Login
          </Link>
          <BrandLogo />
        </div>
        <div className="card-surface p-7 shadow-card">
          {sent ? (
            <div className="text-center space-y-3 py-3">
              <CheckCircle2 className="w-10 h-10 text-[#10B981] mx-auto" />
              <h1 className="text-lg font-bold">Reset Link Sent</h1>
              <p className="text-sm text-[#64748B] dark:text-slate-400">
                If an account exists for <span className="font-semibold">{email}</span>, a password reset link has been sent.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#4F46E5] flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold">Reset Password</h1>
                  <p className="text-xs text-[#64748B]">Enter your institutional email to receive a reset link.</p>
                </div>
              </div>
              {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}
              <div>
                <label htmlFor="reset-email" className="block text-xs font-semibold mb-1.5">
                  Institutional Email
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@institution.edu"
                  className="input-field"
                />
              </div>
              <button type="submit" disabled={submitting} className="btn-primary w-full">
                {submitting ? 'Sending...' : 'Send Reset Link'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const { updatePassword } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters.');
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
    showToast('Password updated successfully', { variant: 'success' });
    navigate('/login/student');
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-slate-950">
      <div className="w-full max-w-md card-surface p-7 shadow-card space-y-4">
        <BrandLogo />
        <h1 className="text-lg font-bold">Choose a New Password</h1>
        {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="new-pass" className="block text-xs font-semibold mb-1.5">
              New Password
            </label>
            <input
              id="new-pass"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input-field"
            />
          </div>
          <div>
            <label htmlFor="confirm-new-pass" className="block text-xs font-semibold mb-1.5">
              Confirm Password
            </label>
            <input
              id="confirm-new-pass"
              type="password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="input-field"
            />
          </div>
          <button type="submit" disabled={saving} className="btn-primary w-full">
            {saving ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
