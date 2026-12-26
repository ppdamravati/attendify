import { Suspense, lazy } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarClock,
  ClipboardCheck,
  FileCheck2,
  GitPullRequest,
  GraduationCap,
  IndianRupee,
  Layers,
  MapPin,
  Radio,
  Settings,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { ActivityLog } from '../../types/database';

const AdminTrendBarChart = lazy(() =>
  import('../../components/charts/OverviewCharts').then((m) => ({ default: m.AdminTrendBarChart }))
);

interface AdminStats {
  totalStudents: number;
  pendingStudents: number;
  totalTeachers: number;
  pendingTeachersAndInvites: number;
  activeDepartments: number;
  activeCourses: number;
  activeClasses: number;
  totalSubjects: number;
  todaySessions: number;
  pendingTodaySubmissions: number;
  todayAttendancePct: number;
  pendingCorrections: number;
  pendingLeaves: number;
  totalAssessedFines: number;
  activeLiveSessionsCount?: number;
  liveCheckinsTodayCount?: number;
  liveExceptionsCount?: number;
  shortageStudentsCount?: number;
  campusGeofenceStatus?: {
    enabled: boolean;
    campusName: string;
    radiusMeters: number;
  } | null;
}

interface AdminOverviewResponse {
  stats: AdminStats;
  trendData: Array<{ day: string; rate: number }>;
  logs: ActivityLog[];
}

