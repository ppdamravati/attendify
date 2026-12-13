import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert, Clock, RefreshCw, LogOut, CheckCircle2 } from 'lucide-react';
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
  return '/student/dashboard';
}

export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const { user, profile, teacher, student, loading, signOut, refreshAuthData } = useAuth();
  const location = useLocation();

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
