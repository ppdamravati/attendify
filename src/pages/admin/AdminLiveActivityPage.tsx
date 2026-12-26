import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Cpu,
  Download,
  Filter,
  Globe,
  LogIn,
  LogOut,
  PauseCircle,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, getNativeAccessToken } from '../../utils/apiClient';
import { resolveApiUrl } from '../../lib/native';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';

export interface LiveActivityEventItem {
  id: string;
  timestamp: string;
  actorName: string;
  actorEmailMasked: string | null;
  role: string;
  eventType: string;
  eventCategory:
    | 'auth_success'
    | 'auth_logout'
    | 'auth_failure'
    | 'account_status'
    | 'password_change'
    | 'mfa_change'
    | 'attendance_submission'
    | 'attendance_correction'
    | 'leave_decision'
    | 'admin_action';
  eventLabel: string;
  outcome: 'success' | 'failure' | 'blocked' | 'warning' | 'info';
  summary: string;
  networkTag: string | null;
  source: 'security_audit' | 'activity_log';
}

export interface LiveOnlineUserItem {
  userId: string;
  name: string;
  emailMasked: string | null;
  role: string;
  channel: 'web' | 'android_native';
  aalLevel: 'aal1' | 'aal2';
  deviceLabel: string | null;
  lastActivityAt: string;
  window: 'now_2m' | 'recent_5m' | 'recent_30m';
}

export interface LiveActivityDashboardPayload {
  ok: boolean;
  generatedAt: string;
  onlinePresenceMode: 'estimated';
  onlinePresenceLabel: string;
  pollIntervalSeconds: number;
  accountCounts: {
    total: number;
    byRole: {
      admin: number;
      teacher: number;
      student: number;
      hod: number;
      parent: number;
    };
    byStatus: {
      active: number;
      inactive: number;
      suspended: number;
      disabled: number;
      pending: number;
      rejected: number;
    };
  };
  presenceCounts: {
    activeNowEstimated: number;
    onlineLast5mEstimated: number;
    onlineLast30mEstimated: number;
    activeSessionRowsLast30m: number;
    redisPresenceActiveLast30m: number;
  };
  onlineUsers?: LiveOnlineUserItem[];
  eventCategoryCounts24h?: Record<string, number>;
  systemSnapshot?: {
    redisConnected: boolean;
    trustedDevicesActive: number;
    pushDevicesActive: number;
    pendingRegistrations: number;
    pendingCorrections: number;
    pendingLeaves: number;
    totalEvents24h: number;
  };
  authMetrics: {
    last1h: { logins: number; logouts: number; failedSignIns: number };
    last24h: { logins: number; logouts: number; failedSignIns: number };
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    truncatedWindow: boolean;
  };
  events: LiveActivityEventItem[];
}

const ROLE_OPTIONS = [
  { value: 'all', label: 'All Roles' },
  { value: 'student', label: 'Student' },
  { value: 'teacher', label: 'Teacher' },
  { value: 'hod', label: 'HOD' },
  { value: 'parent', label: 'Parent' },
  { value: 'admin', label: 'Admin' },
] as const;

const EVENT_CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Event Types' },
  { value: 'auth_success', label: 'Sign-Ins (Success)' },
  { value: 'auth_logout', label: 'Sign-Outs' },
  { value: 'auth_failure', label: 'Failed Sign-Ins' },
  { value: 'account_status', label: 'Account Status Changes' },
  { value: 'password_change', label: 'Password Changes' },
  { value: 'mfa_change', label: 'MFA & Session Security' },
  { value: 'attendance_submission', label: 'Attendance Submissions' },
  { value: 'attendance_correction', label: 'Attendance Corrections' },
  { value: 'leave_decision', label: 'Leave Decisions' },
  { value: 'admin_action', label: 'Admin Actions' },
] as const;

