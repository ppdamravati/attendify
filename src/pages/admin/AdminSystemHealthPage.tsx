import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Database,
  Gauge,
  Mail,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useToast } from '../../contexts/ToastContext';
import { TableSkeleton } from '../../components/ui/Skeleton';

interface SystemHealthResponse {
  ok: boolean;
  checkedAt: string;
  configStatus?: {
    qstashConfigured?: boolean;
    fcmConfigured?: boolean;
    sentryConfigured?: boolean;
    betterstackConfigured?: boolean;
    turnstileConfigured?: boolean;
  };
  redis: {
    configured: boolean;
    connected: boolean;
    pingMs: number | null;
    dbSize: number | null;
    circuitOpen: boolean;
    dailyReferenceLimit: number;
    usagePct: number;
    telemetry: {
      hits: number;
      misses: number;
      hitRatePct: number;
      sets: number;
      invalidations: number;
      rateLimitOps: number;
      errors: number;
      bypassedByCircuit: number;
      commandsEstimated: number;
      lastLatencyMs: number | null;
    };
  };
  database: {
    connected: boolean;
    latencyMs: number;
    error: string | null;
  };
  sessions: {
    activeCount: number;
  };
  brevo: {
    sentToday: number;
    dailyBudget: number;
    usagePct: number;
  };
  jobs?: {
    pendingOutbox: number;
    failedOutbox: number;
    sentOutbox: number;
    completedExecutions: number;
    failedExecutions: number;
    activePushDevices: number;
    qstashDailyFreeLimit: number;
    lastMaintenance: {
      status: string;
      heartbeat_sent: boolean;
      heartbeat_status: number | null;
      cleaned_sessions: number;
      retried_jobs: number;
      removed_push_tokens: number;
      low_attendance_alerts: number;
      duration_ms: number | null;
      completed_at: string | null;
      started_at: string;
    } | null;
    recentJobErrors: Array<{
      id: string;
      job_type: string;
      status: string;
      error_message: string | null;
      created_at: string;
    }>;
    recentSecurityAlerts: Array<{
      id: string;
      event_type: string;
      severity: string;
      created_at: string;
    }>;
  };
  api: {
    sampleCount: number;
    totalRequests: number;
    failedRequests: number;
    failureRatePct: number;
    routes: Array<{
      route: string;
      count: number;
      avgMs: number;
      p50Ms: number;
      p95Ms: number;
      maxMs: number;
      errorCount: number;
    }>;
  };
  warnings: Array<{
    level: 'warning' | 'critical';
    source: string;
    message: string;
  }>;
}

