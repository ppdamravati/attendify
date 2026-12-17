import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, CheckCircle2, LogIn, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest, setCsrfToken } from '../../utils/apiClient';
import { BrandLogo, BrandedLoader } from '../../components/ui/BrandLogo';

const ALLOWED_REDIRECT_URI = 'com.attendify.app://auth/callback';

interface SessionValidatePayload {
  authenticated?: boolean;
  restricted?: boolean;
  csrfToken?: string;
  aalLevel?: 'aal1' | 'aal2';
  hasVerifiedMfa?: boolean;
  profile?: { id: string; role: string; status: string; full_name?: string } | null;
}

export function NativeBridgePage() {
  const {
    user,
    profile,
    loading,
    restricted = false,
    emailChallengeRequired,
    mfaFactorIdRequired,
    aalLevel,
    hasVerifiedMfa,
    settings,
    signOut,
  } = useAuth();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const clientId = searchParams.get('client_id') ?? '';
  const redirectUri = searchParams.get('redirect_uri') ?? '';
  const codeChallenge = searchParams.get('code_challenge') ?? '';
  const codeChallengeMethod = searchParams.get('code_challenge_method') ?? '';
  const state = searchParams.get('state') ?? '';

  const [status, setStatus] = useState<'checking' | 'authorizing' | 'ready' | 'error'>('checking');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [handoffUrl, setHandoffUrl] = useState<string | null>(null);
  const attemptKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<boolean>(false);

  const isValidParams =
    clientId === 'attendify_android' &&
    redirectUri === ALLOWED_REDIRECT_URI &&
    codeChallengeMethod === 'S256' &&
    /^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge) &&
    state.length >= 16;

  const loginRedirectPath = `/login?native_next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

  const handleSignInAgain = useCallback(async () => {
    attemptKeyRef.current = null;
    inFlightRef.current = false;
    setStatus('checking');
    setErrorMsg(null);
    await signOut().catch(() => undefined);
    navigate(loginRedirectPath, { replace: true });
  }, [loginRedirectPath, navigate, signOut]);

  const issueCodeAndRedirect = useCallback(async (isManualRetry = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStatus('authorizing');
    setErrorMsg(null);

    try {
      // Always confirm an unrestricted live web cookie session and bind its current CSRF token
      const sessionRes = await apiRequest<SessionValidatePayload>('/api/auth/session', { method: 'GET' });
      const sess = sessionRes.data;

      if (!sessionRes.ok || !sess?.authenticated || sess.restricted || !sess.profile) {
        if (sess?.restricted) {
          // Stale or incomplete OTP/MFA session: route back cleanly to login/verification
          navigate(loginRedirectPath, { replace: true });
          return;
        }
        navigate(loginRedirectPath, { replace: true });
        return;
      }

      if (sess.profile.status !== 'active') {
        navigate('/account/pending', { replace: true });
        return;
      }

      const requireAdminMfa = settings?.require_admin_mfa !== false;
      const effectiveAal = sess.aalLevel ?? aalLevel;
      const effectiveMfa = typeof sess.hasVerifiedMfa === 'boolean' ? sess.hasVerifiedMfa : hasVerifiedMfa;
      if (sess.profile.role === 'admin' && (requireAdminMfa || effectiveMfa) && effectiveAal !== 'aal2') {
        navigate(loginRedirectPath, { replace: true });
        return;
      }

      if (sess.csrfToken) {
        setCsrfToken(sess.csrfToken);
      }

      const res = await apiRequest<{ ok: boolean; redirectUrl?: string }>('/api/auth/native/authorize', {
        method: 'POST',
        body: {
          clientId,
          redirectUri,
          codeChallenge,
          codeChallengeMethod,
          state,
        },
      });

      if (!res.ok || !res.data?.redirectUrl) {
        if ((res.status === 401 || res.status === 403) && !isManualRetry) {
          // Recover automatically if browser session or CSRF token expired mid-flight
          await signOut().catch(() => undefined);
          navigate(loginRedirectPath, { replace: true });
          return;
        }
        setStatus('error');
        setErrorMsg(res.error ?? 'Unable to authorize Attendify Android session.');
        return;
      }

      setHandoffUrl(res.data.redirectUrl);
      setStatus('ready');
      window.location.href = res.data.redirectUrl;
    } finally {
      inFlightRef.current = false;
    }
  }, [
    aalLevel,
    clientId,
    codeChallenge,
    codeChallengeMethod,
    hasVerifiedMfa,
    loginRedirectPath,
    navigate,
    redirectUri,
    settings?.require_admin_mfa,
    signOut,
    state,
  ]);

  useEffect(() => {
    if (!isValidParams) {
      setStatus('error');
      setErrorMsg('Invalid native authorization parameters.');
      return;
    }
    if (loading) return;

    if (!user || !profile || restricted || emailChallengeRequired || mfaFactorIdRequired) {
      navigate(loginRedirectPath, { replace: true });
      return;
    }

    if (profile.status !== 'active') {
      navigate('/account/pending', { replace: true });
      return;
    }

    const requireAdminMfa = settings?.require_admin_mfa !== false;
    if (profile.role === 'admin' && (requireAdminMfa || hasVerifiedMfa) && aalLevel !== 'aal2') {
      navigate(loginRedirectPath, { replace: true });
      return;
    }

    const attemptKey = `${user.id}:${state}:${codeChallenge}`;
    if (attemptKeyRef.current === attemptKey) {
      return;
    }
    attemptKeyRef.current = attemptKey;
    void issueCodeAndRedirect(false);
  }, [
    aalLevel,
    codeChallenge,
    emailChallengeRequired,
    hasVerifiedMfa,
    isValidParams,
    issueCodeAndRedirect,
    loading,
    loginRedirectPath,
    mfaFactorIdRequired,
    navigate,
    profile,
    restricted,
    settings?.require_admin_mfa,
    state,
    user,
  ]);

  if (loading || status === 'checking' || status === 'authorizing') {
    return <BrandedLoader message="Authorizing Attendify Android securely..." />;
  }

  return (
    <div className="min-h-screen pt-safe pb-safe flex items-center justify-center p-5 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="card-surface max-w-md w-full p-7 space-y-5 text-center shadow-card">
        <div className="flex justify-center">
          <BrandLogo showTagline />
        </div>

        {status === 'error' ? (
          <>
            <ShieldAlert className="w-10 h-10 text-[#DC2626] mx-auto" />
            <h1 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#FAFAFA]">
              Mobile Authorization Blocked
            </h1>
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">{errorMsg}</p>
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  attemptKeyRef.current = null;
                  void issueCodeAndRedirect(true);
                }}
                className="btn-primary w-full"
              >
                <RefreshCw className="w-4 h-4" />
                Retry Authorization
              </button>
              <button
                type="button"
                onClick={() => void handleSignInAgain()}
                className="btn-secondary w-full"
              >
                <LogIn className="w-4 h-4" />
                Sign In Again
              </button>
            </div>
          </>
        ) : (
          <>
            <CheckCircle2 className="w-10 h-10 text-[#059669] mx-auto" />
            <h1 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#FAFAFA]">
              Returning to Attendify App
            </h1>
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
              Signed in as <strong>{profile?.full_name}</strong>. Your single-use PKCE authorization code is ready.
            </p>
            {handoffUrl && (
              <a href={handoffUrl} className="btn-primary w-full">
                Open Attendify App
                <ArrowUpRight className="w-4 h-4" />
              </a>
            )}
            <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4F46E5]" />
              PKCE S256 &middot; Zero passwords stored on device
            </p>
          </>
        )}
      </div>
    </div>
  );
}
