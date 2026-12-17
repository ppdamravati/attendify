import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Award, Download, History, KeyRound, Laptop, MailCheck, Monitor, Moon, RefreshCw, Save, ShieldCheck, Smartphone, Sun, Trash2, User } from 'lucide-react';
import { isNativeAndroid } from '../../lib/native';
import {
  fetchLatestAndroidRelease,
  getInstalledAndroidAppInfo,
  isAndroidUpdateAvailable,
  openVerifiedApkDownload,
  type AndroidReleaseInfo,
  type InstalledAndroidAppInfo,
} from '../../lib/appUpdates';
import {
  applyPendingOtaIfSafe,
  getNativeOtaStatus,
  getOtaChannel,
  isAttendanceSessionBusy,
  syncNativeOtaLifecycle,
  type NativeOtaStatus,
} from '../../lib/otaUpdater';
import { supabase } from '../../lib/supabase';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme, type ThemeMode } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/StatusBadge';
import { FileUploadField } from '../ui/FileUploadField';
import { PasswordStrengthField } from '../auth/OtpAndPasswordWidgets';
import { evaluatePasswordStrength } from '../../utils/security';
import { formatStudyYearLabel, getYearOfStudyFromSemester } from '../../utils/attendance';
import type { Course, LoginHistoryItem, NotificationPreferences, Teacher } from '../../types/database';

interface TrustedDeviceItem {
  id: string;
  deviceLabel: string;
  userAgentSummary: string;
  firstSeenAt: string;
  lastSeenAt: string;
  expiresAt: string | null;
  isCurrent: boolean;
  isAttendanceApproved?: boolean;
  attendanceApprovedAt?: string | null;
}

