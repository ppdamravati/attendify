import React, { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert, Clock, RefreshCw, LogOut, CheckCircle2, KeyRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { UserRole } from '../../types/database';
import { BrandedLoader } from '../ui/BrandLogo';
import { DashboardLayout } from '../layout/DashboardLayout';

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  children: React.ReactNode;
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
    hodDepartments,
    parentLinks,
    settings,
    loading,
    signOut,
    updatePassword,
    refreshAuthData,
  } = useAuth();
  const location = useLocation();

  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [passErr, setPassErr] = useState<string | null>(null);
  const [savingPass, setSavingPass] = useState(false);

  if (loading) {
    return <BrandedLoader message="Verifying your workspace..." />;
  }

  if (!user || !profile) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!allowedRoles.includes(profile.role)) {
    return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
  }

  if (profile.status === 'suspended' || profile.status === 'inactive') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-xl bg-red-50 dark:bg-red-950/50 text-[#DC2626] flex items-center justify-center">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">Account Disabled</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Your account is currently disabled. Contact your institution administrator for assistance.
          </p>
          <button type="button" onClick={() => void signOut()} className="btn-primary mx-auto">
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // First-login password change gate
  if (profile.must_change_password) {
    const handleFirstLoginPassword = async (e: React.FormEvent) => {
      e.preventDefault();
      setPassErr(null);
      if (newPass.length < 8) {
        setPassErr('Password must be at least 8 characters.');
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
            For institutional security, please set a new password before accessing your dashboard.
          </p>
          {passErr && <p className="text-xs text-[#DC2626]">{passErr}</p>}
          <form onSubmit={handleFirstLoginPassword} className="space-y-3">
            <input
              type="password"
              required
              minLength={8}
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              placeholder="New password (min 8 chars)"
              className="input-field"
            />
            <input
              type="password"
              required
              value={confirmPass}
              onChange={(e) => setConfirmPass(e.target.value)}
              placeholder="Confirm new password"
              className="input-field"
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

  // Optional portal toggles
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
          <p className="text-sm text-[#64748B]">
            Your guardian account awaits verified student linking by the institution administrator.
          </p>
          <div className="flex justify-center gap-2">
            <button type="button" onClick={() => void refreshAuthData()} className="btn-secondary">Refresh</button>
            <button type="button" onClick={() => void signOut()} className="btn-primary">Sign Out</button>
          </div>
        </div>
      </div>
    );
  }

  if (profile.role === 'teacher' && (!teacher || teacher.approval_status !== 'approved' || !teacher.is_active)) {
    const isRejected = teacher?.approval_status === 'rejected';
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <div
            className={`w-14 h-14 mx-auto rounded-xl flex items-center justify-center ${
              isRejected ? 'bg-red-50 text-[#DC2626]' : 'bg-amber-50 text-[#D97706]'
            }`}
          >
            {isRejected ? <ShieldAlert className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
          </div>
          <h1 className="text-xl font-bold">
            {isRejected ? 'Faculty Access Not Approved' : 'Administrator Approval Pending'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            {isRejected
              ? 'Your faculty access was declined or deactivated by your institution administrator.'
              : 'Your faculty profile is awaiting administrator approval before classroom tools unlock.'}
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button type="button" onClick={() => void refreshAuthData()} className="btn-secondary">
              <RefreshCw className="w-4 h-4" />
              Check Status
            </button>
            <button type="button" onClick={() => void signOut()} className="btn-primary">
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (profile.role === 'student' && (!student || student.verification_status !== 'verified' || !student.is_active)) {
    const isRejected = student?.verification_status === 'rejected';
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-[#09090B]">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <div
            className={`w-14 h-14 mx-auto rounded-xl flex items-center justify-center ${
              isRejected ? 'bg-red-50 text-[#DC2626]' : 'bg-amber-50 text-[#D97706]'
            }`}
          >
            {isRejected ? <ShieldAlert className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
          </div>
          <h1 className="text-xl font-bold">
            {isRejected ? 'Enrollment Verification Declined' : 'Enrollment Verification Pending'}
          </h1>
          {!isRejected && user.email_confirmed_at && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-[#059669] dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Email Address Verified
            </div>
          )}
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            {isRejected
              ? 'Your student registration could not be verified against institutional enrollment records.'
              : 'Your email is confirmed. An institution administrator must now verify your Roll Number & PRN in Manage Students before your dashboard unlocks.'}
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button type="button" onClick={() => void refreshAuthData()} className="btn-secondary">
              <RefreshCw className="w-4 h-4" />
              Refresh Status
            </button>
            <button type="button" onClick={() => void signOut()} className="btn-primary">
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <DashboardLayout role={profile.role}>{children}</DashboardLayout>;
}
