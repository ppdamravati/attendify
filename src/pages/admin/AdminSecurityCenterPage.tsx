import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Ban,
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { maskEmailAddress } from '../../utils/security';
import type { Profile, SecurityAuditLog } from '../../types/database';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';

interface SecurityOverviewResponse {
  auditLogs: SecurityAuditLog[];
  profiles: Profile[];
  activeSessions: Array<{
    id: string;
    user_id: string;
    device_label: string | null;
    aal_level: string;
    last_activity_at: string;
    created_at: string;
  }>;
  mfaUserIds: string[];
  pendingStudentsCount: number;
  pendingInvitesCount: number;
  recentCorrections: Array<{
    id: string;
    original_status: string;
    updated_status: string;
    approval_status: string;
    reason: string;
    created_at: string;
  }>;
  configStatus: Record<string, boolean>;
}

export function AdminSecurityCenterPage() {
  const { settings, aalLevel, hasVerifiedMfa, refreshAuthData } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'events' | 'accounts' | 'sessions' | 'corrections' | 'policies'>('events');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('all');

  const [data, setData] = useState<SecurityOverviewResponse>({
    auditLogs: [],
    profiles: [],
    activeSessions: [],
    mfaUserIds: [],
    pendingStudentsCount: 0,
    pendingInvitesCount: 0,
    recentCorrections: [],
    configStatus: {},
  });

  const [suspendTarget, setSuspendTarget] = useState<{ profile: Profile; nextStatus: 'suspended' | 'active' } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [busy, setBusy] = useState(false);

  const loadCenter = useCallback(async () => {
    setLoading(true);
    const res = await apiRequest<SecurityOverviewResponse>('/api/admin/security/overview', { method: 'GET' });
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      showToast('Security overview error', { message: res.error ?? 'Failed to fetch security center', variant: 'error' });
    }
    setLoading(false);
  }, [showToast]);

  useEffect(() => {
    void loadCenter();
  }, [loadCenter]);

  const summary = useMemo(() => {
    const failedLogins = data.auditLogs.filter((l) => l.event_type.includes('LOGIN_FAILED')).length;
    const suspendedAccounts = data.profiles.filter((p) => ['suspended', 'disabled'].includes(p.status)).length;
    const adminsTotal = data.profiles.filter((p) => p.role === 'admin').length;
    const mfaAdmins = data.profiles.filter((p) => p.role === 'admin' && data.mfaUserIds.includes(p.id)).length;
    return { failedLogins, suspendedAccounts, adminsTotal, mfaAdmins };
  }, [data]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.auditLogs.filter((log) => {
      const matchQ =
        !q ||
        log.event_type.toLowerCase().includes(q) ||
        (log.actor_email ?? '').toLowerCase().includes(q);
      const matchSev = severityFilter === 'all' || log.severity === severityFilter;
      return matchQ && matchSev;
    });
  }, [data.auditLogs, search, severityFilter]);

  const handleRevokeSessions = async (target: Profile) => {
    setBusy(true);
    const res = await apiRequest('/api/admin/sessions/revoke', {
      method: 'POST',
      body: { targetUserId: target.id },
    });
    setBusy(false);
    if (!res.ok) {
      showToast('Session revocation failed', { message: res.error ?? 'Forbidden', variant: 'error' });
      return;
    }
    showToast(`Sessions revoked for ${target.full_name}`, { variant: 'success' });
    await loadCenter();
  };

  const handleAccountStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    if (suspendTarget.nextStatus === 'suspended' && !suspendReason.trim()) {
      showToast('Mandatory suspension reason required', { variant: 'warning' });
      return;
    }

    setBusy(true);
    const res = await apiRequest('/api/admin/accounts/status', {
      method: 'POST',
      body: {
        targetUserId: suspendTarget.profile.id,
        newStatus: suspendTarget.nextStatus,
        reason: suspendReason.trim() || 'Reactivated by administrator',
      },
    });
    setBusy(false);

    if (!res.ok) {
      showToast('Status update failed', { message: res.error ?? 'Error updating account', variant: 'error' });
      return;
    }

    setSuspendTarget(null);
    setSuspendReason('');
    showToast('Account status updated & Brevo notification sent', { variant: 'success' });
    await loadCenter();
  };

  const updateSecurityPolicy = async (patch: Record<string, unknown>) => {
    if (!settings) return;
    const { error } = await supabase.from('institution_settings').update(patch).eq('id', settings.id);
    if (error) {
      showToast('Policy update failed', { message: error.message, variant: 'error' });
      return;
    }
    await refreshAuthData();
    showToast('Institutional security policy updated', { variant: 'success' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-[#4F46E5]" />
            Administrator Security Center
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Monitor immutable audit logs, active sessions, TOTP MFA compliance, attendance corrections, and server configuration status.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold ${
              aalLevel === 'aal2'
                ? 'bg-emerald-50 text-[#059669] dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-amber-50 text-[#D97706] dark:bg-amber-950/50 dark:text-amber-300'
            }`}
          >
            Session: {aalLevel.toUpperCase()} {hasVerifiedMfa ? '(TOTP Active)' : '(Setup TOTP)'}
          </span>
          <Link to="/admin/email-center" className="btn-secondary text-xs">
            <Mail className="w-3.5 h-3.5" /> Email Studio
          </Link>
          <button type="button" onClick={() => void loadCenter()} className="btn-secondary text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Link to="/admin/registrations" className="card-surface p-4 hover:border-[#4F46E5] transition-colors">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-[#4F46E5]" /> Pending Students
          </p>
          <p className="text-2xl font-bold tabular-metrics mt-1">{data.pendingStudentsCount}</p>
        </Link>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" /> Failed Logins
          </p>
          <p className="text-2xl font-bold tabular-metrics mt-1">{summary.failedLogins}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#059669]" /> Active Sessions
          </p>
          <p className="text-2xl font-bold tabular-metrics mt-1">{data.activeSessions.length}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-[#4F46E5]" /> Admin MFA Compliance
          </p>
          <p className="text-2xl font-bold tabular-metrics mt-1">
            {summary.mfaAdmins}/{summary.adminsTotal}
          </p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5">
            <Ban className="w-3.5 h-3.5 text-[#DC2626]" /> Suspended
          </p>
          <p className="text-2xl font-bold tabular-metrics mt-1">{summary.suspendedAccounts}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E2E8F0] dark:border-[#3F3F46] pb-3">
        {(
          [
            { id: 'events', label: 'Audit Events', icon: Activity },
            { id: 'accounts', label: 'Accounts & Revocation', icon: Users },
            { id: 'sessions', label: 'Active Sessions', icon: LogOut },
            { id: 'corrections', label: 'Attendance Modifications', icon: ShieldAlert },
            { id: 'policies', label: 'Policies & Config Health', icon: KeyRound },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[#4F46E5] text-white'
                  : 'bg-white dark:bg-[#18181B] border border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : tab === 'events' ? (
        <div className="space-y-4">
          <div className="card-surface p-4 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3.5" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter event types or masked actor..."
                className="input-field pl-10"
              />
            </div>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="input-field sm:w-44"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
          </div>

          <div className="card-surface overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-[#18181B] border-b border-[#E2E8F0] dark:border-[#3F3F46] uppercase text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">Timestamp (IST)</th>
                  <th className="px-4 py-3">Event Type</th>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">AAL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-3 whitespace-nowrap text-[#64748B]">
                      {new Date(log.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">{log.event_type}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase ${
                          log.severity === 'critical' || log.severity === 'high'
                            ? 'bg-red-50 text-[#DC2626]'
                            : log.severity === 'warning'
                              ? 'bg-amber-50 text-[#D97706]'
                              : 'bg-slate-100 text-[#64748B] dark:bg-zinc-800'
                        }`}
                      >
                        {log.severity}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {log.actor_email ?? 'Unauthenticated'}
                      {log.actor_role && <span className="ml-1.5 text-[10px] uppercase text-[#64748B]">({log.actor_role})</span>}
                    </td>
                    <td className="px-4 py-3 font-mono">{log.aal_level ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'accounts' ? (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-[#18181B] border-b border-[#E2E8F0] dark:border-[#3F3F46] uppercase text-[#64748B]">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">MFA</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Security Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {data.profiles.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{p.full_name}</p>
                    <p className="font-mono text-[11px] text-[#64748B]">{maskEmailAddress(p.email)}</p>
                  </td>
                  <td className="px-4 py-3 uppercase font-semibold">{p.role}</td>
                  <td className="px-4 py-3">
                    {data.mfaUserIds.includes(p.id) ? (
                      <span className="text-[#059669] font-semibold">TOTP Enrolled</span>
                    ) : (
                      <span className="text-[#64748B]">None</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      status={
                        p.status === 'active'
                          ? 'active'
                          : p.status === 'rejected'
                            ? 'rejected'
                            : p.status === 'suspended' || p.status === 'disabled'
                              ? 'suspended'
                              : 'pending'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right space-x-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRevokeSessions(p)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#3F3F46] text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <LogOut className="w-3 h-3" /> Revoke Sessions
                    </button>
                    {p.status === 'suspended' || p.status === 'disabled' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setSuspendReason('');
                          setSuspendTarget({ profile: p, nextStatus: 'active' });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-[#059669] text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" /> Reactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setSuspendReason('');
                          setSuspendTarget({ profile: p, nextStatus: 'suspended' });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-red-50 text-[#DC2626] text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Ban className="w-3 h-3" /> Suspend
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'sessions' ? (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-[#18181B] border-b border-[#E2E8F0] dark:border-[#3F3F46] uppercase text-[#64748B]">
              <tr>
                <th className="px-4 py-3">User ID</th>
                <th className="px-4 py-3">Device Label</th>
                <th className="px-4 py-3">Assurance</th>
                <th className="px-4 py-3">Last Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {data.activeSessions.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-[#64748B]">No active opaque sessions recorded.</td></tr>
              ) : (
                data.activeSessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-mono">{s.user_id.slice(0, 8)}...</td>
                    <td className="px-4 py-3 truncate max-w-xs">{s.device_label ?? 'Browser'}</td>
                    <td className="px-4 py-3 font-mono uppercase">{s.aal_level}</td>
                    <td className="px-4 py-3 text-[#64748B]">
                      {new Date(s.last_activity_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : tab === 'corrections' ? (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-[#18181B] border-b border-[#E2E8F0] dark:border-[#3F3F46] uppercase text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Change</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Documented Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {data.recentCorrections.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 text-[#64748B]">
                    {new Date(c.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </td>
                  <td className="px-4 py-3 font-mono uppercase">
                    {c.original_status} &rarr; {c.updated_status}
                  </td>
                  <td className="px-4 py-3 uppercase font-semibold">{c.approval_status}</td>
                  <td className="px-4 py-3">{c.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="card-surface p-6 space-y-5 text-sm">
            <h2 className="font-semibold">Authentication &amp; MFA Policies</h2>
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="font-medium">Admin TOTP MFA Step-Up (When Enrolled)</p>
                <p className="text-xs text-[#64748B]">Requires authenticator verification on login for admins who enable 2FA.</p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings?.require_admin_mfa ?? true)}
                onChange={(e) => void updateSecurityPolicy({ require_admin_mfa: e.target.checked })}
                className="w-4 h-4 accent-[#4F46E5]"
              />
            </label>
            <div>
              <label className="block font-medium mb-1">Login Verification Policy (Brevo)</label>
              <select
                value={settings?.require_login_email_verification_policy ?? 'new_device'}
                onChange={(e) => void updateSecurityPolicy({ require_login_email_verification_policy: e.target.value })}
                className="input-field max-w-xs"
              >
                <option value="new_device">Challenge New / Unrecognized Devices</option>
                <option value="every_login">Require 6-Digit Email Code Every Login</option>
                <option value="off">Optional (User Opt-In Only)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Brevo Daily Email Budget (Free Tier Default: 300)</label>
              <input
                type="number"
                min={50}
                max={100000}
                value={settings?.daily_email_budget ?? 300}
                onChange={(e) => void updateSecurityPolicy({ daily_email_budget: Math.max(50, Number(e.target.value) || 300) })}
                className="input-field max-w-[160px]"
              />
            </div>
          </div>

          <div className="card-surface p-6 space-y-3 text-xs">
            <h2 className="text-sm font-semibold">Server Environment &amp; Key Health (Boolean Only)</h2>
            <p className="text-[#64748B]">Verifies secret presence on server runtime without exposing values.</p>
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {Object.entries(data.configStatus).map(([k, ok]) => (
                <div key={k} className="py-2.5 flex items-center justify-between">
                  <span className="font-mono">{k}</span>
                  <span className={`font-semibold ${ok ? 'text-[#059669]' : 'text-[#D97706]'}`}>
                    {ok ? 'Configured' : 'Not Configured / Fallback'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(suspendTarget)}
        onClose={() => setSuspendTarget(null)}
        title={suspendTarget?.nextStatus === 'active' ? 'Reactivate User Account' : 'Suspend User Account'}
      >
        {suspendTarget && (
          <form onSubmit={handleAccountStatusSubmit} className="space-y-4">
            <p className="text-xs text-[#64748B]">
              Target user: <strong className="text-[#0F172A] dark:text-white">{suspendTarget.profile.full_name}</strong> ({maskEmailAddress(suspendTarget.profile.email)})
            </p>
            {suspendTarget.nextStatus === 'suspended' && (
              <div>
                <label className="block text-xs font-semibold mb-1.5">Mandatory Suspension Reason</label>
                <textarea
                  rows={3}
                  required
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="Document the reason for suspending access..."
                  className="input-field"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSuspendTarget(null)} className="btn-secondary">Cancel</button>
              <button
                type="submit"
                disabled={busy}
                className={suspendTarget.nextStatus === 'active' ? 'btn-primary' : 'px-4 py-2 rounded-xl bg-[#DC2626] text-white text-xs font-semibold'}
              >
                {busy ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