export function ProfileView() {
  const { profile, teacher, student, hodDepartments, parentLinks, user, refreshAuthData } = useAuth();
  const { showToast } = useToast();
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url ?? '');
  const [saving, setSaving] = useState(false);

  // Exclusive Class Teacher role state (for teachers) & assigned Class Teacher preview (for students)
  const [courses, setCourses] = useState<Course[]>([]);
  const [classTeacherHolders, setClassTeacherHolders] = useState<Teacher[]>([]);
  const [ctCourseId, setCtCourseId] = useState(teacher?.class_teacher_course_id ?? '');
  const [ctYear, setCtYear] = useState<string>(teacher?.class_teacher_year ? String(teacher.class_teacher_year) : '');
  const [savingCt, setSavingCt] = useState(false);
  const [studentClassTeacher, setStudentClassTeacher] = useState<Teacher | null>(null);

  const [reqOpen, setReqOpen] = useState(false);
  const [reqRoll, setReqRoll] = useState(student?.roll_number ?? '');
  const [reqPrn, setReqPrn] = useState(student?.prn_number ?? '');
  const [reqReason, setReqReason] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  const loadRoleMetadata = useCallback(async () => {
    if (teacher) {
      const [cRes, tRes] = await Promise.all([
        supabase.from('courses').select('*').order('name'),
        supabase
          .from('teachers')
          .select('*, profile:profiles!teachers_profile_id_fkey(full_name)')
          .not('class_teacher_course_id', 'is', null)
          .not('class_teacher_year', 'is', null),
      ]);
      if (cRes.data) setCourses(cRes.data as Course[]);
      if (tRes.data) setClassTeacherHolders(tRes.data as unknown as Teacher[]);
      setCtCourseId(teacher.class_teacher_course_id ?? '');
      setCtYear(teacher.class_teacher_year ? String(teacher.class_teacher_year) : '');
    } else if (student) {
      const studyYear = getYearOfStudyFromSemester(student.semester?.semester_number);
      const { data } = await supabase
        .from('teachers')
        .select('*, profile:profiles!teachers_profile_id_fkey(full_name)')
        .eq('class_teacher_course_id', student.course_id)
        .eq('class_teacher_year', studyYear)
        .eq('approval_status', 'approved')
        .eq('is_active', true)
        .maybeSingle();
      setStudentClassTeacher((data as unknown as Teacher | null) ?? null);
    }
  }, [teacher, student]);

  useEffect(() => {
    void loadRoleMetadata();
  }, [loadRoleMetadata]);

  const handleSaveClassTeacher = async (clearRole = false) => {
    if (!teacher) return;
    setSavingCt(true);
    const { error } = await supabase.rpc('set_own_class_teacher_role', {
      p_course_id: clearRole || !ctCourseId ? null : ctCourseId,
      p_year: clearRole || !ctYear ? null : Number(ctYear),
    });
    setSavingCt(false);
    if (error) {
      const needsMigration = error.message.toLowerCase().includes('could not find the function');
      showToast('Could not update Class Teacher role', {
        message: needsMigration
          ? 'Please run migration 012_class_teacher_role.sql in Supabase SQL Editor first.'
          : error.message,
        variant: 'error',
      });
      return;
    }
    if (clearRole) {
      setCtCourseId('');
      setCtYear('');
    }
    await refreshAuthData();
    await loadRoleMetadata();
    showToast(clearRole ? 'Class Teacher role released' : 'Class Teacher role saved exclusively to your profile', {
      variant: clearRole ? 'info' : 'success',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        avatar_url: avatarUrl.trim() || null,
      })
      .eq('id', profile.id);
    setSaving(false);
    if (error) {
      showToast('Update failed', { message: error.message, variant: 'error' });
      return;
    }
    await refreshAuthData();
    showToast('Profile updated', { variant: 'success' });
  };

  const handleIdentityRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !student || reqReason.trim().length < 5) {
      showToast('Reason required', { variant: 'warning' });
      return;
    }
    setSubmittingReq(true);
    const { error } = await supabase.from('profile_change_requests').insert({
      user_id: user.id,
      student_id: student.id,
      requested_changes: { roll_number: reqRoll.trim(), prn_number: reqPrn.trim() },
      reason: reqReason.trim(),
    });
    setSubmittingReq(false);
    if (error) {
      showToast('Request failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Identity correction request submitted', { variant: 'success' });
    setReqOpen(false);
    setReqReason('');
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="font-display text-2xl font-bold flex items-center gap-2">
          <User className="w-6 h-6 text-[#4F46E5]" />
          My Profile
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Institutional profile details, academic batch/division info, and contact settings.
        </p>
      </div>

      <div className="card-surface p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
          <div className="flex items-center gap-3">
            {profile?.avatar_url ? (
              <img src={profile.avatar_url} alt={profile.full_name} className="w-12 h-12 rounded-full object-cover" />
            ) : (
              <div className="w-12 h-12 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] font-bold flex items-center justify-center">
                {(profile?.full_name ?? 'U').slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <p className="text-lg font-bold">{profile?.full_name}</p>
              <p className="text-xs text-[#64748B]">{profile?.email}</p>
            </div>
          </div>
          <StatusBadge status={profile?.role ?? 'student'} />
        </div>

        {teacher && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs p-4 rounded-xl elevated-surface">
              <div><p className="text-[#64748B]">Faculty ID</p><p className="font-mono font-semibold">{teacher.faculty_id}</p></div>
              <div><p className="text-[#64748B]">Department</p><p className="font-semibold">{teacher.department?.name ?? '--'}</p></div>
            </div>

            <div className="p-4 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold flex items-center gap-1.5 text-[#4F46E5] dark:text-[#818CF8]">
                  <Award className="w-4 h-4" /> Exclusive Class Teacher Role
                </p>
                {teacher.class_teacher_course_id && teacher.class_teacher_year && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-[#059669] dark:bg-emerald-950/50">
                    Active: {courses.find((c) => c.id === teacher.class_teacher_course_id)?.code ?? 'Course'} &middot;{' '}
                    {formatStudyYearLabel(teacher.class_teacher_year)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64748B]">
                Select the Course and Study Year you serve as Class Teacher for (Sem 1–2 = 1st Year, Sem 3–4 = 2nd Year, etc.). Once claimed, no other faculty member can select the same Course &amp; Year.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={ctCourseId}
                  onChange={(e) => {
                    setCtCourseId(e.target.value);
                    setCtYear('');
                  }}
                  className="input-field"
                >
                  <option value="">Select Course</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={ctYear}
                  onChange={(e) => setCtYear(e.target.value)}
                  disabled={!ctCourseId}
                  className="input-field"
                >
                  <option value="">Select Study Year</option>
                  {Array.from(
                    { length: courses.find((c) => c.id === ctCourseId)?.duration_years ?? 4 },
                    (_, i) => i + 1
                  ).map((yr) => {
                    const holder = classTeacherHolders.find(
                      (h) => h.class_teacher_course_id === ctCourseId && h.class_teacher_year === yr && h.id !== teacher.id
                    );
                    return (
                      <option key={yr} value={String(yr)} disabled={Boolean(holder)}>
                        {formatStudyYearLabel(yr)}
                        {holder ? ` — Taken by ${holder.profile?.full_name ?? holder.faculty_id}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingCt || !ctCourseId || !ctYear}
                  onClick={() => void handleSaveClassTeacher(false)}
                  className="btn-primary text-xs py-2 min-h-[36px]"
                >
                  {savingCt ? 'Saving...' : 'Claim Class Teacher Role'}
                </button>
                {teacher.class_teacher_course_id && (
                  <button
                    type="button"
                    disabled={savingCt}
                    onClick={() => void handleSaveClassTeacher(true)}
                    className="btn-secondary text-xs py-2 min-h-[36px] text-[#DC2626]"
                  >
                    Release Role
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {hodDepartments.length > 0 && (
          <div className="p-4 rounded-xl elevated-surface text-xs">
            <p className="text-[#64748B] mb-1">Assigned HOD Departments</p>
            <p className="font-semibold">{hodDepartments.map((d) => d.department?.name).join(', ')}</p>
          </div>
        )}

        {parentLinks.length > 0 && (
          <div className="p-4 rounded-xl elevated-surface text-xs">
            <p className="text-[#64748B] mb-1">Linked Students</p>
            <p className="font-semibold">{parentLinks.map((l) => `${l.student?.full_name} (${l.student?.roll_number})`).join(', ')}</p>
          </div>
        )}

        {student && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs p-4 rounded-xl elevated-surface">
              <div><p className="text-[#64748B]">Roll No (Locked)</p><p className="font-mono font-semibold">{student.roll_number}</p></div>
              <div><p className="text-[#64748B]">PRN / Enrollment (Locked)</p><p className="font-mono font-semibold">{student.prn_number}</p></div>
              <div><p className="text-[#64748B]">Course</p><p className="font-semibold">{student.course?.code}</p></div>
              <div><p className="text-[#64748B]">Academic Year</p><p className="font-semibold">{student.academic_year?.label}</p></div>
              <div><p className="text-[#64748B]">Semester &amp; Division</p><p className="font-semibold">{student.semester?.name} &middot; {student.division?.name}</p></div>
              <div><p className="text-[#64748B]">Batch</p><p className="font-semibold">{student.batch?.name ?? 'General'}</p></div>
              <div className="col-span-2 sm:col-span-3 pt-1 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
                <p className="text-[#64748B]">Year Class Teacher ({formatStudyYearLabel(getYearOfStudyFromSemester(student.semester?.semester_number))})</p>
                <p className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                  {studentClassTeacher
                    ? `${studentClassTeacher.profile?.full_name ?? studentClassTeacher.faculty_id} (${studentClassTeacher.faculty_id})`
                    : 'Not claimed yet'}
                </p>
              </div>
            </div>
            <button type="button" onClick={() => setReqOpen(true)} className="text-xs font-semibold text-[#4F46E5] hover:underline">
              Request institutional roll/PRN correction &rarr;
            </button>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Full Name</label>
            <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="input-field" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Phone Number (Optional)</label>
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="input-field" />
            </div>
            <FileUploadField
              label="Profile Photo (Optional)"
              value={avatarUrl}
              onChange={setAvatarUrl}
              kind="public-image"
              folder="avatars"
            />
          </div>
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </div>

      <Modal isOpen={reqOpen} onClose={() => setReqOpen(false)} title="Request Institutional Identity Update">
        <form onSubmit={handleIdentityRequest} className="space-y-4">
          <p className="text-xs text-[#64748B]">Verified enrollment attributes require administrator approval.</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Correct Roll Number</label>
              <input type="text" required value={reqRoll} onChange={(e) => setReqRoll(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Correct PRN Number</label>
              <input type="text" required value={reqPrn} onChange={(e) => setReqPrn(e.target.value)} className="input-field" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Reason</label>
            <textarea required minLength={5} rows={3} value={reqReason} onChange={(e) => setReqReason(e.target.value)} className="input-field" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReqOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={submittingReq} className="btn-primary">{submittingReq ? 'Submitting...' : 'Submit Request'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AccountSettingsView() {
  const {
    profile,
    session,
    settings,
    user,
    hasVerifiedMfa,
    updatePassword,
    signOut,
    revokeOtherSessions,
    setupMfaFactor,
    confirmMfaFactor,
    refreshAuthData,
  } = useAuth();
  const { theme, setTheme } = useTheme();
  const { showToast } = useToast();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);

  // Login history & Trusted devices
  const [loginHistory, setLoginHistory] = useState<LoginHistoryItem[]>([]);
  const [trustedDevices, setTrustedDevices] = useState<TrustedDeviceItem[]>([]);
  const [trustDays, setTrustDays] = useState<number>(90);
  const [loadingDevices, setLoadingDevices] = useState<boolean>(false);
  const [confirmRevokeAllOpen, setConfirmRevokeAllOpen] = useState<boolean>(false);
  const [revokingDevices, setRevokingDevices] = useState<boolean>(false);

  const nativeAndroid = isNativeAndroid();
  const [appVersionInfo, setAppVersionInfo] = useState<InstalledAndroidAppInfo | null>(null);
  const [latestReleaseInfo, setLatestReleaseInfo] = useState<AndroidReleaseInfo | null>(null);
  const [otaStatus, setOtaStatus] = useState<NativeOtaStatus | null>(null);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);

  useEffect(() => {
    if (!nativeAndroid) return;
    void getInstalledAndroidAppInfo().then(setAppVersionInfo);
    void getNativeOtaStatus().then(setOtaStatus);
  }, [nativeAndroid]);

  const handleManualUpdateCheck = async () => {
    setCheckingAppUpdate(true);
    const [installed, latest, otaRes] = await Promise.all([
      getInstalledAndroidAppInfo(),
      fetchLatestAndroidRelease(),
      syncNativeOtaLifecycle(),
    ]);
    const nextOta = await getNativeOtaStatus();
    setAppVersionInfo(installed);
    setLatestReleaseInfo(latest);
    setOtaStatus(nextOta);
    setCheckingAppUpdate(false);

    if (nextOta && nextOta.pendingBundleCode > 0) {
      showToast(`OTA Update v${nextOta.pendingBundleVersion} staged`, {
        message: 'Verified cryptographically and ready to apply when idle or on next launch.',
        variant: 'info',
      });
    } else if (isAndroidUpdateAvailable(installed, latest)) {
      showToast(`Attendify APK v${latest.versionName} available`, {
        message: 'Tap Download Update to install with verified signing certificate.',
        variant: 'info',
      });
    } else if (otaRes?.otaUpdate) {
      showToast(`OTA v${otaRes.otaUpdate.bundleVersion} synced`, { variant: 'success' });
    } else {
      showToast('Attendify is up to date', {
        message: `APK v${installed.versionName} (Build ${installed.versionCode}) · Web ${nextOta?.activeBundleVersion ?? 'bundled'}`,
        variant: 'success',
      });
    }
  };

  // Two-Factor Authentication (Encrypted Server TOTP + Recovery Codes)
  const [mfaEnabled, setMfaEnabled] = useState(Boolean(hasVerifiedMfa));
  const [enrollingQr, setEnrollingQr] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const [prefs, setPrefs] = useState<NotificationPreferences>(
    profile?.notification_preferences ?? {
      email_shortage: true,
      in_app_attendance: true,
      timetable_changes: true,
      browser_push: false,
    }
  );

  useEffect(() => {
    setMfaEnabled(Boolean(hasVerifiedMfa));
  }, [hasVerifiedMfa]);

  const loadTrustedDevices = useCallback(async () => {
    if (!user) return;
    setLoadingDevices(true);
    const res = await apiRequest<{ devices?: TrustedDeviceItem[]; trustDays?: number }>('/api/auth/trusted-devices', {
      method: 'GET',
    });
    if (res.ok && res.data?.devices) {
      setTrustedDevices(res.data.devices);
      if (typeof res.data.trustDays === 'number') setTrustDays(res.data.trustDays);
    }
    setLoadingDevices(false);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    supabase
      .from('login_history')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => {
        if (data) setLoginHistory(data as LoginHistoryItem[]);
      });

    void loadTrustedDevices();
  }, [user, loadTrustedDevices]);

  const startMfaEnrollment = async () => {
    const res = await setupMfaFactor();
    if (res.error || !res.otpauthUri) {
      showToast('Unable to start 2FA setup', { message: res.error ?? 'Error initializing authenticator', variant: 'error' });
      return;
    }
    const qrData = await QRCode.toDataURL(res.otpauthUri, { width: 200, margin: 1 });
    setEnrollingQr(qrData);
    setManualSecret(res.secretManual ?? null);
  };

  const confirmMfaEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await confirmMfaFactor(totpCode.trim());
    if (res.error) {
      showToast('Invalid authenticator code', { message: res.error, variant: 'error' });
      return;
    }
    setMfaEnabled(true);
    setEnrollingQr(null);
    setManualSecret(null);
    setTotpCode('');
    if (res.recoveryCodes) setRecoveryCodes(res.recoveryCodes);
    showToast('Two-Factor Authentication enabled', { variant: 'success' });
  };

  const disableMfa = async () => {
    if (profile?.role === 'admin' && settings?.require_admin_mfa) {
      showToast('Mandatory policy active', {
        message: 'Administrators cannot disable TOTP 2FA while institutional policy enforces it.',
        variant: 'warning',
      });
      return;
    }
    showToast('Contact administrator for factor reset', {
      message: 'Encrypted TOTP factors require administrative verification or re-enrollment to reset.',
      variant: 'info',
    });
  };

  const toggleLoginEmailVerification = async (enabled: boolean) => {
    if (!profile) return;
    const { error } = await supabase
      .from('profiles')
      .update({ login_email_verification_enabled: enabled })
      .eq('id', profile.id);
    if (error) {
      showToast('Update failed', { message: error.message, variant: 'error' });
      return;
    }
    await refreshAuthData();
    showToast(enabled ? 'Login email verification enabled' : 'Per-login email challenge turned off', { variant: 'success' });
  };

  const handleRevokeOtherSessions = async () => {
    setRevokingSessions(true);
    const { error } = await revokeOtherSessions();
    setRevokingSessions(false);
    if (error) {
      showToast('Failed to revoke other sessions', { message: error, variant: 'error' });
      return;
    }
    showToast('Signed out from all other devices', { variant: 'success' });
  };

  const removeTrustedDevice = async (deviceId: string) => {
    const res = await apiRequest<{ wasCurrent?: boolean }>(`/api/auth/trusted-devices/${deviceId}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      showToast('Failed to remove device', { message: res.error ?? 'Unable to revoke trusted device.', variant: 'error' });
      return;
    }
    setTrustedDevices((prev) => prev.filter((d) => d.id !== deviceId));
    showToast(
      res.data?.wasCurrent
        ? 'This device was removed. Next login will request an email OTP.'
        : 'Device removed from trusted list',
      { variant: 'info' }
    );
  };

  const handleRevokeAllTrustedDevices = async () => {
    setRevokingDevices(true);
    const res = await apiRequest<{ revokedCount?: number }>('/api/auth/trusted-devices/revoke-all', {
      method: 'POST',
      body: {},
    });
    setRevokingDevices(false);
    setConfirmRevokeAllOpen(false);
    if (!res.ok) {
      showToast('Failed to revoke trusted devices', { message: res.error ?? 'Try again shortly.', variant: 'error' });
      return;
    }
    setTrustedDevices([]);
    showToast('All trusted devices revoked', {
      message: 'Every device will verify via email OTP on its next student sign-in.',
      variant: 'success',
    });
  };

  const savePrefs = async (next: NotificationPreferences) => {
    setPrefs(next);
    if (!profile) return;
    const { error } = await supabase.from('profiles').update({ notification_preferences: next }).eq('id', profile.id);
    if (!error) {
      await refreshAuthData();
      showToast('Preferences saved', { variant: 'success' });
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const minLen = settings?.password_min_length ?? 12;
    const strength = evaluatePasswordStrength(newPassword, minLen);
    if (!strength.valid) {
      showToast('Weak password', { message: strength.feedback, variant: 'warning' });
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('Passwords do not match', { variant: 'error' });
      return;
    }
    setSaving(true);
    const { error } = await updatePassword(newPassword);
    setSaving(false);
    if (error) {
      showToast('Password update failed', { message: error, variant: 'error' });
      return;
    }
    setNewPassword('');
    setConfirmPassword('');
    showToast('Password updated', { variant: 'success' });
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="font-display text-2xl font-bold">Account Settings &amp; Security</h1>
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Theme preferences, optional 2FA, password management, and login history.
        </p>
      </div>

      {/* Theme Mode */}
      <div className="card-surface p-6 space-y-3">
        <h2 className="text-sm font-semibold">Theme Preference</h2>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'light', label: 'Light', icon: Sun },
              { id: 'dark', label: 'Dark', icon: Moon },
              { id: 'system', label: 'System', icon: Monitor },
            ] as const
          ).map((opt) => {
            const Icon = opt.icon;
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTheme(opt.id as ThemeMode)}
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold border flex items-center justify-center gap-2 ${
                  active ? 'bg-[#4F46E5] text-white border-[#4F46E5]' : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Android App Version & Signed Updates (Native APK Only) */}
      {nativeAndroid && (
        <div className="hero-card-surface p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#4F46E5]" />
                  Attendify Android App Updates
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    (otaStatus && otaStatus.pendingBundleCode > 0) ||
                    (appVersionInfo && latestReleaseInfo && isAndroidUpdateAvailable(appVersionInfo, latestReleaseInfo))
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-[#D97706] border-amber-200 dark:border-amber-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#059669] border-emerald-200 dark:border-emerald-800'
                  }`}
                >
                  {(otaStatus && otaStatus.pendingBundleCode > 0) ||
                  (appVersionInfo && latestReleaseInfo && isAndroidUpdateAvailable(appVersionInfo, latestReleaseInfo))
                    ? 'Update Available'
                    : 'Up to Date'}
                </span>
              </div>
              <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] mt-1">
                ECDSA-signed over-the-air UI updates reflect automatically with zero APK reinstall.
              </p>
            </div>
            <button
              type="button"
              disabled={checkingAppUpdate}
              onClick={() => void handleManualUpdateCheck()}
              className="btn-secondary text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingAppUpdate ? 'animate-spin' : ''}`} />
              {checkingAppUpdate ? 'Checking...' : 'Check for Updates'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0] dark:border-[#3F3F46]">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Native APK</p>
              <p className="font-bold mt-0.5 tabular-metrics">v{appVersionInfo?.versionName ?? '1.0.0'} (Build {appVersionInfo?.versionCode ?? 1})</p>
            </div>
            <div className="p-3 rounded-xl bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0] dark:border-[#3F3F46]">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Active UI Bundle</p>
              <p className="font-bold mt-0.5 tabular-metrics">
                {otaStatus?.isUsingOtaBundle ? `v${otaStatus.activeBundleVersion} (#${otaStatus.activeBundleCode})` : 'Bundled v1.0.0'}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0] dark:border-[#3F3F46]">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Release Channel</p>
              <p className="font-bold mt-0.5 capitalize">{getOtaChannel()}</p>
            </div>
          </div>
          {otaStatus && otaStatus.pendingBundleCode > 0 && (
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                  OTA Bundle v{otaStatus.pendingBundleVersion} (#{otaStatus.pendingBundleCode}) ready
                </p>
                <p className="text-[#64748B] dark:text-[#A1A1AA]">
                  Cryptographically verified &amp; staged safely. Applies automatically on next launch.
                </p>
              </div>
              <button
                type="button"
                disabled={isAttendanceSessionBusy()}
                onClick={() => void applyPendingOtaIfSafe()}
                className="btn-primary text-xs"
              >
                Apply Now &amp; Reload
              </button>
            </div>
          )}
          {appVersionInfo && latestReleaseInfo && isAndroidUpdateAvailable(appVersionInfo, latestReleaseInfo) && (
            <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                  Update v{latestReleaseInfo.versionName} ready ({latestReleaseInfo.sizeLabel})
                </p>
                <p className="text-[#64748B] dark:text-[#A1A1AA]">
                  SHA-256 verified release signed with official Attendify key.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void openVerifiedApkDownload(latestReleaseInfo)}
                className="btn-primary text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                Download Update
              </button>
            </div>
          )}
        </div>
      )}

      {/* Optional 2FA */}
      <div className="card-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#4F46E5]" />
              Two-Factor Authentication ({profile?.role === 'admin' && settings?.require_admin_mfa ? 'Mandatory for Admin' : 'Authenticator App TOTP'})
            </h2>
            <p className="text-xs text-[#64748B]">Protect your account with Google Authenticator, Microsoft Authenticator, or Authy.</p>
          </div>
          {mfaEnabled ? (
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-[#059669] text-xs font-semibold">TOTP Active</span>
              <button type="button" onClick={() => void startMfaEnrollment()} className="btn-secondary text-xs">
                Re-enroll QR
              </button>
              <button type="button" onClick={() => void disableMfa()} className="btn-secondary text-xs text-[#DC2626]">
                Reset Policy Info
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => void startMfaEnrollment()} className="btn-secondary text-xs">
              Enable 2FA
            </button>
          )}
        </div>

        {enrollingQr && (
          <form onSubmit={confirmMfaEnrollment} className="p-4 rounded-xl elevated-surface space-y-3">
            <p className="text-xs text-[#64748B]">Scan this QR code with Google Authenticator / Microsoft Authenticator, then enter the 6-digit code:</p>
            <img src={enrollingQr} alt="2FA QR Code" className="w-40 h-40 rounded-lg bg-white p-2" />
            {manualSecret && (
              <p className="text-[11px] font-mono text-[#64748B] break-all">Manual setup key: {manualSecret}</p>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="input-field font-mono w-40"
              />
              <button type="submit" className="btn-primary">Verify &amp; Activate</button>
            </div>
          </form>
        )}

        {recoveryCodes && (
          <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
            <p className="text-xs font-semibold text-[#059669]">Save your single-use backup recovery codes (shown once):</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
              {recoveryCodes.map((rc) => (
                <div key={rc} className="px-2 py-1 rounded bg-white dark:bg-[#18181B] text-center border border-emerald-200 dark:border-emerald-800">
                  {rc}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Notification Preferences */}
      <div className="card-surface p-6 space-y-3">
        <h2 className="text-sm font-semibold">Notification Preferences</h2>
        {(
          [
            { key: 'in_app_attendance', label: 'In-app attendance updates' },
            { key: 'timetable_changes', label: 'Timetable cancellations & reschedule alerts' },
            { key: 'email_shortage', label: 'Shortage warning notifications' },
          ] as const
        ).map((item) => (
          <label key={item.key} className="flex items-center justify-between gap-4 cursor-pointer text-sm">
            <span>{item.label}</span>
            <input
              type="checkbox"
              checked={prefs[item.key]}
              onChange={(e) => void savePrefs({ ...prefs, [item.key]: e.target.checked })}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
        ))}
      </div>

      {/* Login Email Verification Challenge Toggle */}
      <div className="card-surface p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <MailCheck className="w-4 h-4 text-[#4F46E5]" />
            Login Email Verification Challenge
          </h2>
          <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
            Require a 6-digit single-use Brevo email code on every sign-in (in addition to new-device verification).
          </p>
        </div>
        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
          <input
            type="checkbox"
            checked={Boolean(profile?.login_email_verification_enabled)}
            onChange={(e) => void toggleLoginEmailVerification(e.target.checked)}
            className="w-4 h-4 accent-[#4F46E5]"
          />
          <span>{profile?.login_email_verification_enabled ? 'Enabled' : 'Disabled'}</span>
        </label>
      </div>

      {/* Password Change */}
      <form onSubmit={handlePasswordChange} className="card-surface p-6 space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#4F46E5]" />
          Change Password
        </h2>
        <PasswordStrengthField
          id="account-new-password"
          label="New Password"
          value={newPassword}
          onChange={setNewPassword}
          confirmValue={confirmPassword}
          onConfirmChange={setConfirmPassword}
          minLength={settings?.password_min_length ?? 12}
        />
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Updating Password...' : 'Update Password & Revoke Other Sessions'}
        </button>
      </form>

      {/* Trusted Devices & Active Sessions */}
      <div className="card-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Laptop className="w-4 h-4 text-[#059669]" />
              Trusted Devices &amp; Active Sessions
            </h2>
            <p className="text-xs text-[#64748B] flex items-center gap-1.5 mt-0.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#059669]" />
              {profile || session ? `Signed in as ${profile?.email}` : 'No active session'}
              {profile?.role === 'student' && ` · Devices stay trusted for up to ${trustDays} days`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={revokingSessions}
              onClick={() => void handleRevokeOtherSessions()}
              className="btn-secondary text-xs"
            >
              {revokingSessions ? 'Revoking...' : 'Log Out All Other Devices'}
            </button>
            <button type="button" onClick={() => void signOut({ forgetDevice: false })} className="btn-secondary text-xs text-[#DC2626]">
              Sign Out Here
            </button>
            {profile?.role === 'student' && (
              <button type="button" onClick={() => void signOut({ forgetDevice: true })} className="btn-secondary text-xs text-[#DC2626]">
                Sign Out &amp; Forget Device
              </button>
            )}
          </div>
        </div>

        <div className="pt-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
              Verified Trusted Browsers ({trustedDevices.length})
            </p>
            {trustedDevices.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmRevokeAllOpen(true)}
                className="text-xs font-semibold text-[#DC2626] hover:underline"
              >
                Revoke All Trusted Devices
              </button>
            )}
          </div>

          {loadingDevices ? (
            <p className="text-xs text-[#64748B]">Loading trusted devices...</p>
          ) : trustedDevices.length === 0 ? (
            <p className="text-xs text-[#64748B] py-2">
              No active persistent trusted devices. Completing Email OTP verification on a new browser registers it here automatically.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-xs">
              {trustedDevices.map((dev) => (
                <div key={dev.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium truncate max-w-xs sm:max-w-md">{dev.deviceLabel}</p>
                      {dev.isCurrent && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-[#059669] text-[10px] font-semibold">
                          Current Device
                        </span>
                      )}
                      {dev.isAttendanceApproved && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-[#4F46E5] dark:text-[#818CF8] text-[10px] font-semibold">
                          Attendance Approved
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      Verified {new Date(dev.firstSeenAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      {' · '}Last used {new Date(dev.lastSeenAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      {dev.expiresAt && ` · Expires ${new Date(dev.expiresAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeTrustedDevice(dev.id)}
                    className="btn-secondary text-[11px] px-2.5 py-1.5 text-[#DC2626] shrink-0"
                    title="Remove trusted device"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal
        isOpen={confirmRevokeAllOpen}
        onClose={() => !revokingDevices && setConfirmRevokeAllOpen(false)}
        title="Revoke All Trusted Devices?"
        subtitle="Every browser including this device will require Email OTP verification on your next login."
        footer={
          <>
            <button type="button" disabled={revokingDevices} onClick={() => setConfirmRevokeAllOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              disabled={revokingDevices}
              onClick={() => void handleRevokeAllTrustedDevices()}
              className="btn-primary bg-[#DC2626] hover:bg-red-700"
            >
              {revokingDevices ? 'Revoking...' : 'Confirm Revoke All'}
            </button>
          </>
        }
      >
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Active trusted-device cookies will be invalidated immediately without resetting your password or academic records.
        </p>
      </Modal>

      {/* Login Activity History */}
      <div className="card-surface p-6 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <History className="w-4 h-4 text-[#4F46E5]" />
          Recent Login Activity
        </h2>
        {loginHistory.length === 0 ? (
          <p className="text-xs text-[#64748B]">No login events logged yet.</p>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-xs">
            {loginHistory.map((item) => (
              <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-semibold uppercase">{item.event_type.replace('_', ' ')}</span>
                  <p className="text-[11px] text-[#64748B] truncate max-w-xs">{item.user_agent ?? 'Web Browser'}</p>
                </div>
                <span className="text-[#64748B]">{new Date(item.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Active Session Footer (Legacy summary replaced above by Trusted Devices panel) */}
    </div>
  );
}
