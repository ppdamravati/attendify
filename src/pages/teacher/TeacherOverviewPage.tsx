import { Suspense, lazy, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileBarChart2,
  FileEdit,
  GitPullRequest,
  History,
  QrCode,
  Radio,
  Smartphone,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { EmptyState } from '../../components/ui/EmptyState';
import {
  formatDateDisplay,
  formatTime12h,
  getGreetingInKolkata,
  getCurrentTimeHHMMInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import type {
  AttendanceDraft,
  AttendanceSession,
  TeacherSubjectAssignment,
  TimetableEntry,
} from '../../types/database';

const TeacherSessionsBarChart = lazy(() =>
  import('../../components/charts/OverviewCharts').then((m) => ({ default: m.TeacherSessionsBarChart }))
);

interface TeacherOverviewResponse {
  assignments: TeacherSubjectAssignment[];
  todayLectures: TimetableEntry[];
  todaySessions: AttendanceSession[];
  recentSessions: AttendanceSession[];
  drafts: AttendanceDraft[];
  pendingCorrections: number;
  pendingLeavesCount?: number;
  pendingDeviceRequestsCount?: number;
  activeLiveSessions?: Array<{
    id: string;
    subject_id: string;
    division_id: string;
    expires_at: string;
    subject?: { code?: string; name?: string } | null;
    division?: { name?: string } | null;
  }>;
}

export function TeacherOverviewPage() {
  const { teacher, profile } = useAuth();
  const navigate = useNavigate();

  const { data, isLoading, isFetching, error, refetch } = useQuery<TeacherOverviewResponse>({
    queryKey: ['dashboard', 'teacher', 'overview', teacher?.id ?? 'anon'],
    enabled: Boolean(teacher?.id),
    staleTime: 25_000,
    queryFn: async () => {
      const res = await apiRequest<TeacherOverviewResponse>('/api/dashboard/teacher/overview', { method: 'GET' });
      if (!res.ok || !res.data) {
        throw new Error(res.error ?? 'Failed to load teacher overview.');
      }
      return res.data;
    },
  });

  const assignments = useMemo(() => data?.assignments ?? [], [data?.assignments]);
  const todayLectures = useMemo(
    () =>
      [...(data?.todayLectures ?? [])].sort(
        (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
      ),
    [data?.todayLectures]
  );
  const todaySessions = useMemo(() => data?.todaySessions ?? [], [data?.todaySessions]);
  const recentSessions = useMemo(() => data?.recentSessions ?? [], [data?.recentSessions]);
  const drafts = useMemo(() => data?.drafts ?? [], [data?.drafts]);
  const pendingCorrections = data?.pendingCorrections ?? 0;
  const pendingLeavesCount = data?.pendingLeavesCount ?? 0;
  const pendingDeviceRequestsCount = data?.pendingDeviceRequestsCount ?? 0;
  const activeLiveSessions = useMemo(() => data?.activeLiveSessions ?? [], [data?.activeLiveSessions]);

  const nowHHMM = getCurrentTimeHHMMInKolkata();
  const activeTodayLectures = todayLectures.filter((l) => l.status !== 'cancelled');
  const currentLecture = activeTodayLectures.find(
    (l) =>
      (l.time_slot?.start_time ?? '').slice(0, 5) <= nowHHMM &&
      (l.time_slot?.end_time ?? '').slice(0, 5) >= nowHHMM
  );
  const nextLecture = activeTodayLectures.find((l) => (l.time_slot?.start_time ?? '').slice(0, 5) > nowHHMM);

  const sessionKeySet = new Set(todaySessions.map((s) => `${s.subject_id}:${s.division_id}:${s.time_slot_id}`));
  const completedCount = activeTodayLectures.filter((l) =>
    sessionKeySet.has(`${l.subject_id}:${l.division_id}:${l.time_slot_id}`)
  ).length;
  const pendingCount = Math.max(0, activeTodayLectures.length - completedCount);

  const recentChartData = useMemo(() => {
    const map = new Map<string, number>();
    recentSessions.forEach((s) => {
      const key = s.division?.name ?? 'Class';
      map.set(key, (map.get(key) ?? 0) + 1);
    });
    return [...map.entries()].map(([division, sessions]) => ({ division, sessions }));
  }, [recentSessions]);

  const val = (v: number) =>
    isLoading && !data ? <span className="inline-block h-7 w-10 rounded bg-slate-200 dark:bg-zinc-800 animate-pulse align-middle" /> : v;

  return (
    <div className="space-y-6">
      {/* Header renders immediately */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
            {formatDateDisplay(getTodayInKolkata())} &middot; {teacher?.department?.name}
            {isFetching && data ? ' · Syncing…' : ''}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold mt-0.5">
            {getGreetingInKolkata()}, {profile?.full_name}
          </h1>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap w-full sm:w-auto">
          <Link to="/teacher/qr-attendance" className="btn-secondary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm">
            <QrCode className="w-4 h-4" />
            Start Live Attendance
          </Link>
          <Link to="/teacher/take-attendance" className="btn-primary shrink-0 rounded-xl px-3.5 py-2 min-h-[40px] text-xs sm:text-sm shadow-sm shadow-indigo-500/20">
            <ClipboardCheck className="w-4 h-4" />
            Take Attendance
          </Link>
        </div>
      </div>

      {error && !data && (
        <div className="card-surface p-4 border-l-4 border-l-[#DC2626] flex items-center justify-between gap-3">
          <p className="text-xs text-[#DC2626]">{error instanceof Error ? error.message : 'Failed to load dashboard.'}</p>
          <button type="button" onClick={() => void refetch()} className="btn-secondary text-xs px-3 py-1.5">Retry</button>
        </div>
      )}

      {/* Active PresenceGuard Live Session Banner */}
      {activeLiveSessions.length > 0 && (
        <div className="card-surface p-4 border-l-4 border-l-[#4F46E5] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Radio className="w-5 h-5 text-[#4F46E5] animate-pulse shrink-0" />
            <div>
              <p className="text-sm font-bold">
                Live PresenceGuard Active: {activeLiveSessions[0].subject?.code} — {activeLiveSessions[0].subject?.name}
              </p>
              <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                Division {activeLiveSessions[0].division?.name} &middot; Rotating 5s QR open for classroom check-ins
              </p>
            </div>
          </div>
          <Link to="/teacher/qr-attendance" className="btn-primary text-xs px-3.5 py-2">
            Open Live Projector
          </Link>
        </div>
      )}

      {/* Actionable Faculty Queues Strip */}
      {(pendingLeavesCount > 0 || pendingDeviceRequestsCount > 0) && (
        <div className="flex flex-wrap gap-2">
          {pendingLeavesCount > 0 && (
            <Link
              to="/teacher/leaves"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-semibold text-[#D97706]"
            >
              {pendingLeavesCount} Pending Student Leave Request(s)
            </Link>
          )}
          {pendingDeviceRequestsCount > 0 && (
            <Link
              to="/teacher/qr-attendance"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/30 text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8]"
            >
              <Smartphone className="w-3.5 h-3.5" />
              {pendingDeviceRequestsCount} Student Device Approval(s)
            </Link>
          )}
        </div>
      )}

      {/* Saved Drafts Banner */}
      {drafts.length > 0 && (
        <div className="card-surface p-4 border-l-4 border-l-[#D97706] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <FileEdit className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold">
                {drafts.length} Saved Attendance Draft{drafts.length > 1 ? 's' : ''}
              </p>
              <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                Latest: {drafts[0].subject?.code} &middot; {drafts[0].division?.name} ({drafts[0].session_date})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              navigate('/teacher/take-attendance', {
                state: {
                  divisionId: drafts[0].division_id,
                  subjectId: drafts[0].subject_id,
                  timeSlotId: drafts[0].time_slot_id,
                  sessionDate: drafts[0].session_date,
                  lectureType: drafts[0].lecture_type,
                },
              })
            }
            className="btn-secondary text-xs px-3.5 py-2 min-h-[38px]"
          >
            Resume Draft
          </button>
        </div>
      )}

      {/* Current & Next Lecture Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="hero-card-surface p-5 space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-[#059669] animate-pulse" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#059669]">Current Lecture</span>
          </div>
          {currentLecture ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{currentLecture.subject?.name}</h2>
                <p className="text-xs text-[#64748B]">
                  {currentLecture.subject?.code} &middot; {currentLecture.division?.name} &middot; Rm {currentLecture.room_number}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigate('/teacher/take-attendance', {
                    state: {
                      courseId: currentLecture.division?.semester?.course_id,
                      academicYearId: currentLecture.division?.semester?.academic_year_id,
                      semesterId: currentLecture.division?.semester_id,
                      divisionId: currentLecture.division_id,
                      subjectId: currentLecture.subject_id,
                      timeSlotId: currentLecture.time_slot_id,
                      lectureType: currentLecture.lecture_type,
                    },
                  })
                }
                className="btn-primary text-xs px-3.5 py-2"
              >
                Start Now
              </button>
            </div>
          ) : (
            <p className="text-sm text-[#64748B]">No lecture currently in progress.</p>
          )}
        </div>

        <div className="card-surface p-5 space-y-2">
          <span className="text-xs font-semibold uppercase text-[#4F46E5] dark:text-[#818CF8]">Next Lecture</span>
          {nextLecture ? (
            <div>
              <h2 className="text-lg font-bold">{nextLecture.subject?.name}</h2>
              <p className="text-xs text-[#64748B]">
                {formatTime12h(nextLecture.time_slot?.start_time)} &middot; {nextLecture.division?.name} &middot; Rm {nextLecture.room_number}
              </p>
            </div>
          ) : (
            <p className="text-sm text-[#64748B]">No upcoming lectures remaining today.</p>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-metrics">
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-[#D97706]" /> Pending Today</p>
          <p className="mt-1 text-2xl font-bold text-[#D97706]">{val(pendingCount)}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" /> Completed Today</p>
          <p className="mt-1 text-2xl font-bold text-[#059669]">{val(completedCount)}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5 text-[#4F46E5]" /> Assigned Subjects</p>
          <p className="mt-1 text-2xl font-bold">{val(new Set(assignments.map((a) => a.subject_id)).size)}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] flex items-center gap-1.5"><GitPullRequest className="w-3.5 h-3.5 text-[#DC2626]" /> Pending Corrections</p>
          <p className="mt-1 text-2xl font-bold">{val(pendingCorrections)}</p>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Link to="/teacher/take-attendance" className="card-surface p-4 hover:border-[#4F46E5] flex items-center gap-3">
          <ClipboardCheck className="w-5 h-5 text-[#4F46E5]" />
          <span className="text-sm font-semibold">Take Attendance</span>
        </Link>
        <Link to="/teacher/history" className="card-surface p-4 hover:border-[#4F46E5] flex items-center gap-3">
          <History className="w-5 h-5 text-[#059669]" />
          <span className="text-sm font-semibold">Previous Sessions</span>
        </Link>
        <Link to="/teacher/corrections" className="card-surface p-4 hover:border-[#4F46E5] flex items-center gap-3">
          <GitPullRequest className="w-5 h-5 text-[#D97706]" />
          <span className="text-sm font-semibold">Review Corrections</span>
        </Link>
        <Link to="/teacher/reports" className="card-surface p-4 hover:border-[#4F46E5] flex items-center gap-3">
          <FileBarChart2 className="w-5 h-5 text-[#4F46E5]" />
          <span className="text-sm font-semibold">Generate Reports</span>
        </Link>
      </div>

      {/* Quick Attendance Timetable + Recent Sessions Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
            <h2 className="text-base font-semibold">Quick Attendance — Today&apos;s Schedule</h2>
            <Link to="/teacher/timetable" className="text-xs font-semibold text-[#4F46E5] hover:underline">
              Weekly Schedule
            </Link>
          </div>
          {isLoading && !data ? (
            <div className="p-4"><TableSkeleton rows={3} /></div>
          ) : todayLectures.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No lectures scheduled today" description="Use Take Attendance to record an unscheduled or makeup session." />
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {todayLectures.map((lecture) => {
                const isSubmitted = sessionKeySet.has(`${lecture.subject_id}:${lecture.division_id}:${lecture.time_slot_id}`);
                return (
                  <div key={lecture.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-sm">
                        <span className="font-mono text-xs text-[#4F46E5] mr-1.5">{lecture.subject?.code}</span>
                        {lecture.subject?.name}
                      </p>
                      <p className="text-xs text-[#64748B]">
                        {formatTime12h(lecture.time_slot?.start_time)} – {formatTime12h(lecture.time_slot?.end_time)} &middot;{' '}
                        {lecture.division?.name} &middot; Rm {lecture.room_number}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={lecture.status === 'cancelled' ? 'cancelled' : isSubmitted ? 'submitted' : 'pending'} />
                      {lecture.status !== 'cancelled' && !isSubmitted && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const matchAssignment = assignments.find(
                                (a) => a.subject_id === lecture.subject_id && a.division_id === lecture.division_id
                              );
                              navigate(matchAssignment ? `/teacher/qr-attendance?assignment=${encodeURIComponent(matchAssignment.id)}` : '/teacher/qr-attendance');
                            }}
                            className="btn-secondary px-2.5 py-1.5 text-xs min-h-[36px]"
                            title="Launch 5s rotating QR check-in"
                          >
                            <QrCode className="w-3.5 h-3.5 text-[#4F46E5]" /> Start Live
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              navigate('/teacher/take-attendance', {
                                state: {
                                  courseId: lecture.division?.semester?.course_id,
                                  academicYearId: lecture.division?.semester?.academic_year_id,
                                  semesterId: lecture.division?.semester_id,
                                  divisionId: lecture.division_id,
                                  subjectId: lecture.subject_id,
                                  timeSlotId: lecture.time_slot_id,
                                  lectureType: lecture.lecture_type,
                                },
                              })
                            }
                            className="btn-primary px-3 py-1.5 text-xs min-h-[36px]"
                          >
                            Take Attendance
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card-surface p-5 space-y-4">
          <h2 className="text-base font-semibold">Recent Sessions by Division</h2>
          {isLoading && !data ? (
            <div className="h-48 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />
          ) : recentChartData.length === 0 ? (
            <p className="text-xs text-[#64748B]">No submitted sessions yet.</p>
          ) : (
            <div className="h-48">
              <Suspense fallback={<div className="h-48 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />}>
                <TeacherSessionsBarChart data={recentChartData} />
              </Suspense>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
