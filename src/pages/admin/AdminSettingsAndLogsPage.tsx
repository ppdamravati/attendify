import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Save, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import type { ActivityLog, AttendanceCorrection, InstitutionSettings, LatePolicy } from '../../types/database';

export function AdminSettingsPage() {
  const { refreshAuthData } = useAuth();
  const { showToast } = useToast();
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase
      .from('institution_settings')
      .select('*')
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setSettings(data as InstitutionSettings);
        setLoading(false);
      });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    const { error } = await supabase
      .from('institution_settings')
      .update({
        institution_name: settings.institution_name.trim(),
        institution_code: settings.institution_code.trim(),
        min_attendance_percentage: Number(settings.min_attendance_percentage),
        warning_threshold_percentage: Number(settings.warning_threshold_percentage),
        late_policy: settings.late_policy,
        require_correction_approval: settings.require_correction_approval,
        allow_student_self_registration: settings.allow_student_self_registration,
        timezone: settings.timezone,
      })
      .eq('id', settings.id);

    setSaving(false);
    if (error) {
      showToast('Failed to save settings', { message: error.message, variant: 'error' });
      return;
    }
    await refreshAuthData();
    showToast('Institution settings saved', { variant: 'success' });
  };

  if (loading || !settings) return <TableSkeleton rows={4} />;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold">Institution Settings</h1>
        <p className="text-sm text-[#64748B]">Configure attendance thresholds, late policy, and governance controls.</p>
      </div>

      <form onSubmit={handleSave} className="card-surface p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Institution Name</label>
            <input
              type="text"
              required
              value={settings.institution_name}
              onChange={(e) => setSettings((s) => (s ? { ...s, institution_name: e.target.value } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Institution Code</label>
            <input
              type="text"
              required
              value={settings.institution_code}
              onChange={(e) => setSettings((s) => (s ? { ...s, institution_code: e.target.value } : s))}
              className="input-field"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Minimum Attendance (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={settings.min_attendance_percentage}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, min_attendance_percentage: Number(e.target.value) } : s))
              }
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Warning Threshold (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={settings.warning_threshold_percentage}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, warning_threshold_percentage: Number(e.target.value) } : s))
              }
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Late Attendance Policy</label>
            <select
              value={settings.late_policy}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, late_policy: e.target.value as LatePolicy } : s))
              }
              className="input-field"
            >
              <option value="count_as_present">Count as Present (1.0)</option>
              <option value="count_as_half">Count as Half (0.5)</option>
              <option value="count_as_absent">Count as Absent (0.0)</option>
            </select>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Require Admin Approval for Corrections</p>
              <p className="text-xs text-[#64748B]">When enabled, teacher &amp; student correction requests require admin review.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.require_correction_approval}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, require_correction_approval: e.target.checked } : s))
              }
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Allow Student Self-Registration</p>
              <p className="text-xs text-[#64748B]">Students link to verified enrollment records or queue for verification.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.allow_student_self_registration}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, allow_student_self_registration: e.target.checked } : s))
              }
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
        </div>

        <button type="submit" disabled={saving} className="btn-primary">
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>
    </div>
  );
}

export function AdminLogsPage() {
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase
      .from('activity_logs')
      .select('*, actor:profiles(full_name, email)')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data }) => {
        if (data) setLogs(data as ActivityLog[]);
        setLoading(false);
      });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Audit &amp; Activity Logs</h1>
        <p className="text-sm text-[#64748B]">Permanent system audit trail of submissions, corrections, and admin operations.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={6} />
      ) : logs.length === 0 ? (
        <EmptyState title="No logs recorded" description="System audit events will appear here automatically." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Timestamp (IST)</th>
                  <th className="px-5 py-3">Action</th>
                  <th className="px-5 py-3">Actor</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {new Date(log.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{log.action}</td>
                    <td className="px-5 py-3">{log.actor?.full_name ?? 'System'}</td>
                    <td className="px-5 py-3"><StatusBadge status={log.actor_role} /></td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{log.entity_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminCorrectionsPage() {
  const { showToast } = useToast();
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('attendance_corrections')
      .select(
        '*, student:students(full_name, roll_number), session:attendance_sessions(session_date, subject:subjects(code, name)), requester:profiles!attendance_corrections_requested_by_fkey(full_name)'
      )
      .order('created_at', { ascending: false });
    if (data) setCorrections(data as AttendanceCorrection[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReview = async (id: string, decision: 'approved' | 'rejected') => {
    const { error } = await supabase.rpc('review_attendance_correction', {
      p_correction_id: id,
      p_decision: decision,
      p_review_notes: `Reviewed by admin (${decision})`,
    });
    if (error) {
      showToast('Review failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Correction ${decision}`, { variant: decision === 'approved' ? 'success' : 'warning' });
    void load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Attendance Correction Requests</h1>
        <p className="text-sm text-[#64748B]">Review and audit requested attendance modifications.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={5} />
      ) : corrections.length === 0 ? (
        <EmptyState title="No correction requests" description="Submitted correction requests appear here." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Subject &amp; Date</th>
                  <th className="px-5 py-3">Change</th>
                  <th className="px-5 py-3">Reason</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {corrections.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium">{c.student?.full_name}</p>
                      <p className="text-xs text-[#64748B]">{c.student?.roll_number} &middot; by {c.requester?.full_name}</p>
                    </td>
                    <td className="px-5 py-3 text-xs">
                      <p className="font-semibold">{c.session?.subject?.code} {c.session?.subject?.name}</p>
                      <p className="text-[#64748B]">{c.session?.session_date}</p>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={c.original_status} />
                        <span>&rarr;</span>
                        <StatusBadge status={c.updated_status} />
                      </div>
                    </td>
                    <td className="px-5 py-3 text-xs max-w-xs">{c.reason}</td>
                    <td className="px-5 py-3"><StatusBadge status={c.approval_status} /></td>
                    <td className="px-5 py-3 text-right">
                      {c.approval_status === 'pending' && (
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleReview(c.id, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReview(c.id, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-red-50 text-red-700 hover:bg-red-100"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
