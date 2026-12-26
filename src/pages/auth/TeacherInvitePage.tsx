import { apiRequest } from '../../utils/apiClient';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldAlert, UserCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { BrandLogo } from '../../components/ui/BrandLogo';

interface InviteMeta {
  id: string;
  email: string;
  full_name: string;
  faculty_id: string;
  department_name: string;
  designation: string | null;
}

export function TeacherInvitePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { acceptTeacherInvite, user, refreshAuthData } = useAuth();
  const navigate = useNavigate();

  const [invite, setInvite] = useState<InviteMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [challengeId, setChallengeId] = useState('');
  const [otp, setOtp] = useState('');
  const aws = import.meta.env.VITE_AMPLIFY === 'true';
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ verifyEmail: boolean } | null>(null);

  useEffect(() => {
    if (!token || !isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    supabase.rpc('lookup_teacher_invitation', { p_token: token }).then(({ data, error }) => {
      if (!error && Array.isArray(data) && data.length > 0) {
        setInvite(data[0] as InviteMeta);
      }
      setLoading(false);
    });
  }, [token]);

  // If user just clicked confirmation email and returned signed in with token
  useEffect(() => {
    if (import.meta.env.VITE_AMPLIFY !== 'true' && user && token && invite) {
      supabase.rpc('accept_teacher_invitation', { p_token: token }).then(async ({ error }) => {
        if (!error) {
          await refreshAuthData();
          navigate('/teacher/dashboard', { replace: true });
        }
      });
    }
  }, [user, token, invite, refreshAuthData, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    setErrorMsg(null);
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    if (aws) {
      try {
        const result = await apiRequest<{ challengeId?: string }>('/api/auth/teacher-invite', {
          method: 'POST', body: { token, password, challengeId, otp }
        });
        if (!result.ok) setErrorMsg(result.error || 'Activation failed');
        else if (result.data?.challengeId) setChallengeId(result.data.challengeId);
        else navigate('/login', { replace: true });
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const { error, requiresEmailVerification } = await acceptTeacherInvite({
      token,
      email: invite.email,
      fullName: invite.full_name,
      password,
    });
    setSubmitting(false);
    if (error) {
      setErrorMsg(error);
      return;
    }
    if (!requiresEmailVerification) {
      navigate('/teacher/dashboard', { replace: true });
      return;
    }
    setDone({ verifyEmail: true });
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <Link to="/">
            <BrandLogo showTagline />
          </Link>
        </div>

        <div className="card-surface p-7 shadow-card">
          {loading ? (
            <p className="text-sm text-center text-[#64748B]">Verifying invitation token...</p>
          ) : !invite ? (
            <div className="text-center space-y-4">
              <ShieldAlert className="w-10 h-10 text-[#DC2626] mx-auto" />
              <h1 className="text-lg font-bold">Invitation Invalid or Expired</h1>
              <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
                Faculty onboarding requires a valid administrator invitation link. Contact your institution administrator to request a new invite.
              </p>
              <Link to="/login" className="btn-primary inline-flex">
                Go to Sign In
              </Link>
            </div>
          ) : done ? (
            <div className="text-center space-y-4">
              <CheckCircle2 className="w-10 h-10 text-[#059669] mx-auto" />
              <h1 className="text-lg font-bold">Confirm Your Email</h1>
              <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
                Check <strong>{invite.email}</strong> to verify your address and activate your faculty workspace.
              </p>
              <Link to="/login" className="btn-primary inline-flex">
                Continue to Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold">Activate Faculty Account</h1>
                  <p className="text-xs text-[#64748B]">{invite.department_name} &middot; {invite.faculty_id}</p>
                </div>
              </div>

              <div className="p-3 rounded-lg elevated-surface text-xs space-y-1">
                <p><strong>Name:</strong> {invite.full_name}</p>
                <p><strong>Email:</strong> {invite.email}</p>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-red-50 text-xs text-[#DC2626] border border-red-200">{errorMsg}</div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1.5">Create Password</label>
                <input
                  type="password"
                  required
                  minLength={12}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input-field"
                  placeholder="Min 12 characters"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Confirm Password</label>
                <input
                  type="password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className="input-field"
                />
              </div>
              {challengeId && <label className="block text-sm">Enter the six-digit code sent to your institutional email
                <input required className="input-field" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" value={otp} onChange={e => setOtp(e.target.value)} />
              </label>}
              <button type="submit" disabled={submitting} className="btn-primary w-full">
                {submitting ? 'Working...' : aws && !challengeId ? 'Send verification code' : 'Activate Faculty Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