export function AdminSystemHealthPage() {
  const { showToast } = useToast();
  const [runningMaint, setRunningMaint] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useQuery<SystemHealthResponse>({
    queryKey: ['admin', 'system-health'],
    staleTime: 15_000,
    queryFn: async () => {
      const res = await apiRequest<SystemHealthResponse>('/api/dashboard/system-health', { method: 'GET' });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to fetch infrastructure telemetry.');
      }
      return res.data;
    },
  });

  const handleRunMaintenance = async () => {
    setRunningMaint(true);
    const res = await apiRequest<{
      ok: boolean;
      retriedJobs?: number;
      cleanedSessions?: number;
      heartbeatSent?: boolean;
    }>('/api/admin/jobs/maintenance', { method: 'POST', body: {} });
    setRunningMaint(false);
    if (!res.ok) {
      showToast('Maintenance run failed', { message: res.error ?? 'Check administrator MFA & server logs.', variant: 'error' });
      return;
    }
    showToast('Maintenance & outbox recovery completed', {
      message: `Retried ${res.data?.retriedJobs ?? 0} outbox job(s), cleaned ${res.data?.cleanedSessions ?? 0} expired session(s)${res.data?.heartbeatSent ? ', Better Stack heartbeat confirmed' : ''}.`,
      variant: 'success',
    });
    void refetch();
  };

  const hits = data?.redis.telemetry.hits ?? 0;
  const misses = data?.redis.telemetry.misses ?? 0;
  const hitRatePct = data?.redis.telemetry.hitRatePct ?? 0;
  const missRatePct = hits + misses > 0 ? Number((100 - hitRatePct).toFixed(1)) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold flex items-center gap-2.5">
            <Server className="w-6 h-6 text-[#4F46E5]" />
            Infrastructure &amp; System Health
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Real-time Upstash Redis telemetry, Supabase PostgreSQL latency, Brevo quota, and API percentiles.
            {data?.checkedAt ? ` Last sampled ${new Date(data.checkedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleRunMaintenance()}
            disabled={runningMaint}
            className="btn-primary text-xs px-4 py-2 min-h-[40px]"
          >
            <Play className="w-4 h-4" />
            {runningMaint ? 'Running Sweep…' : 'Run Maintenance & Heartbeat'}
          </button>
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="btn-secondary text-xs px-4 py-2 min-h-[40px]"
          >
            <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? 'Refreshing…' : 'Refresh Diagnostics'}
          </button>
        </div>
      </div>

      {error && (
        <div className="card-surface p-4 border-l-4 border-l-[#DC2626] text-xs text-[#DC2626]">
          {error instanceof Error ? error.message : 'Unable to reach diagnostics endpoint.'}
        </div>
      )}

      {/* Threshold Warnings (70%, 85%, 95% + Outage Alerts) */}
      {data && data.warnings.length > 0 && (
        <div className="space-y-2.5">
          {data.warnings.map((w, idx) => (
            <div
              key={`${w.source}-${idx}`}
              className={`card-surface p-4 border-l-4 flex items-start gap-3 ${
                w.level === 'critical' ? 'border-l-[#DC2626]' : 'border-l-[#D97706]'
              }`}
            >
              <AlertTriangle
                className={`w-5 h-5 shrink-0 mt-0.5 ${w.level === 'critical' ? 'text-[#DC2626]' : 'text-[#D97706]'}`}
              />
              <div>
                <p className="text-sm font-semibold">{w.source}</p>
                <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">{w.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Primary Service Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-metrics">
        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Upstash Redis</span>
            {data?.redis.connected ? (
              <CheckCircle2 className="w-4 h-4 text-[#059669]" />
            ) : (
              <XCircle className="w-4 h-4 text-[#DC2626]" />
            )}
          </div>
          <p className={`text-xl font-bold ${data?.redis.connected ? 'text-[#059669]' : 'text-[#DC2626]'}`}>
            {isLoading && !data ? 'Checking…' : data?.redis.connected ? 'Connected' : data?.redis.circuitOpen ? 'Circuit Open' : 'Offline'}
          </p>
          <p className="text-xs text-[#64748B]">
            PING: <strong>{data?.redis.pingMs !== null && data?.redis.pingMs !== undefined ? `${data.redis.pingMs} ms` : '--'}</strong> &middot; Keys:{' '}
            <strong>{data?.redis.dbSize ?? '--'}</strong>
          </p>
        </div>

        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Cache Hit / Miss</span>
            <Gauge className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="text-xl font-bold text-[#4F46E5] dark:text-[#818CF8]">
            {isLoading && !data ? '--' : `${hitRatePct}% / ${missRatePct}%`}
          </p>
          <p className="text-xs text-[#64748B]">
            Hits: <strong>{hits}</strong> &middot; Misses: <strong>{misses}</strong> &middot; Invalidations: <strong>{data?.redis.telemetry.invalidations ?? 0}</strong>
          </p>
        </div>

        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>PostgreSQL DB</span>
            <Database className={`w-4 h-4 ${data?.database.connected ? 'text-[#059669]' : 'text-[#DC2626]'}`} />
          </div>
          <p className={`text-xl font-bold ${data?.database.connected ? 'text-[#059669]' : 'text-[#DC2626]'}`}>
            {isLoading && !data ? 'Checking…' : data?.database.connected ? `${data.database.latencyMs} ms` : 'Unreachable'}
          </p>
          <p className="text-xs text-[#64748B]">
            Active Sessions: <strong>{data?.sessions.activeCount ?? 0}</strong>
          </p>
        </div>

        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Brevo Daily Quota</span>
            <Mail className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="text-xl font-bold">
            {isLoading && !data ? '--' : `${data?.brevo.sentToday ?? 0} / ${data?.brevo.dailyBudget ?? 300}`}
          </p>
          <p className="text-xs text-[#64748B]">
            Usage: <strong>{data?.brevo.usagePct ?? 0}%</strong> (Alerts at 70 / 85 / 95%)
          </p>
        </div>
      </div>

      {/* Command Budget & Error Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 tabular-metrics">
        <div className="card-surface p-5 space-y-1">
          <p className="text-xs font-semibold uppercase text-[#64748B] flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-[#4F46E5]" /> Runtime Redis Commands
          </p>
          <p className="text-2xl font-bold">{data?.redis.telemetry.commandsEstimated ?? 0}</p>
          <p className="text-xs text-[#64748B]">
            {data?.redis.usagePct ?? 0}% of {data?.redis.dailyReferenceLimit.toLocaleString() ?? '16,666'} daily ref · RateLimit ops:{' '}
            {data?.redis.telemetry.rateLimitOps ?? 0}
          </p>
        </div>

        <div className="card-surface p-5 space-y-1">
          <p className="text-xs font-semibold uppercase text-[#64748B] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#059669]" /> API Traffic &amp; Errors
          </p>
          <p className="text-2xl font-bold">
            {data?.api.totalRequests ?? 0} <span className="text-sm font-normal text-[#64748B]">({data?.api.failedRequests ?? 0} 5xx)</span>
          </p>
          <p className="text-xs text-[#64748B]">
            Error rate: <strong>{data?.api.failureRatePct ?? 0}%</strong> &middot; Redis errors: <strong>{data?.redis.telemetry.errors ?? 0}</strong>
          </p>
        </div>

        <div className="card-surface p-5 space-y-1">
          <p className="text-xs font-semibold uppercase text-[#64748B] flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#4F46E5]" /> Fallback Protection
          </p>
          <p className="text-2xl font-bold">{data?.redis.telemetry.bypassedByCircuit ?? 0}</p>
          <p className="text-xs text-[#64748B]">
            Requests routed safely to PostgreSQL during Redis timeouts or circuit backoff.
          </p>
        </div>
      </div>

      {/* Background Jobs, Push Devices & Daily Maintenance Telemetry */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-metrics">
        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>QStash Outbox Queue</span>
            <Activity className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="text-xl font-bold">
            {data?.jobs?.pendingOutbox ?? 0} pending{' '}
            <span className="text-xs font-normal text-[#64748B]">/ {data?.jobs?.failedOutbox ?? 0} failed</span>
          </p>
          <p className="text-xs text-[#64748B]">
            Sent: <strong>{data?.jobs?.sentOutbox ?? 0}</strong> &middot; Completed jobs: <strong>{data?.jobs?.completedExecutions ?? 0}</strong>
          </p>
        </div>

        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>FCM Push Devices</span>
            <Bell className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="text-xl font-bold">{data?.jobs?.activePushDevices ?? 0}</p>
          <p className="text-xs text-[#64748B]">
            FCM Server: <strong>{data?.configStatus?.fcmConfigured ? 'Ready' : 'Pending'}</strong> &middot; QStash Cap:{' '}
            <strong>{data?.jobs?.qstashDailyFreeLimit ?? 500}/d</strong>
          </p>
        </div>

        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Daily Maintenance</span>
            <Clock className="w-4 h-4 text-[#059669]" />
          </div>
          <p className={`text-xl font-bold ${data?.jobs?.lastMaintenance?.status === 'completed' ? 'text-[#059669]' : 'text-[#64748B]'}`}>
            {data?.jobs?.lastMaintenance?.status ?? 'Not Run Yet'}
          </p>
          <p className="text-xs text-[#64748B]">
            {data?.jobs?.lastMaintenance?.completed_at
              ? `Ran ${new Date(data.jobs.lastMaintenance.completed_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`
              : 'Schedule via Upstash QStash (24h cron)'}
          </p>
        </div>

        <div className="card-surface p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Monitoring &amp; Turnstile</span>
            <ShieldCheck className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="text-sm font-semibold pt-1">
            Heartbeat:{' '}
            <span className={data?.jobs?.lastMaintenance?.heartbeat_sent ? 'text-[#059669]' : 'text-[#D97706]'}>
              {data?.jobs?.lastMaintenance?.heartbeat_sent ? 'Confirmed' : data?.configStatus?.betterstackConfigured ? 'Configured' : 'Off'}
            </span>
          </p>
          <p className="text-xs text-[#64748B]">
            Sentry: <strong>{data?.configStatus?.sentryConfigured ? 'Active (5%)' : 'Off'}</strong> &middot; Turnstile:{' '}
            <strong>{data?.configStatus?.turnstileConfigured ? 'Active' : 'Off'}</strong>
          </p>
        </div>
      </div>

      {/* Recent System & Background Job Errors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card-surface p-5 space-y-3">
          <h2 className="text-sm font-semibold">Recent Background Job Errors</h2>
          {!data?.jobs?.recentJobErrors || data.jobs.recentJobErrors.length === 0 ? (
            <p className="text-xs text-[#64748B]">No recent QStash / outbox failures recorded.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {data.jobs.recentJobErrors.map((je) => (
                <li key={je.id} className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900">
                  <div className="flex justify-between font-medium text-[#DC2626]">
                    <span>{je.job_type} ({je.status})</span>
                    <span>{new Date(je.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
                  </div>
                  <p className="text-[#64748B] dark:text-[#A1A1AA] mt-0.5">{je.error_message || 'Execution failed'}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card-surface p-5 space-y-3">
          <h2 className="text-sm font-semibold">Recent High-Severity Security Events</h2>
          {!data?.jobs?.recentSecurityAlerts || data.jobs.recentSecurityAlerts.length === 0 ? (
            <p className="text-xs text-[#64748B]">No high or critical security alerts recorded.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {data.jobs.recentSecurityAlerts.map((se) => (
                <li key={se.id} className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex justify-between">
                  <span className="font-medium">{se.event_type}</span>
                  <span className="text-[#64748B]">{new Date(se.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Endpoint Percentile Table */}
      <div className="card-surface overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="text-base font-semibold">Live Endpoint Response Latency (ms)</h2>
          <span className="text-xs text-[#64748B]">Rolling server sample window ({data?.api.sampleCount ?? 0} reqs)</span>
        </div>
        {isLoading && !data ? (
          <div className="p-4">
            <TableSkeleton rows={5} />
          </div>
        ) : !data || data.api.routes.length === 0 ? (
          <div className="p-6 text-sm text-[#64748B]">No API route timings recorded yet in this server instance.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-metrics">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Endpoint</th>
                  <th className="px-5 py-3">Calls</th>
                  <th className="px-5 py-3">Avg (ms)</th>
                  <th className="px-5 py-3">p50 (ms)</th>
                  <th className="px-5 py-3">p95 (ms)</th>
                  <th className="px-5 py-3">Max (ms)</th>
                  <th className="px-5 py-3">5xx Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {data.api.routes.map((r) => (
                  <tr key={r.route}>
                    <td className="px-5 py-3 font-mono text-xs font-medium">{r.route}</td>
                    <td className="px-5 py-3">{r.count}</td>
                    <td className="px-5 py-3">{r.avgMs}</td>
                    <td className="px-5 py-3 text-[#059669] font-semibold">{r.p50Ms}</td>
                    <td className="px-5 py-3">{r.p95Ms}</td>
                    <td className="px-5 py-3 text-[#64748B]">{r.maxMs}</td>
                    <td className="px-5 py-3">{r.errorCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
