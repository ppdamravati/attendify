import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  HelpCircle,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BrandLogo, BrandedLoader } from '../../components/ui/BrandLogo';
import { getDashboardPathForRole, isRoleProfileReady } from '../../components/routes/ProtectedRoute';

export function AccountPendingPage() {
  const { user, profile, student, teacher, application, loading, refreshAuthData, signOut } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  if (loading) {
    return <BrandedLoader message="Checking application status..." />;
  }

  if (!user || !profile) {
    return <Navigate to="/login" replace />;
  }

  if (profile.status === 'active' && isRoleProfileReady(profile, student, teacher)) {
    return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
  }

  if (['suspended', 'inactive', 'disabled', 'rejected'].includes(profile.status)) {
    return <Navigate to="/account/restricted" replace />;
  }

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshAuthData();
    setRefreshing(false);
  };

  const milestones = [
    { label: 'Registration submitted', done: true },
    { label: 'Email verified', done: Boolean(profile.email_verified_at || application?.email_verified_at) },
    { label: 'Password created', done: Boolean(profile.password_set_at || application?.password_set_at) },
    { label: 'Institutional approval pending', done: false, current: true },
    { label: 'Account activation pending', done: false },
  ];

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="w-full max-w-lg space-y-5">
        <div className="flex items-center justify-between">
          <BrandLogo showTagline />
          <button type="button" onClick={() => void signOut()} className="btn-secondary text-xs">
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>

        <div className="card-surface p-6 sm:p-8 shadow-card space-y-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-[#D97706] flex items-center justify-center shrink-0">
              <Clock className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-[#D97706]">
                <ShieldCheck className="w-3 h-3" />
                Pending Institutional Approval
              </div>
              <h1 className="font-display text-2xl font-bold text-[#0F172A] dark:text-[#FAFAFA]">
                Your application is under review.
              </h1>
              <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
                Your email address has been verified and your account information has been submitted securely. Your institution&rsquo;s administrator will review your academic details before activating your account.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl elevated-surface text-xs">
            <div>
              <p className="text-[#64748B] dark:text-[#A1A1AA]">Application Reference</p>
              <p className="font-mono font-bold mt-0.5">{application?.application_ref ?? `APP-${profile.id.slice(0, 8).toUpperCase()}`}</p>
            </div>
            <div>
              <p className="text-[#64748B] dark:text-[#A1A1AA]">Registration Date</p>
              <p className="font-semibold mt-0.5">
                {new Date(application?.created_at ?? profile.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
              </p>
            </div>
            <div>
              <p className="text-[#64748B] dark:text-[#A1A1AA]">Current Status</p>
              <p className="font-semibold text-[#D97706] mt-0.5 capitalize">
                {profile.status.replace(/_/g, ' ')}
              </p>
            </div>
          </div>

          {application?.info_request_note && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#92400E] dark:text-amber-300">
              <p className="font-semibold">Administrator Clarification Note:</p>
              <p className="mt-1">{application.info_request_note}</p>
            </div>
          )}

          {/* 5-Stage Milestones */}
          <div className="space-y-2.5">
            {milestones.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] text-xs"
              >
                <span className="font-medium text-[#0F172A] dark:text-[#FAFAFA]">{item.label}</span>
                {item.done ? (
                  <span className="inline-flex items-center gap-1 text-[#059669] font-semibold">
                    <CheckCircle2 className="w-4 h-4" /> Completed
                  </span>
                ) : item.current ? (
                  <span className="inline-flex items-center gap-1 text-[#D97706] font-semibold">
                    <Clock className="w-4 h-4" /> Under Review
                  </span>
                ) : (
                  <span className="text-[#64748B] dark:text-[#A1A1AA]">Pending</span>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
            <button type="button" onClick={() => void handleRefresh()} disabled={refreshing} className="btn-primary text-xs">
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              {refreshing ? 'Refreshing...' : 'Refresh Status'}
            </button>
            <Link to="/contact" className="btn-secondary text-xs">
              <HelpCircle className="w-3.5 h-3.5" />
              Contact Support
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AccountRestrictedPage() {
  const { user, profile, loading, signOut } = useAuth();

  if (loading) {
    return <BrandedLoader message="Verifying account state..." />;
  }

  if (!user || !profile) {
    return <Navigate to="/login" replace />;
  }

  if (profile.status === 'active') {
    return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
  }

  const isRejected = profile.status === 'rejected';

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 bg-[#F8FAFC] dark:bg-[#09090B]">
      <div className="w-full max-w-md space-y-5">
        <div className="flex justify-center">
          <BrandLogo showTagline />
        </div>
        <div className="card-surface p-8 text-center space-y-4 shadow-card">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-red-50 dark:bg-red-950/50 text-[#DC2626] flex items-center justify-center">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h1 className="font-display text-xl font-bold">
            {isRejected ? 'Application Requires Attention' : 'Account Access Restricted'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            {isRejected
              ? profile.rejected_reason || 'Your registration could not be confirmed against institutional enrollment records.'
              : profile.suspended_reason || 'Your Attendify account has been suspended or disabled by your administrator.'}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link to="/contact" className="btn-secondary text-xs">
              Contact Institution
            </Link>
            <button type="button" onClick={() => void signOut()} className="btn-primary text-xs">
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
