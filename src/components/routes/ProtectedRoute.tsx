import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert, Clock, RefreshCw, LogOut } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { UserRole } from '../../types/database';
import { PageSkeleton } from '../ui/Skeleton';
import { DashboardLayout } from '../layout/DashboardLayout';

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  children: React.ReactNode;
}

export function getDashboardPathForRole(role: UserRole | undefined): string {
  if (role === 'admin') return '/admin';
  if (role === 'teacher') return '/teacher';
  return '/student';
}

export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const { user, profile, teacher, student, loading, signOut, refreshAuthData } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen p-6 sm:p-10 bg-[#F8FAFC] dark:bg-slate-950">
        <PageSkeleton />
      </div>
    );
  }

  if (!user || !profile) {
    return <Navigate to="/login/student" state={{ from: location.pathname }} replace />;
  }

  if (!allowedRoles.includes(profile.role)) {
    return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
  }

  // Gate unapproved teachers
  if (profile.role === 'teacher' && (!teacher || teacher.approval_status !== 'approved' || !teacher.is_active)) {
    const isRejected = teacher?.approval_status === 'rejected';
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-slate-950">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <div
            className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center ${
              isRejected ? 'bg-red-50 text-[#EF4444]' : 'bg-amber-50 text-[#F59E0B]'
            }`}
          >
            {isRejected ? <ShieldAlert className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
          </div>
          <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
            {isRejected ? 'Teacher Access Not Approved' : 'Administrator Approval Pending'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            {isRejected
              ? 'Your faculty registration was rejected or deactivated by the institution administrator.'
              : 'Your faculty account is created and awaiting administrator approval before you can take attendance or view student records.'}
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

  // Gate unverified students
  if (profile.role === 'student' && (!student || student.verification_status !== 'verified' || !student.is_active)) {
    const isRejected = student?.verification_status === 'rejected';
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAFC] dark:bg-slate-950">
        <div className="card-surface max-w-md w-full p-8 text-center space-y-4">
          <div
            className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center ${
              isRejected ? 'bg-red-50 text-[#EF4444]' : 'bg-amber-50 text-[#F59E0B]'
            }`}
          >
            {isRejected ? <ShieldAlert className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
          </div>
          <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
            {isRejected ? 'Student Verification Declined' : 'Enrollment Verification Pending'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            {isRejected
              ? 'Your student account could not be verified against institutional enrollment records. Please contact your administrator.'
              : 'Your student account is awaiting enrollment verification by your institution administrator. Once verified, your attendance dashboard will unlock automatically.'}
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
