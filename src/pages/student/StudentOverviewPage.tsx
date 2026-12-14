import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  Megaphone,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { CardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { assessAttendanceRisk } from '../../utils/intelligence';
import {
  calculateAttendancePercentage,
  calculateSmartRecovery,
  computeAttendanceStreaks,
  formatDateDisplay,
  formatTime12h,
  getAttendanceHealth,
  getCurrentDayOfWeekInKolkata,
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

export function StudentOverviewPage() {
  const { student, settings } = useAuth();
  const [subjectStats, setSubjectStats] = useState<StudentSubjectStat[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [todayLectures, setTodayLectures] = useState<TimetableEntry[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<AcademicCalendarEvent[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [showStreaks, setShowStreaks] = useState(true);

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const warningThreshold = settings?.warning_threshold_percentage ?? 80;

  const loadData = useCallback(async () => {
    if (!student) return;
    setLoading(true);
    const dayOfWeek = getCurrentDayOfWeekInKolkata();
    const today = getTodayInKolkata();

    const [statsRes, recRes, ttRes, calRes, annRes] = await Promise.all([
      supabase.rpc('get_student_subject_stats', { p_student_id: student.id }),
      supabase
        .from('attendance_records')
        .select(
          '*, session:attendance_sessions(session_date, lecture_type, subject_id, subject:subjects(code, name), time_slot:time_slots(start_time, end_time), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name)))'
        )
        .eq('student_id', student.id)
        .order('marked_at', { ascending: false }),
      supabase
        .from('timetable_entries')
        .select('*, subject:subjects(id, code, name), time_slot:time_slots(*), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name))')
        .eq('division_id', student.division_id)
        .eq('day_of_week', dayOfWeek)
        .neq('status', 'cancelled'),
      supabase
        .from('academic_calendar')
        .select('*')
        .eq('academic_year_id', student.academic_year_id)
        .gte('event_date', today)
        .order('event_date')
        .limit(4),
      supabase
        .from('announcements')
        .select('*')
        .order('publish_at', { ascending: false })
        .limit(5),
    ]);

    if (statsRes.data) setSubjectStats(statsRes.data as StudentSubjectStat[]);
    if (recRes.data) setRecords(recRes.data as AttendanceRecord[]);
    if (ttRes.data) {
      setTodayLectures(
        (ttRes.data as TimetableEntry[]).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        )
      );
    }
    if (calRes.data) setCalendarEvents(calRes.data as AcademicCalendarEvent[]);
    if (annRes.data) {
      const nowIso = new Date().toISOString();
      setAnnouncements(
        (annRes.data as Announcement[]).filter(
          (a) =>
            (!a.expires_at || a.expires_at > nowIso) &&
            (a.target_scope === 'all' ||
              a.target_scope === 'students' ||
              a.target_division_id === student.division_id ||
              a.target_semester_id === student.semester_id ||
              a.target_course_id === student.course_id)
        )
      );
    }
    setLastUpdated(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }));
    setLoading(false);
  }, [student]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!student) return;
    const channel = supabase
      .channel(`student-attendance-${student.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_records', filter: `student_id=eq.${student.id}` },
        () => {
          void loadData();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [student, loadData]);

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

    const theoryList = records.filter((r) => r.session?.lecture_type === 'Theory' || r.session?.lecture_type === 'Tutorial');
    const practicalList = records.filter((r) => r.session?.lecture_type === 'Practical');
    const calcTypePct = (arr: AttendanceRecord[]) => {
      if (arr.length === 0) return null;
      const att = arr.filter((r) => r.status === 'present' || r.status === 'late' || r.status === 'approved_leave').length;
      return calculateAttendancePercentage(att, arr.length);
    };

    const todayStr = getTodayInKolkata();
    const todayMarks = records.filter((r) => r.session?.session_date === todayStr);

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
      theoryPct: calcTypePct(theoryList),
      practicalPct: calcTypePct(practicalList),
      todayMarks,
      calc,
    };
  }, [subjectStats, records, minThreshold, warningThreshold]);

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
    records.forEach((rec) => {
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
  }, [records]);

  const streaks = useMemo(
    () => computeAttendanceStreaks(records, totals.conducted > 0 && totals.pct >= minThreshold),
    [records, totals.conducted, totals.pct, minThreshold]
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <CardSkeleton count={4} />
        <TableSkeleton rows={4} />
      </div>
    );
  }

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
      {/* Personalized Greeting Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
            {formatDateDisplay(getTodayInKolkata())} &middot; {student?.semester?.name} &middot; {student?.division?.name}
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

        <div className="flex flex-wrap gap-2">
          <Link to="/student/qr-checkin" className="btn-secondary">QR Check-In</Link>
          <Link to="/student/eligibility" className="btn-secondary">Eligibility</Link>
          <Link to="/student/fines" className="btn-secondary">Fines</Link>
          <Link to="/student/calculator" className="btn-secondary">
            <Calculator className="w-4 h-4" /> Predictor
          </Link>
          <Link to="/student/recovery" className="btn-primary">
            <TrendingUp className="w-4 h-4" /> Recovery Plan
          </Link>
        </div>
      </div>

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
        <div className="lg:col-span-2 card-surface p-6 flex flex-col sm:flex-row items-center gap-6">
          {/* Animated SVG Circular Progress Ring */}
          <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
            <svg className="w-36 h-36 -rotate-90" viewBox="0 0 128 128" aria-label={`Overall attendance ${totals.pct}%`}>
              <circle
                cx="64"
                cy="64"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="10"
                className="text-slate-200 dark:text-[#27272A]"
              />
              <circle
                cx="64"
                cy="64"
                r={ringRadius}
                fill="none"
                stroke={totals.conducted > 0 ? ringStroke : '#94A3B8'}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={totals.conducted > 0 ? ringOffset : ringCircumference}
                className="transition-all duration-700"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-2xl font-extrabold tabular-metrics">
                {totals.conducted > 0 ? `${totals.pct}%` : 'N/A'}
              </span>
              <span className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">Min {minThreshold}%</span>
            </div>
          </div>

          <div className="flex-1 space-y-3 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <StatusBadge status={totals.health.tier} label={totals.health.label} />
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border ${totals.risk.colorClass}`}>
                {totals.risk.label}
              </span>
              <span className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                {totals.effective} / {totals.conducted} attended
              </span>
            </div>
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">{totals.risk.suggestion}</p>
            <div className="flex flex-wrap justify-center sm:justify-start gap-4 text-xs pt-1 text-[#64748B] tabular-metrics">
              <span>Theory: <strong>{totals.theoryPct !== null ? `${totals.theoryPct}%` : '--'}</strong></span>
              <span>Practical: <strong>{totals.practicalPct !== null ? `${totals.practicalPct}%` : '--'}</strong></span>
              <span>Remaining: <strong>{totals.remainingScheduled ?? 'Not configured'}</strong></span>
              <span>Today: <strong>{totals.todayMarks.length} marked</strong></span>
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
        <div className="card-surface p-4">
          <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" /> Lectures Attended
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-metrics text-[#059669]">{totals.effective}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5 text-[#DC2626]" /> Lectures Missed
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-metrics text-[#DC2626]">{totals.absent}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#4F46E5]" /> Today&apos;s Lectures
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-metrics">{todayLectures.length}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs font-semibold text-[#64748B] dark:text-[#A1A1AA] flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" /> Below Target
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-metrics">{totals.belowMin.length}</p>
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
              {subjectStats.map((s) => {
                const health = getAttendanceHealth(Number(s.percentage), minThreshold, warningThreshold, Number(s.total_conducted));
                return (
                  <Link
                    key={s.subject_id}
                    to={`/student/subjects/${s.subject_id}`}
                    className="p-4 rounded-xl elevated-surface hover:border-[#818CF8] transition-colors space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">{s.subject_code}</span>
                      <StatusBadge status={health.tier} label={health.label} />
                    </div>
                    <p className="font-semibold text-sm truncate">{s.subject_name}</p>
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
          {weeklyTrend.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-[#64748B]">No recorded lectures yet.</div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={weeklyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="percentage" stroke="#4F46E5" fill="#818CF8" fillOpacity={0.22} />
                </AreaChart>
              </ResponsiveContainer>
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
        {records.length === 0 ? (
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