const OUTCOME_OPTIONS = [
  { value: 'all', label: 'All Outcomes' },
  { value: 'success', label: 'Success' },
  { value: 'failure', label: 'Failure' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'warning', label: 'Warning' },
  { value: 'info', label: 'Info' },
] as const;

const RANGE_OPTIONS = [
  { value: '1h', label: 'Last 1 Hour' },
  { value: '24h', label: 'Last 24 Hours' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: 'custom', label: 'Custom Range' },
] as const;

function mapOutcomeBadgeStatus(outcome: LiveActivityEventItem['outcome']): string {
  if (outcome === 'success') return 'verified';
  if (outcome === 'failure') return 'rejected';
  if (outcome === 'blocked') return 'suspended';
  if (outcome === 'warning') return 'warning';
  return 'scheduled';
}

function formatDateTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function AdminLiveActivityPage() {
  const toast = useToast();

  const [data, setData] = useState<LiveActivityDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState<string | null>(null);

  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.hidden) : false
  );

  // Filters & Pagination
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [role, setRole] = useState('all');
  const [eventCategory, setEventCategory] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const [range, setRange] = useState('24h');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const inFlightRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);

  // Debounce search input so rapid typing avoids redundant queries
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    params.set('role', role);
    params.set('eventCategory', eventCategory);
    params.set('outcome', outcome);
    params.set('range', range);
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (range === 'custom') {
      if (fromDate) params.set('from', new Date(fromDate).toISOString());
      if (toDate) params.set('to', new Date(toDate).toISOString());
    }
    return params.toString();
  }, [page, pageSize, role, eventCategory, outcome, range, debouncedSearch, fromDate, toDate]);

  const loadLiveActivity = useCallback(
    async (opts?: { manual?: boolean; bypassDedupe?: boolean }) => {
      if (inFlightRef.current && !opts?.manual) return;
      inFlightRef.current = true;
      if (!hasLoadedOnceRef.current) setLoading(true);
      else setRefreshing(true);

      try {
        const res = await apiRequest<LiveActivityDashboardPayload>(
          `/api/admin/live-activity?${queryString}`,
          {
            method: 'GET',
            bypassDedupe: opts?.manual || opts?.bypassDedupe || true,
            timeoutMs: 12000,
          }
        );

        if (!res.ok || !res.data) {
          const msg = res.error ?? 'Failed to load live user activity.';
          if (hasLoadedOnceRef.current) {
            setStaleWarning(`Refresh failed (${msg}). Showing last captured snapshot.`);
          } else {
            setError(msg);
          }
          return;
        }

        hasLoadedOnceRef.current = true;
        setData(res.data);
        setError(null);
        setStaleWarning(null);
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [queryString]
  );

  // Initial load and filter-change load
  useEffect(() => {
    void loadLiveActivity({ bypassDedupe: true });
  }, [loadLiveActivity]);

  // Pause polling when tab is hidden; resume and fetch when visible again
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;

    const handleVisibilityChange = () => {
      const hidden = Boolean(document.hidden);
      setIsTabHidden(hidden);
      if (!hidden) {
        void loadLiveActivity({ bypassDedupe: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [loadLiveActivity]);

  // 10-second polling interval while tab is visible
  useEffect(() => {
    if (isTabHidden) return undefined;
    const intervalMs = (data?.pollIntervalSeconds ?? 10) * 1000;
    const id = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void loadLiveActivity({ bypassDedupe: true });
      }
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [isTabHidden, data?.pollIntervalSeconds, loadLiveActivity]);

  const handleResetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setRole('all');
    setEventCategory('all');
    setOutcome('all');
    setRange('24h');
    setFromDate('');
    setToDate('');
    setPage(1);
    setPageSize(25);
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const headers: Record<string, string> = {};
      const nativeBearer = getNativeAccessToken();
      if (nativeBearer) {
        headers.Authorization = `Bearer ${nativeBearer}`;
      }
      const res = await fetch(resolveApiUrl(`/api/admin/live-activity/export?${queryString}`), {
        method: 'GET',
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        toast.showToast('Export failed', {
          message: `Server returned ${res.status} while exporting activity CSV.`,
          variant: 'error',
        });
        return;
      }
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `attendify-live-activity-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.showToast('CSV Export Ready', {
        message: 'Filtered read-only activity log downloaded.',
        variant: 'success',
      });
    } catch {
      toast.showToast('Export failed', {
        message: 'Unable to download activity CSV.',
        variant: 'error',
      });
    } finally {
      setExportingCsv(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="card-surface p-5">
          <p className="text-sm font-medium text-[#64748B] dark:text-[#94A3B8]">
            Loading Live User Activity telemetry...
          </p>
        </div>
        <TableSkeleton rows={8} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <EmptyState
        variant="error"
        title="Unable to Load Live User Activity"
        description={error}
        action={
          <button
            type="button"
            onClick={() => void loadLiveActivity({ manual: true })}
            className="btn-primary text-xs px-4 py-2"
          >
            Retry Telemetry Fetch
          </button>
        }
      />
    );
  }

  const hasActiveFilters =
    debouncedSearch !== '' ||
    role !== 'all' ||
    eventCategory !== 'all' ||
    outcome !== 'all' ||
    range !== '24h';

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header & Live Polling Status */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#FAFAFA]">
              Live User Activity
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Read-Only Monitor
            </span>
            <span
              data-testid="live-polling-badge"
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                isTabHidden
                  ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60'
              }`}
            >
              {isTabHidden ? (
                <>
                  <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  Paused (Tab Hidden)
                </>
              ) : (
                <>
                  <Radio className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
                  Live · 10s Polling
                </>
              )}
            </span>
          </div>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA] mt-1">
            Institution-wide account distribution, estimated online presence, and redacted audit events.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {data?.generatedAt && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-[#E2E8F0] dark:border-zinc-800">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              Updated {formatDateTime(data.generatedAt)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadLiveActivity({ manual: true })}
            disabled={refreshing}
            className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh Now
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            disabled={exportingCsv}
            className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {exportingCsv ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      {/* Stale data / partial fallback notice */}
      {staleWarning && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/30 px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            {staleWarning}
          </span>
          <button
            type="button"
            onClick={() => void loadLiveActivity({ manual: true })}
            className="underline font-semibold shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {data && (
        <>
          {/* Section 1: Estimated Online Presence & Account Overview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="card-surface p-4 border-l-4 border-l-indigo-500">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
                <span>Total Accounts</span>
                <Users className="w-4 h-4 text-indigo-500" aria-hidden="true" />
              </div>
              <p className="text-2xl font-bold mt-2 text-[#0F172A] dark:text-[#FAFAFA]">
                {data.accountCounts.total}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
                <span>Student: {data.accountCounts.byRole.student}</span>
                <span>· Teacher: {data.accountCounts.byRole.teacher}</span>
                <span>· Admin: {data.accountCounts.byRole.admin}</span>
                <span>· HOD: {data.accountCounts.byRole.hod}</span>
                <span>· Parent: {data.accountCounts.byRole.parent}</span>
              </div>
            </div>

            <div className="card-surface p-4 border-l-4 border-l-emerald-500">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
                <span>Estimated Active Now (&le; 2m)</span>
                <Activity className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              </div>
              <div className="flex items-baseline gap-2 mt-2">
                <p className="text-2xl font-bold text-[#0F172A] dark:text-[#FAFAFA]">
                  {data.presenceCounts.activeNowEstimated}
                </p>
                <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  Estimated
                </span>
              </div>
              <p className="mt-2 text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
                Last 5m: <strong className="text-[#0F172A] dark:text-slate-200">{data.presenceCounts.onlineLast5mEstimated}</strong>
                {' · '}
                Last 30m: <strong className="text-[#0F172A] dark:text-slate-200">{data.presenceCounts.onlineLast30mEstimated}</strong>
              </p>
            </div>

            <div className="card-surface p-4 border-l-4 border-l-sky-500">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
                <span>Sign-Ins &amp; Sign-Outs (1h / 24h)</span>
                <LogIn className="w-4 h-4 text-sky-500" aria-hidden="true" />
              </div>
              <div className="mt-2 flex items-center gap-4">
                <div>
                  <p className="text-lg font-bold text-[#0F172A] dark:text-[#FAFAFA]">
                    {data.authMetrics.last1h.logins} <span className="text-xs font-normal text-[#64748B]">/ {data.authMetrics.last24h.logins}</span>
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">Logins</p>
                </div>
                <div className="h-8 w-px bg-[#E2E8F0] dark:bg-zinc-800" />
                <div>
                  <p className="text-lg font-bold text-[#0F172A] dark:text-[#FAFAFA] flex items-center gap-1">
                    <LogOut className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                    {data.authMetrics.last1h.logouts} <span className="text-xs font-normal text-[#64748B]">/ {data.authMetrics.last24h.logouts}</span>
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">Logouts</p>
                </div>
              </div>
            </div>

            <div className="card-surface p-4 border-l-4 border-l-rose-500">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
                <span>Failed Sign-Ins (1h / 24h)</span>
                <ShieldAlert className="w-4 h-4 text-rose-500" aria-hidden="true" />
              </div>
              <p className="text-2xl font-bold mt-2 text-[#0F172A] dark:text-[#FAFAFA]">
                {data.authMetrics.last1h.failedSignIns}{' '}
                <span className="text-sm font-normal text-[#64748B] dark:text-[#94A3B8]">
                  / {data.authMetrics.last24h.failedSignIns}
                </span>
              </p>
              <p className="mt-2 text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
                Includes bad passwords, unknown emails &amp; blocked statuses
              </p>
            </div>
          </div>

          {/* Account Status Breakdown (Separate Counts) + Estimation Notice */}
          <div className="card-surface p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#FAFAFA] mr-1">
                <UserCheck className="w-4 h-4 text-indigo-500" aria-hidden="true" />
                Account Statuses:
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">
                Active: {data.accountCounts.byStatus.active}
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700">
                Inactive: {data.accountCounts.byStatus.inactive}
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50">
                Suspended: {data.accountCounts.byStatus.suspended}
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700">
                Disabled: {data.accountCounts.byStatus.disabled}
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                Pending: {data.accountCounts.byStatus.pending}
              </span>
              {data.accountCounts.byStatus.rejected > 0 && (
                <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800/50">
                  Rejected: {data.accountCounts.byStatus.rejected}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              {data.onlinePresenceLabel}
            </p>
          </div>

          {/* Whole Monitoring Panels (Online Users + 24h Category Volume + Operational Vitals) */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* Active & Recently Online Users (Estimated, Read-Only) */}
            <div className="card-surface p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#FAFAFA] flex items-center gap-1.5">
                    <Radio className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                    Recently Online Users
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    Estimated from activity in last 30 min (read-only)
                  </p>
                </div>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {data.onlineUsers?.length ?? data.presenceCounts.onlineLast30mEstimated} active
                </span>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {!data.onlineUsers || data.onlineUsers.length === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] py-6 text-center">
                    No active sessions detected in the last 30 minutes.
                  </p>
                ) : (
                  data.onlineUsers.map((u) => (
                    <div
                      key={u.userId}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              u.window === 'now_2m'
                                ? 'bg-emerald-500 animate-pulse'
                                : u.window === 'recent_5m'
                                  ? 'bg-sky-500'
                                  : 'bg-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="font-semibold text-[#0F172A] dark:text-[#FAFAFA] truncate">
                            {u.name}
                          </span>
                          <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold uppercase bg-slate-200/70 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300 shrink-0">
                            {u.role}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] flex items-center gap-2 mt-0.5 truncate">
                          {u.emailMasked && <span>{u.emailMasked}</span>}
                          <span className="inline-flex items-center gap-1">
                            {u.channel === 'android_native' ? (
                              <Smartphone className="w-3 h-3 text-indigo-500" aria-hidden="true" />
                            ) : (
                              <Globe className="w-3 h-3 text-sky-500" aria-hidden="true" />
                            )}
                            {u.channel === 'android_native' ? 'Android' : 'Web'}
                          </span>
                          {u.aalLevel === 'aal2' && (
                            <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              MFA AAL2
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                        {formatDateTime(u.lastActivityAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 24h Event Category Volume (Clickable Filter Chips) */}
            <div className="card-surface p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#FAFAFA] flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-indigo-500" aria-hidden="true" />
                    24h Event Breakdown
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    Click any category to filter the live audit feed
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                  {data.systemSnapshot?.totalEvents24h ?? 0} total
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {EVENT_CATEGORY_OPTIONS.filter((opt) => opt.value !== 'all').map((opt) => {
                  const count = data.eventCategoryCounts24h?.[opt.value] ?? 0;
                  const active = eventCategory === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setEventCategory(active ? 'all' : opt.value);
                        setPage(1);
                      }}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs border transition-colors text-left ${
                        active
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-800 dark:bg-indigo-950/70 dark:border-indigo-700 dark:text-indigo-200 font-semibold'
                          : 'bg-slate-50/70 border-[#E2E8F0] text-[#475569] hover:bg-slate-100 dark:bg-zinc-900/50 dark:border-zinc-800 dark:text-[#CBD5E1] dark:hover:bg-zinc-800/70'
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      <span className="font-mono font-semibold text-[11px] shrink-0">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Institution Security & Queue Telemetry */}
            <div className="card-surface p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#FAFAFA] flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 text-sky-500" aria-hidden="true" />
                    Platform &amp; Queue Vitals
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    Live session, device, cache &amp; review queue counts
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    data.systemSnapshot?.redisConnected
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60'
                      : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60'
                  }`}
                >
                  Redis: {data.systemSnapshot?.redisConnected ? 'Connected' : 'Fallback'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800">
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Active Sessions (30m)</p>
                  <p className="text-base font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">
                    {data.presenceCounts.activeSessionRowsLast30m}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800">
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Trusted Student Devices</p>
                  <p className="text-base font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">
                    {data.systemSnapshot?.trustedDevicesActive ?? 0}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800">
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Push Notification Devices</p>
                  <p className="text-base font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">
                    {data.systemSnapshot?.pushDevicesActive ?? 0}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800">
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Pending Registrations</p>
                  <p className="text-base font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">
                    {data.systemSnapshot?.pendingRegistrations ?? 0}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800">
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Pending Corrections</p>
                  <p className="text-base font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">
                    {data.systemSnapshot?.pendingCorrections ?? 0}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50/90 dark:bg-zinc-900/60 border border-[#E2E8F0] dark:border-zinc-800">
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">Pending Leaves</p>
                  <p className="text-base font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">
                    {data.systemSnapshot?.pendingLeaves ?? 0}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Filter Toolbar */}
          <div className="card-surface p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="lg:col-span-2 relative">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search actor, masked email, event, summary..."
                  aria-label="Search live user activity"
                  className="input-field pl-9 w-full"
                />
              </div>

              <select
                value={role}
                onChange={(e) => {
                  setRole(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by role"
                className="input-field"
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={eventCategory}
                onChange={(e) => {
                  setEventCategory(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by event type"
                className="input-field"
              >
                {EVENT_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={outcome}
                onChange={(e) => {
                  setOutcome(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by outcome"
                className="input-field"
              >
                {OUTCOME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
                  <Filter className="w-3.5 h-3.5" aria-hidden="true" />
                  Window:
                </span>
                <select
                  value={range}
                  onChange={(e) => {
                    setRange(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by date range"
                  className="input-field py-1.5 text-xs"
                >
                  {RANGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {range === 'custom' && (
                  <>
                    <input
                      type="datetime-local"
                      value={fromDate}
                      onChange={(e) => {
                        setFromDate(e.target.value);
                        setPage(1);
                      }}
                      aria-label="Custom start date"
                      className="input-field py-1.5 text-xs"
                    />
                    <span className="text-xs text-[#64748B]">to</span>
                    <input
                      type="datetime-local"
                      value={toDate}
                      onChange={(e) => {
                        setToDate(e.target.value);
                        setPage(1);
                      }}
                      aria-label="Custom end date"
                      className="input-field py-1.5 text-xs"
                    />
                  </>
                )}

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="btn-ghost text-xs px-2.5 py-1.5 flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    Reset Filters
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <label htmlFor="live-activity-page-size">Rows:</label>
                <select
                  id="live-activity-page-size"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="input-field py-1 text-xs"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>
          </div>

          {/* Activity Feed */}
          {data.events.length === 0 ? (
            <EmptyState
              title="No Activity Events Match Your Filters"
              description="Try widening the date range or resetting the role, event category, or outcome filters."
              action={
                hasActiveFilters ? (
                  <button type="button" onClick={handleResetFilters} className="btn-secondary text-xs px-4 py-2">
                    Clear All Filters
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="card-surface overflow-hidden">
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] dark:border-[#27272A] bg-slate-50/80 dark:bg-zinc-900/60 text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Actor</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Event</th>
                      <th className="py-3 px-4">Outcome</th>
                      <th className="py-3 px-4">Safe Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#27272A] text-sm">
                    {data.events.map((item) => (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/40 transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-[#64748B] dark:text-[#A1A1AA]">
                          {formatDateTime(item.timestamp)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-[#0F172A] dark:text-[#FAFAFA] text-xs">
                            {item.actorName}
                          </div>
                          {(item.actorEmailMasked || item.networkTag) && (
                            <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] flex items-center gap-2">
                              {item.actorEmailMasked && <span>{item.actorEmailMasked}</span>}
                              {item.networkTag && (
                                <span className="font-mono text-[10px] px-1 py-0.2 bg-slate-100 dark:bg-zinc-800 rounded">
                                  {item.networkTag}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                            {item.role}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-xs font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                            {item.eventLabel}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] font-mono">
                            {item.eventType}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <StatusBadge
                            status={mapOutcomeBadgeStatus(item.outcome)}
                            label={item.outcome}
                          />
                        </td>
                        <td className="py-3 px-4 text-xs text-[#475569] dark:text-[#CBD5E1] max-w-md break-words">
                          {item.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#27272A]">
                {data.events.map((item) => (
                  <div key={item.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                          {item.eventLabel}
                        </p>
                        <p className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                          {formatDateTime(item.timestamp)}
                        </p>
                      </div>
                      <StatusBadge
                        status={mapOutcomeBadgeStatus(item.outcome)}
                        label={item.outcome}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-[#0F172A] dark:text-slate-200">
                        {item.actorName}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                        {item.role}
                      </span>
                      {item.networkTag && (
                        <span className="font-mono text-[10px] text-[#64748B]">{item.networkTag}</span>
                      )}
                    </div>
                    <p className="text-xs text-[#475569] dark:text-[#CBD5E1]">{item.summary}</p>
                  </div>
                ))}
              </div>

              {/* Pagination Footer */}
              <div className="px-4 py-3 border-t border-[#E2E8F0] dark:border-[#27272A] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span>
                  Showing page <strong className="text-[#0F172A] dark:text-[#FAFAFA]">{data.pagination.page}</strong> of{' '}
                  <strong className="text-[#0F172A] dark:text-[#FAFAFA]">{data.pagination.totalPages}</strong> (
                  {data.pagination.totalItems} matching event{data.pagination.totalItems === 1 ? '' : 's'}
                  {data.pagination.truncatedWindow ? ', capped to latest 500 per log source' : ''})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={data.pagination.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={data.pagination.page >= data.pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(data.pagination.totalPages, p + 1))}
                    className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
