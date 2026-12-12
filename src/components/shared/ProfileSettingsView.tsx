import React, { useState } from 'react';
import { KeyRound, Laptop, Monitor, Moon, Save, ShieldCheck, Sun, User } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme, type ThemeMode } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/StatusBadge';
import type { NotificationPreferences } from '../../types/database';

export function ProfileView() {
  const { profile, teacher, student, user, refreshAuthData } = useAuth();
  const { showToast } = useToast();
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url ?? '');
  const [saving, setSaving] = useState(false);

  // Student identity correction request modal
  const [reqOpen, setReqOpen] = useState(false);
  const [reqRoll, setReqRoll] = useState(student?.roll_number ?? '');
  const [reqPrn, setReqPrn] = useState(student?.prn_number ?? '');
  const [reqReason, setReqReason] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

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
    showToast('Identity correction request submitted to administrator', { variant: 'success' });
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
          Manage your profile photo, display name, and review verified institutional identity.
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
          <div className="grid grid-cols-2 gap-3 text-xs p-4 rounded-xl elevated-surface">
            <div><p className="text-[#64748B]">Faculty ID</p><p className="font-mono font-semibold">{teacher.faculty_id}</p></div>
            <div><p className="text-[#64748B]">Department</p><p className="font-semibold">{teacher.department?.name ?? '--'}</p></div>
          </div>
        )}

        {student && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs p-4 rounded-xl elevated-surface">
              <div><p className="text-[#64748B]">Roll No (Locked)</p><p className="font-mono font-semibold">{student.roll_number}</p></div>
              <div><p className="text-[#64748B]">PRN (Locked)</p><p className="font-mono font-semibold">{student.prn_number}</p></div>
              <div><p className="text-[#64748B]">Course</p><p className="font-semibold">{student.course?.code}</p></div>
              <div><p className="text-[#64748B]">Division</p><p className="font-semibold">{student.division?.name}</p></div>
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Phone Number (Optional)</label>
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Profile Photo URL (Optional)</label>
              <input type="url" value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} placeholder="https://..." className="input-field" />
            </div>
          </div>
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </div>

      <Modal isOpen={reqOpen} onClose={() => setReqOpen(false)} title="Request Institutional Identity Update">
        <form onSubmit={handleIdentityRequest} className="space-y-4">
          <p className="text-xs text-[#64748B]">
            Verified enrollment attributes cannot be edited directly. Submit a request for administrator review.
          </p>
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
  const { profile, session, updatePassword, signOut, refreshAuthData } = useAuth();
  const { theme, setTheme } = useTheme();
  const { showToast } = useToast();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreferences>(
    profile?.notification_preferences ?? {
      email_shortage: true,
      in_app_attendance: true,
      timetable_changes: true,
      browser_push: false,
    }
  );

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
    if (newPassword.length < 8) {
      showToast('Password too short', { message: 'Use at least 8 characters.', variant: 'warning' });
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
        <h1 className="font-display text-2xl font-bold">Account Settings</h1>
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Theme mode, notification preferences, security, and active session management.
        </p>
      </div>

      {/* Theme Mode (Light / Dark / System) */}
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
                  active
                    ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                    : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Notification & Privacy Preferences */}
      <div className="card-surface p-6 space-y-3">
        <h2 className="text-sm font-semibold">Notification &amp; Privacy Preferences</h2>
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

      {/* Password Change */}
      <form onSubmit={handlePasswordChange} className="card-surface p-6 space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#4F46E5]" />
          Change Password
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password" className="input-field" />
          <input type="password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm password" className="input-field" />
        </div>
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Updating...' : 'Update Password'}
        </button>
      </form>

      {/* Active Session Management */}
      <div className="card-surface p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Laptop className="w-4 h-4 text-[#059669]" />
            Active Authenticated Session
          </h2>
          <p className="text-xs text-[#64748B] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#059669]" />
            {session ? `Signed in as ${profile?.email}` : 'No active session'}
          </p>
        </div>
        <button type="button" onClick={() => void signOut()} className="btn-secondary text-[#DC2626]">
          Sign Out Everywhere
        </button>
      </div>
    </div>
  );
}