export function AdminOverviewPage() {
  const { user } = useAuth();

  const { data, isLoading, isFetching, error, refetch } = useQuery<AdminOverviewResponse>({
    queryKey: ['dashboard', 'admin', 'overview', user?.id ?? 'anon'],
    enabled: Boolean(user?.id),
    staleTime: 25_000,
    queryFn: async () => {
      const res = await apiRequest<AdminOverviewResponse>('/api/dashboard/admin/overview', { method: 'GET' });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to load institutional dashboard.');
      }
      return res.data;
    },
  });

  const stats = data?.stats ?? null;
  const trendData = data?.trendData ?? [];
  const logs = data?.logs ?? [];
  const val = (v: string | number | undefined) =>
    isLoading && !stats ? <span className="inline-block h-7 w-12 rounded bg-slate-200 dark:bg-zinc-800 animate-pulse align-middle" /> : (v ?? 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">Institution Control Center</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Governance, faculty invitations, enrollment verification, and compliance telemetry.
            {isFetching && stats ? ' · Syncing…' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link to="/admin/reports" className="btn-secondary">Reports</Link>
          <Link to="/admin/settings" className="btn-primary">
            <Settings className="w-4 h-4" /> Institution Settings
          </Link>
        </div>
      </div>

      {error && !stats && (
        <div className="card-surface p-4 border-l-4 border-l-[#DC2626] flex items-center justify-between gap-3">
          <p className="text-xs text-[#DC2626]">{error instanceof Error ? error.message : 'Unable to load dashboard summary.'}</p>
          <button type="button" onClick={() => void refetch()} className="btn-secondary text-xs px-3 py-1.5">
            Retry
          </button>
        </div>
      )}

      {/* Campus Mission Control Live Telemetry Strip */}
      <div className="hero-card-surface p-5 border-l-4 border-l-[#4F46E5] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] animate-pulse" />
            <Radio className="w-4 h-4 text-[#4F46E5]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
              Campus Mission Control &middot; Live PresenceGuard
            </span>
          </div>
          <Link
            to="/admin/settings"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0] dark:border-[#3F3F46] hover:border-[#4F46E5] transition-colors"
          >
            <MapPin className="w-3.5 h-3.5 text-[#4F46E5]" />
            {stats?.campusGeofenceStatus?.enabled
              ? `Geofence Active: ${stats.campusGeofenceStatus.campusName} (${stats.campusGeofenceStatus.radiusMeters}m)`
              : 'Geofence Policy: Configure'}
          </Link>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-metrics text-xs">
          <div className="p-3.5 rounded-xl bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0]/80 dark:border-[#3F3F46]/80">
            <p className="text-[#64748B] font-semibold">Live QR Sessions</p>
            <p className="mt-1 text-xl font-bold text-[#4F46E5]">{val(stats?.activeLiveSessionsCount ?? 0)}</p>
          </div>
          <div className="p-3.5 rounded-xl bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0]/80 dark:border-[#3F3F46]/80">
            <p className="text-[#64748B] font-semibold">Verified Check-Ins Today</p>
            <p className="mt-1 text-xl font-bold text-[#059669]">{val(stats?.liveCheckinsTodayCount ?? 0)}</p>
          </div>
          <div className="p-3 rounded-lg elevated-surface">
            <p className="text-[#64748B] font-semibold flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" /> Presence Exceptions
            </p>
            <p className="mt-1 text-xl font-bold text-[#D97706]">{val(stats?.liveExceptionsCount ?? 0)}</p>
          </div>
          <div className="p-3 rounded-lg elevated-surface">
            <p className="text-[#64748B] font-semibold">Shortage Watch Alerts</p>
            <p className="mt-1 text-xl font-bold text-[#DC2626]">{val(stats?.shortageStudentsCount ?? 0)}</p>
          </div>
        </div>
      </div>

      {/* Action Alerts */}
      {stats && (stats.pendingTeachersAndInvites > 0 || stats.pendingStudents > 0 || stats.pendingCorrections > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {stats.pendingTeachersAndInvites > 0 && (
            <Link to="/admin/teachers" className="card-surface p-4 border-l-4 border-l-[#D97706] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-[#D97706]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingTeachersAndInvites} Teacher Approval/Invite(s)</p>
                  <p className="text-xs text-[#64748B]">Review pending faculty onboarding</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
          {stats.pendingStudents > 0 && (
            <Link to="/admin/students" className="card-surface p-4 border-l-4 border-l-[#4F46E5] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <GraduationCap className="w-5 h-5 text-[#4F46E5]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingStudents} Unverified Student(s)</p>
                  <p className="text-xs text-[#64748B]">Verify enrollment records</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
          {stats.pendingCorrections > 0 && (
            <Link to="/admin/corrections" className="card-surface p-4 border-l-4 border-l-[#DC2626] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <GitPullRequest className="w-5 h-5 text-[#DC2626]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingCorrections} Correction Request(s)</p>
                  <p className="text-xs text-[#64748B]">Review audited attendance requests</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
        </div>
      )}

      {/* 12 Institutional KPI Cards (Rendered Immediately) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-metrics">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Total Students</span>
            <GraduationCap className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.totalStudents)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Total Teachers</span>
            <UserCheck className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.totalTeachers)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Active Courses</span>
            <Layers className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.activeCourses)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Total Subjects</span>
            <BookOpen className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.totalSubjects)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Conducted Today</span>
            <ClipboardCheck className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.todaySessions)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Today&apos;s Attendance</span>
            <Activity className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#059669]">
            {isLoading && !stats ? val(undefined) : stats && stats.todaySessions > 0 ? `${stats.todayAttendancePct}%` : '--'}
          </p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Invites/Approvals</span>
            <AlertTriangle className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#D97706]">{val(stats?.pendingTeachersAndInvites)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Corrections</span>
            <GitPullRequest className="w-4 h-4 text-[#DC2626]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#DC2626]">{val(stats?.pendingCorrections)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Active Departments</span>
            <Building2 className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.activeDepartments)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Active Classes</span>
            <Layers className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{val(stats?.activeClasses)}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Submissions</span>
            <CalendarClock className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#D97706]">{val(stats?.pendingTodaySubmissions)}</p>
        </div>

        <Link to="/admin/leaves" className="card-surface p-5 hover:border-[#4F46E5] transition-colors">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Leaves</span>
            <FileCheck2 className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#D97706]">{val(stats?.pendingLeaves)}</p>
        </Link>

        <Link to="/admin/fines" className="card-surface p-5 hover:border-[#4F46E5] transition-colors sm:col-span-2 lg:col-span-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Officially Assessed Net Fines</span>
            <IndianRupee className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-1 text-2xl font-bold">
            {isLoading && !stats ? val(undefined) : <>&#8377;{(stats?.totalAssessedFines ?? 0).toFixed(0)}</>}
          </p>
        </Link>
      </div>

      {trendData.length > 0 && (
        <div className="card-surface p-5">
          <h2 className="font-semibold text-sm mb-3">Institutional Attendance Performance Trend (%)</h2>
          <div className="h-56">
            <Suspense fallback={<div className="h-56 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />}>
              <AdminTrendBarChart data={trendData} />
            </Suspense>
          </div>
        </div>
      )}

      {/* Recent Activity */}
      <div className="card-surface overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent Institutional Activity</h2>
          <Link to="/admin/logs" className="text-xs font-semibold text-[#4F46E5] hover:underline">View All Logs</Link>
        </div>
        {isLoading && logs.length === 0 ? (
          <div className="p-4"><TableSkeleton rows={4} /></div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#64748B]">No activity logs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-6 py-3">Action</th>
                  <th className="px-6 py-3">Actor</th>
                  <th className="px-6 py-3">Role</th>
                  <th className="px-6 py-3">Entity</th>
                  <th className="px-6 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-6 py-3 font-medium font-mono text-xs">{log.action}</td>
                    <td className="px-6 py-3 text-[#64748B]">{log.actor?.full_name ?? 'System'}</td>
                    <td className="px-6 py-3"><StatusBadge status={log.actor_role} /></td>
                    <td className="px-6 py-3 text-[#64748B]">{log.entity_type}</td>
                    <td className="px-6 py-3 text-xs text-[#64748B]">
                      {new Date(log.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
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
