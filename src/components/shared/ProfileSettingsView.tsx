import React, { useState } from 'react';
import { KeyRound, Moon, Save, Sun, User } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../ui/StatusBadge';

export function ProfileView() {
  const { profile, teacher, student, refreshAuthData } = useAuth();
  const { showToast } = useToast();
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    const { error } = await supabase
      .from('profiles')
      .update({ full_name: fullName.trim(), phone: phone.trim() || null })
      .eq('id', profile.id);
    setSaving(false);
    if (error) {
      showToast('Update failed', { message: error.message, variant: 'error' });
      return;
    }
    await refreshAuthData();
    showToast('Profile updated', { variant: 'success' });
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <User className="w-6 h-6 text-[#4F46E5]" />
          My Profile
        </h1>
        <p className="text-sm text-[#64748B]">View institutional identity and update contact details.</p>
      </div>

      <div className="card-surface p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0] dark:border-slate-800">
          <div>
            <p className="text-lg font-bold">{profile?.full_name}</p>
            <p className="text-xs text-[#64748B]">{profile?.email}</p>
          </div>
          <StatusBadge status={profile?.role ?? 'student'} />
        </div>

        {teacher && (
          <div className="grid grid-cols-2 gap-3 text-xs p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60">
            <div>
              <p className="text-[#64748B]">Faculty ID</p>
              <p className="font-mono font-semibold">{teacher.faculty_id}</p>
            </div>
            <div>
              <p className="text-[#64748B]">Department</p>
              <p className="font-semibold">{teacher.department?.name ?? '--'}</p>
            </div>
          </div>
        )}

        {student && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60">
            <div>
              <p className="text-[#64748B]">Roll No</p>
              <p className="font-mono font-semibold">{student.roll_number}</p>
            </div>
            <div>
              <p className="text-[#64748B]">PRN</p>
              <p className="font-mono font-semibold">{student.prn_number}</p>
            </div>
            <div>
              <p className="text-[#64748B]">Course</p>
              <p className="font-semibold">{student.course?.code}</p>
            </div>
            <div>
              <p className="text-[#64748B]">Division</p>
              <p className="font-semibold">{student.division?.name}</p>
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Full Name</label>
            <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="input-field" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Phone Number (Optional)</label>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="input-field" />
          </div>
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function AccountSettingsView() {
  const { updatePassword } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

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
        <h1 className="text-2xl font-bold">Account Settings</h1>
        <p className="text-sm text-[#64748B]">Appearance preferences and account security.</p>
      </div>

      <div className="card-surface p-6 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">Color Theme</h2>
          <p className="text-xs text-[#64748B]">Switch between light and dark interface modes.</p>
        </div>
        <button type="button" onClick={toggleTheme} className="btn-secondary">
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
      </div>

      <form onSubmit={handlePasswordChange} className="card-surface p-6 space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#4F46E5]" />
          Change Password
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password"
            className="input-field"
          />
          <input
            type="password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password"
            className="input-field"
          />
        </div>
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
