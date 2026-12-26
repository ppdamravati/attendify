import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  Bell,
  BookOpen,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Flame,
  Megaphone,
  QrCode,
  ShieldCheck,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { PresenceGuardLiveCard } from '../../components/student/PresenceGuardLiveCard';
import { assessAttendanceRisk } from '../../utils/intelligence';
import {
  calculateAttendancePercentage,
  calculateSmartRecovery,
  computeAttendanceStreaks,
  formatDateDisplay,
  formatTime12h,
  getAttendanceHealth,
  getCurrentTimeHHMMInKolkata,
  getGreetingInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import type {
  AcademicCalendarEvent,
  Announcement,
  AttendanceRecord,
  StudentSubjectStat,
  TimetableEntry,
} from '../../types/database';

const StudentWeeklyAreaChart = lazy(() =>
  import('../../components/charts/OverviewCharts').then((m) => ({ default: m.StudentWeeklyAreaChart }))
);

interface StudentOverviewResponse {
  subjectStats: StudentSubjectStat[];
  typeBreakdown: {
    theoryTotal: number;
    theoryAttended: number;
    practicalTotal: number;
    practicalAttended: number;
  };
  todayLectures: TimetableEntry[];
  calendarEvents: AcademicCalendarEvent[];
  announcements: Announcement[];
  recentRecords: AttendanceRecord[];
  compactRecords: AttendanceRecord[];
  recentNotifications?: Array<{ id: string; title: string; message?: string | null; created_at: string; is_read?: boolean }>;
  deviceSecuritySummary?: { trustedDevicesCount: number; approvedAttendanceDevicesCount: number } | null;
}

export function StudentOverviewPage() {
  const { student, settings } = useAuth();
  const queryClient = useQueryClient();
  const [showStreaks, setShowStreaks] = useState(true);

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const warningThreshold = settings?.warning_threshold_percentage ?? 80;
  const studentId = student?.id ?? null;

  const { data, isLoading, isFetching, dataUpdatedAt, error, refetch } = useQuery<StudentOverviewResponse>({
    queryKey: ['dashboard', 'student', 'overview', studentId ?? 'anon'],
    enabled: Boolean(studentId),
    staleTime: 25_000,
    queryFn: async () => {
      const res = await apiRequest<StudentOverviewResponse>('/api/dashboard/student/overview', { method: 'GET' });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to load student overview.');
      }
      return res.data;
    },
  });

  useEffect(() => {
    if (!studentId) return;
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void queryClient.invalidateQueries({ queryKey: ['dashboard', 'student', 'overview', studentId] });
    }, 45_000);
    return () => {
      window.clearInterval(pollTimer);
    };
  }, [studentId, queryClient]);

  const subjectStats = useMemo(() => data?.subjectStats ?? [], [data?.subjectStats]);
  const records = useMemo(() => data?.recentRecords ?? [], [data?.recentRecords]);
  const compactRecords = useMemo(() => data?.compactRecords ?? data?.recentRecords ?? [], [data?.compactRecords, data?.recentRecords]);
  const todayLectures = useMemo(
    () =>
      [...(data?.todayLectures ?? [])].sort(
        (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
      ),
    [data?.todayLectures]
  );
  const calendarEvents = data?.calendarEvents ?? [];
  const announcements = data?.announcements ?? [];
  const recentNotifications = data?.recentNotifications ?? [];
  const deviceSecuritySummary = data?.deviceSecuritySummary ?? null;
  const lastUpdated = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })
    : '';

  const totals = useMemo(() => {
    const conducted = subjectStats.reduce((sum, s) => sum + Number(s.total_conducted), 0);
    const effective = subjectStats.reduce((sum, s) => sum + Number(s.effective_attended), 0);
    const absent = subjectStats.reduce((sum, s) => sum + Number(s.absent_count), 0);
    const pct = calculateAttendancePercentage(effective, conducted);
    const belowMin = subjectStats.filter((s) => Number(s.total_conducted) > 0 && Number(s.percentage) < minThreshold);
    const health = getAttendanceHealth(pct, minThreshold, warningThreshold, conducted);

    const plannedKnown = subjectStats.length > 0 && subjectStats.every((s) => s.total_planned_lectures !== null);
    const remainingScheduled = plannedKnown
      ? Math.max(0, subjectStats.reduce((sum, s) => sum + (s.total_planned_lectures ?? 0), 0) - conducted)
      : null;

    const risk = assessAttendanceRisk(pct, minThreshold, conducted, remainingScheduled, effective);

    const tb = data?.typeBreakdown;
    const theoryPct = tb && tb.theoryTotal > 0 ? calculateAttendancePercentage(tb.theoryAttended, tb.theoryTotal) : null;
    const practicalPct = tb && tb.practicalTotal > 0 ? calculateAttendancePercentage(tb.practicalAttended, tb.practicalTotal) : null;

    const todayStr = getTodayInKolkata();
    const todayMarks = compactRecords.filter((r) => r.session?.session_date === todayStr);

    const calc = calculateSmartRecovery({
      attended: effective,
      totalConducted: conducted,
      targetPercentage: minThreshold,
      remainingLectures: remainingScheduled,
      latePolicy: 'count_as_present',
    });
    return {
      conducted,
      effective,
      absent,
      pct,
      belowMin,
      health,
      risk,
      remainingScheduled,
      theoryPct,
      practicalPct,
      todayMarks,
      calc,
    };
  }, [subjectStats, compactRecords, data?.typeBreakdown, minThreshold, warningThreshold]);

  const nextLecture = useMemo(() => {
    const nowHHMM = getCurrentTimeHHMMInKolkata();
    const upcoming = todayLectures.find((l) => (l.time_slot?.end_time ?? '').slice(0, 5) >= nowHHMM);
    if (!upcoming || !upcoming.time_slot) return null;
    const startHHMM = upcoming.time_slot.start_time.slice(0, 5);
    const [nh, nm] = nowHHMM.split(':').map(Number);
    const [sh, sm] = startHHMM.split(':').map(Number);
    const diffMins = sh * 60 + sm - (nh * 60 + nm);
    return {
      entry: upcoming,
      statusText: diffMins <= 0 ? 'In progress now' : diffMins < 60 ? `Starts in ${diffMins} min` : `Starts at ${formatTime12h(upcoming.time_slot.start_time)}`,
    };
  }, [todayLectures]);

  const weeklyTrend = useMemo(() => {
    const buckets = new Map<string, { week: string; attended: number; total: number }>();
    compactRecords.forEach((rec) => {
      const dateStr = rec.session?.session_date;
      if (!dateStr) return;
      const d = new Date(`${dateStr}T00:00:00`);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(d.setDate(diff));
      const key = monday.toISOString().slice(0, 10);
      const label = monday.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      const entry = buckets.get(key) ?? { week: label, attended: 0, total: 0 };
      entry.total += 1;
      if (rec.status === 'present' || rec.status === 'approved_leave' || rec.status === 'late') {
        entry.attended += 1;
      }
      buckets.set(key, entry);
    });
    return [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([, v]) => ({ week: v.week, percentage: calculateAttendancePercentage(v.attended, v.total) }));
  }, [compactRecords]);

  const streaks = useMemo(
    () => computeAttendanceStreaks(compactRecords, totals.conducted > 0 && totals.pct >= minThreshold),
    [compactRecords, totals.conducted, totals.pct, minThreshold]
  );

  const ringRadius = 54;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - Math.min(100, totals.pct) / 100);
  const ringStroke =
    totals.health.tier === 'shortage'
      ? '#DC2626'
      : totals.health.tier === 'at_risk'
      ? '#D97706'
      : '#059669';

  return (
    <div className="space-y-6">
      {/* Personalized Greeting Header Renders Immediately */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
            {formatDateDisplay(getTodayInKolkata())} &middot; {student?.semester?.name} &middot; {student?.division?.name}
            {isFetching && data ? ' · Syncing…' : ''}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold mt-0.5">
            {getGreetingInKolkata()}, {student?.full_name.split(' ')[0]}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] mt-0.5">
            Roll: <span className="font-mono font-semibold">{student?.roll_number}</span> &middot; PRN:{' '}
            <span className="font-mono font-semibold">{student?.prn_number}</span> &middot; {student?.course?.code}
            {lastUpdated && ` • Updated ${lastUpdated} IST`}
          </p>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap w-full sm:w-auto">
          <Link to="/student/qr-checkin" className="btn-secondary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm">
            <QrCode className="w-3.5 h-3.5 text-[#4F46E5] dark:text-[#818CF8]" /> QR Check-In
          </Link>
          <Link to="/student/eligibility" className="btn-secondary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm">
            <Award className="w-3.5 h-3.5 text-[#059669]" /> Eligibility
          </Link>
          <Link to="/student/fines" className="btn-secondary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm">
            <CreditCard className="w-3.5 h-3.5 text-[#D97706]" /> Fines
          </Link>
          <Link to="/student/calculator" className="btn-secondary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm">
            <Calculator className="w-3.5 h-3.5 text-[#4F46E5] dark:text-[#818CF8]" /> Predictor
          </Link>
          <Link to="/student/recovery" className="btn-primary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm shadow-sm shadow-indigo-500/20">
            <TrendingUp className="w-4 h-4" /> Recovery Plan
          </Link>
        </div>
      </div>

      {error && !data && (
        <div className="card-surface p-4 border-l-4 border-l-[#DC2626] flex items-center justify-between gap-3">
          <p className="text-xs text-[#DC2626]">{error instanceof Error ? error.message : 'Unable to load dashboard summary.'}</p>
          <button type="button" onClick={() => void refetch()} className="btn-secondary text-xs px-3 py-1.5">Retry</button>
        </div>
      )}

      {/* Attendify PresenceGuard Live Attendance Card (auto-renders when lecture opens) */}
      <PresenceGuardLiveCard />

      {/* Compact Device Security + Recent Notifications Row */}
      {(deviceSecuritySummary || recentNotifications.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {deviceSecuritySummary && (
            <Link
              to="/student/profile"
              className="card-surface p-4 hover:border-[#4F46E5] transition-colors flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#059669] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#059669]">Device Security</p>
                  <p className="text-sm font-semibold truncate">
                    {deviceSecuritySummary.approvedAttendanceDevicesCount} Approved Attendance &middot; {deviceSecuritySummary.trustedDevicesCount} Trusted Login Device(s)
                  </p>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] shrink-0">Manage &rarr;</span>
            </Link>
          )}
          {recentNotifications.length > 0 && (
            <div className="card-surface p-4 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-[#64748B] flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5 text-[#4F46E5]" /> Recent Alerts
                </p>
                <Link to="/student/notifications" className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline">
                  View all
                </Link>
              </div>
              <div className="space-y-1 text-xs">
                {recentNotifications.slice(0, 2).map((n) => (
                  <p key={n.id} className="truncate text-[#0F172A] dark:text-[#FAFAFA]">
                    <span className="font-semibold">{n.title}</span>
                    {n.message ? ` — ${n.message}` : ''}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Institutional Announcements */}
      {announcements.length > 0 && (
        <div className="card-surface p-4 border-l-4 border-l-[#4F46E5] flex items-start gap-3">
          <Megaphone className="w-5 h-5 text-[#4F46E5] shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-semibold text-sm">{announcements[0].title}</p>
            <p className="text-[#64748B] dark:text-[#A1A1AA]">{announcements[0].body}</p>
          </div>
        </div>
      )}

      {/* Primary Attendance Hero Card + Next Lecture Countdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 hero-card-surface p-6 flex flex-col sm:flex-row items-center gap-6 relative overflow-hidden">
          {/* Animated SVG Circular Progress Ring with Ambient Glow */}
          <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
            <svg className="w-36 h-36 -rotate-90 drop-shadow-sm" viewBox="0 0 128 128" aria-label={`Overall attendance ${totals.pct}%`}>
              <defs>
                <linearGradient id="attendanceHeroGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={totals.health.tier === 'shortage' ? '#EF4444' : totals.health.tier === 'at_risk' ? '#F59E0B' : '#4F46E5'} />
                  <stop offset="100%" stopColor={totals.health.tier === 'shortage' ? '#DC2626' : totals.health.tier === 'at_risk' ? '#D97706' : '#10B981'} />
                </linearGradient>
              </defs>
              <circle
                cx="64"
                cy="64"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="10"
                className="text-slate-200/80 dark:text-[#27272A]"
              />
              <circle
                cx="64"
                cy="64"
                r={ringRadius}
                fill="none"
                stroke={totals.conducted > 0 ? 'url(#attendanceHeroGradient)' : ringStroke}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={totals.conducted > 0 ? ringOffset : ringCircumference}
                className="transition-all duration-700"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-2xl font-extrabold tabular-metrics tracking-tight">
                {totals.conducted > 0 ? `${totals.pct}%` : 'N/A'}
              </span>
              <span className="mt-0.5 px-2 py-0.5 rounded-full bg-white/80 dark:bg-[#18181B]/80 border border-[#E2E8F0] dark:border-[#3F3F46] text-[10px] font-semibold text-[#64748B] dark:text-[#A1A1AA]">
                Min {minThreshold}%
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-3.5 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <StatusBadge status={totals.health.tier} label={totals.health.label} />
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${totals.risk.colorClass}`}>
                {totals.risk.label}
              </span>
              <span className="text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
                {totals.effective} / {totals.conducted} attended
              </span>
            </div>
            <p className="text-sm text-[#475569] dark:text-[#D4D4D8] leading-relaxed">{totals.risk.suggestion}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-left tabular-metrics">
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#18181B]/75 border border-[#E2E8F0]/80 dark:border-[#3F3F46]/80">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Theory</p>
                <p className="text-sm font-bold mt-0.5">{totals.theoryPct !== null ? `${totals.theoryPct}%` : '--'}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#18181B]/75 border border-[#E2E8F0]/80 dark:border-[#3F3F46]/80">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Practical</p>
                <p className="text-sm font-bold mt-0.5">{totals.practicalPct !== null ? `${totals.practicalPct}%` : '--'}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#18181B]/75 border border-[#E2E8F0]/80 dark:border-[#3F3F46]/80">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Remaining</p>
                <p className="text-sm font-bold mt-0.5">{totals.remainingScheduled ?? 'N/A'}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#18181B]/75 border border-[#E2E8F0]/80 dark:border-[#3F3F46]/80">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">Today</p>
                <p className="text-sm font-bold mt-0.5">{totals.todayMarks.length} marked</p>
              </div>
            </div>
          </div>
        </div>

        {/* Next Lecture Countdown */}
        <div className="card-surface p-6 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">
              Next Lecture
            </span>
            <Clock className="w-4 h-4 text-[#4F46E5] dark:text-[#818CF8]" />
          </div>
          {nextLecture ? (
            <div className="space-y-1.5">
              <span className="inline-block px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] text-xs font-semibold">
                {nextLecture.statusText}
              </span>
              <h2 className="text-lg font-bold">{nextLecture.entry.subject?.name}</h2>
              <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                {nextLecture.entry.subject?.code} &middot; Room {nextLecture.entry.room_number} &middot;{' '}
                {nextLecture.entry.teacher?.profile?.full_name}
              </p>
            </div>
          ) : (
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">No remaining scheduled lectures today.</p>
          )}
          <Link to="/student/timetable" className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline">
            View Full Timetable &rarr;
          </Link>
        </div>
      </div>

      {/* Compact KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="interactive-card animate-staggerCard p-4 hover:border-emerald-300/80 dark:hover:border-emerald-800/70">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-[#059669] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </span>
            <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA]">Lectures Attended</p>
          </div>
          <p className="mt-2.5 text-2xl font-bold tabular-metrics text-[#059669]">{totals.effective}</p>
        </div>
        <div style={{ animationDelay: '50ms' }} className="interactive-card animate-staggerCard p-4 hover:border-red-300/80 dark:hover:border-red-800/70">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-red-50 dark:bg-red-950/50 text-[#DC2626] flex items-center justify-center shrink-0">
              <XCircle className="w-4 h-4" />
            </span>
            <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA]">Lectures Missed</p>
          </div>
          <p className="mt-2.5 text-2xl font-bold tabular-metrics text-[#DC2626]">{totals.absent}</p>
        </div>
        <div style={{ animationDelay: '100ms' }} className="interactive-card animate-staggerCard p-4 hover:border-indigo-300/80 dark:hover:border-indigo-800/70">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </span>
            <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA]">Today&apos;s Lectures</p>
          </div>
          <p className="mt-2.5 text-2xl font-bold tabular-metrics">{todayLectures.length}</p>
        </div>
        <div style={{ animationDelay: '150ms' }} className="interactive-card animate-staggerCard p-4 hover:border-amber-300/80 dark:hover:border-amber-800/70">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-[#D97706] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </span>
            <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA]">Below Target</p>
          </div>
          <p className="mt-2.5 text-2xl font-bold tabular-metrics">{totals.belowMin.length}</p>
        </div>
      </div>

      {/* Recovery Alert Banner */}
      {totals.belowMin.length > 0 && (
        <div className="card-surface p-4 border-l-4 border-l-[#DC2626] flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#DC2626]">
              Immediate attention recommended for {totals.belowMin.length} subject(s)
            </p>
            <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
              {totals.belowMin.map((s) => `${s.subject_code} (${s.percentage}%)`).join(' • ')}
            </p>
          </div>
          <Link to="/student/recovery" className="btn-primary text-xs px-3.5 py-2">
            Open Recovery Planner
          </Link>
        </div>
      )}

      {/* Subject Cards + Weekly Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card-surface p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#4F46E5]" />
              Subject-wise Standing
            </h2>
            <Link to="/student/subjects" className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline">
              All Subjects &rarr;
            </Link>
          </div>
          {subjectStats.length === 0 ? (
            <p className="text-sm text-[#64748B]">No subject enrollments found.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {subjectStats.map((s, idx) => {
                const health = getAttendanceHealth(Number(s.percentage), minThreshold, warningThreshold, Number(s.total_conducted));
                return (
                  <Link
                    key={s.subject_id}
                    to={`/student/subjects/${s.subject_id}`}
                    style={{ animationDelay: `${idx * 45}ms` }}
                    className="animate-staggerCard p-4 rounded-xl elevated-surface hover:-translate-y-0.5 hover:border-[#818CF8] transition-all space-y-2.5 group"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">{s.subject_code}</span>
                      <StatusBadge status={health.tier} label={health.label} />
                    </div>
                    <p className="font-semibold text-sm truncate group-hover:text-[#4F46E5] dark:group-hover:text-[#818CF8] transition-colors">{s.subject_name}</p>
                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-zinc-700/70 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          health.tier === 'shortage'
                            ? 'bg-[#DC2626]'
                            : health.tier === 'at_risk'
                            ? 'bg-[#D97706]'
                            : 'bg-gradient-to-r from-[#4F46E5] to-[#10B981]'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, Number(s.percentage) || 0))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-[#A1A1AA] tabular-metrics">
                      <span>{s.effective_attended}/{s.total_conducted} attended</span>
                      <span className="font-bold text-[#0F172A] dark:text-[#FAFAFA]">
                        {s.total_conducted > 0 ? `${s.percentage}%` : '--'}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        <div className="card-surface p-5 space-y-4">
          <h2 className="text-base font-semibold">Weekly Attendance Trend</h2>
          {isLoading && !data ? (
            <div className="h-52 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />
          ) : weeklyTrend.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-[#64748B]">No recorded lectures yet.</div>
          ) : (
            <div className="h-52">
              <Suspense fallback={<div className="h-52 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />}>
                <StudentWeeklyAreaChart data={weeklyTrend} />
              </Suspense>
            </div>
          )}
        </div>
      </div>

      {/* Optional Private Attendance Streaks & Upcoming Academic Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#D97706]" />
              Personal Streaks &amp; Milestones (Private)
            </h2>
            <button
              type="button"
              onClick={() => setShowStreaks((v) => !v)}
              className="text-xs text-[#64748B] hover:underline"
            >
              {showStreaks ? 'Hide' : 'Show'}
            </button>
          </div>

          {showStreaks && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="p-3 rounded-lg elevated-surface">
                  <p className="text-[11px] text-[#64748B]">Current Streak</p>
                  <p className="text-xl font-bold tabular-metrics">{streaks.currentStreakDays}d</p>
                </div>
                <div className="p-3 rounded-lg elevated-surface">
                  <p className="text-[11px] text-[#64748B]">Longest Streak</p>
                  <p className="text-xl font-bold tabular-metrics">{streaks.longestStreakDays}d</p>
                </div>
                <div className="p-3 rounded-lg elevated-surface">
                  <p className="text-[11px] text-[#64748B]">Perfect Days</p>
                  <p className="text-xl font-bold tabular-metrics">{streaks.perfectDays}</p>
                </div>
                <div className="p-3 rounded-lg elevated-surface">
                  <p className="text-[11px] text-[#64748B]">Perfect Weeks</p>
                  <p className="text-xl font-bold tabular-metrics">{streaks.perfectWeeks}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {streaks.milestones.map((m) => (
                  <span
                    key={m.id}
                    title={m.description}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border ${
                      m.achieved
                        ? 'bg-emerald-50 text-[#059669] border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-50 text-[#64748B] border-[#E2E8F0] dark:bg-[#27272A] dark:text-[#A1A1AA] dark:border-[#3F3F46] opacity-70'
                    }`}
                  >
                    <Award className="w-3.5 h-3.5" />
                    {m.title}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="card-surface p-5 space-y-4">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#4F46E5]" />
            Upcoming Academic Calendar
          </h2>
          {calendarEvents.length === 0 ? (
            <p className="text-sm text-[#64748B]">No upcoming institutional calendar events.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {calendarEvents.map((ev) => (
                <div key={ev.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <p className="font-medium">{ev.title}</p>
                    <p className="text-xs text-[#64748B]">{formatDateDisplay(ev.event_date)}</p>
                  </div>
                  <StatusBadge status={ev.event_type} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Attendance Activity */}
      <div className="card-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent Attendance Activity</h2>
          <Link to="/student/history" className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline">
            Calendar &amp; Full History
          </Link>
        </div>
        {isLoading && !data ? (
          <div className="p-4"><TableSkeleton rows={3} /></div>
        ) : records.length === 0 ? (
          <div className="p-6 text-sm text-[#64748B]">No attendance records yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B] dark:text-[#A1A1AA]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Slot</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {records.slice(0, 5).map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-medium">{formatDateDisplay(r.session?.session_date ?? '')}</td>
                    <td className="px-5 py-3">
                      <span className="font-mono text-xs font-semibold mr-1.5">{r.session?.subject?.code}</span>
                      {r.session?.subject?.name}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {formatTime12h(r.session?.time_slot?.start_time)}
                    </td>
                    <td className="px-5 py-3"><StatusBadge status={r.status} /></td>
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
