import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, Calculator, CalendarDays, CheckCircle2, Clock, XCircle } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { CardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  calculateAttendancePercentage,
  formatDateDisplay,
  formatTime12h,
  getAttendanceStatus,
  getCurrentDayOfWeekInKolkata,
} from '../../utils/attendance';
import type { AttendanceRecord, StudentSubjectStat, TimetableEntry } from '../../types/database';

export function StudentOverviewPage() {
  const { student, settings } = useAuth();
  const [subjectStats, setSubjectStats] = useState<StudentSubjectStat[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [upcomingLectures, setUpcomingLectures] = useState<TimetableEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const warningThreshold = settings?.warning_threshold_percentage ?? 80;

  const loadData = useCallback(async () => {
    if (!student) return;
    setLoading(true);
    const dayOfWeek = getCurrentDayOfWeekInKolkata();

    const [statsRes, recRes, ttRes] = await Promise.all([
      supabase.rpc('get_student_subject_stats', { p_student_id: student.id }),
      supabase
        .from('attendance_records')
        .select(
          '*, session:attendance_sessions(session_date, lecture_type, subject:subjects(code, name), time_slot:time_slots(start_time, end_time), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name)))'
        )
        .eq('student_id', student.id)
        .order('marked_at', { ascending: false }),
      supabase
        .from('timetable_entries')
        .select('*, subject:subjects(code, name), time_slot:time_slots(*), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name))')
        .eq('division_id', student.division_id)
        .eq('day_of_week', dayOfWeek)
        .neq('status', 'cancelled'),
    ]);

    if (statsRes.data) setSubjectStats(statsRes.data as StudentSubjectStat[]);
    if (recRes.data) setRecords(recRes.data as AttendanceRecord[]);
    if (ttRes.data) {
      setUpcomingLectures(
        (ttRes.data as TimetableEntry[]).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        )
      );
    }
    setLoading(false);
  }, [student]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Real-time updates when new attendance is submitted for this student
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
    const late = subjectStats.reduce((sum, s) => sum + Number(s.late_count), 0);
    const pct = calculateAttendancePercentage(effective, conducted);
    const belowMin = subjectStats.filter((s) => Number(s.total_conducted) > 0 && Number(s.percentage) < minThreshold);
    return { conducted, effective, absent, late, pct, belowMin };
  }, [subjectStats, minThreshold]);

  // Weekly attendance chart (last 4 weeks)
  const weeklyData = useMemo(() => {
    const buckets = new Map<string, { week: string; present: number; absent: number; late: number }>();
    records.forEach((rec) => {
      const dateStr = rec.session?.session_date;
      if (!dateStr) return;
      const d = new Date(`${dateStr}T00:00:00`);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(d.setDate(diff));
      const key = monday.toISOString().slice(0, 10);
      const label = monday.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      const entry = buckets.get(key) ?? { week: label, present: 0, absent: 0, late: 0 };
      entry[rec.status] += 1;
      buckets.set(key, entry);
    });
    return [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([, val]) => val);
  }, [records]);

  // Monthly attendance trend
  const monthlyData = useMemo(() => {
    const buckets = new Map<string, { month: string; attended: number; total: number }>();
    records.forEach((rec) => {
      const dateStr = rec.session?.session_date;
      if (!dateStr) return;
      const key = dateStr.slice(0, 7);
      const label = new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
      const entry = buckets.get(key) ?? { month: label, attended: 0, total: 0 };
      entry.total += 1;
      if (rec.status === 'present' || (rec.status === 'late' && settings?.late_policy !== 'count_as_absent')) {
        entry.attended += rec.status === 'late' && settings?.late_policy === 'count_as_half' ? 0.5 : 1;
      }
      buckets.set(key, entry);
    });
    return [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => ({
        month: v.month,
        percentage: calculateAttendancePercentage(v.attended, v.total),
      }));
  }, [records, settings]);

  if (loading) {
    return (
      <div className="space-y-6">
        <CardSkeleton count={4} />
        <TableSkeleton rows={4} />
      </div>
    );
  }

  const donutData = [
    { name: 'Attended', value: totals.conducted > 0 ? totals.effective : 0 },
    { name: 'Missed', value: totals.conducted > 0 ? Math.max(0, totals.conducted - totals.effective) : 1 },
  ];
  const overallStatus = getAttendanceStatus(totals.pct, minThreshold, warningThreshold, totals.conducted);
  const ringColor = overallStatus === 'shortage' ? '#EF4444' : overallStatus === 'warning' ? '#F59E0B' : '#10B981';

  return (
    <div className="space-y-6">
      {/* Student Profile Header */}
      <div className="card-surface p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{student?.full_name}</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Roll: <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-200">{student?.roll_number}</span>{' '}
            &middot; PRN: <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-200">{student?.prn_number}</span>{' '}
            &middot; {student?.course?.code} &middot; {student?.semester?.name} &middot; {student?.division?.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/student/calculator" className="btn-secondary">
            <Calculator className="w-4 h-4" />
            Attendance Calculator
          </Link>
          <Link to="/student/history" className="btn-primary">
            <CalendarDays className="w-4 h-4" />
            Attendance History
          </Link>
        </div>
      </div>

      {/* Shortage Warning */}
      {totals.belowMin.length > 0 && (
        <div className="card-surface p-4 border-l-4 border-l-[#EF4444] bg-red-50/60 dark:bg-red-950/20 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-800 dark:text-red-300">
                Attendance Shortage Warning ({totals.belowMin.length} Subject{totals.belowMin.length > 1 ? 's' : ''} below {minThreshold}%)
              </p>
              <p className="text-xs text-red-700 dark:text-red-400">
                {totals.belowMin.map((s) => `${s.subject_code} (${s.percentage}%)`).join(', ')}
              </p>
            </div>
          </div>
          <Link to="/student/calculator" className="text-xs font-semibold text-[#EF4444] hover:underline">
            Calculate Recovery Plan &rarr;
          </Link>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] font-semibold uppercase">Overall</p>
          <p className="mt-1 text-2xl font-bold" style={{ color: ringColor }}>
            {totals.conducted > 0 ? `${totals.pct}%` : 'N/A'}
          </p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] font-semibold uppercase">Conducted</p>
          <p className="mt-1 text-2xl font-bold">{totals.conducted}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] font-semibold uppercase flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" /> Attended
          </p>
          <p className="mt-1 text-2xl font-bold text-[#10B981]">{totals.effective}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] font-semibold uppercase flex items-center gap-1">
            <XCircle className="w-3.5 h-3.5 text-[#EF4444]" /> Missed
          </p>
          <p className="mt-1 text-2xl font-bold text-[#EF4444]">{totals.absent}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] font-semibold uppercase flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-[#F59E0B]" /> Late
          </p>
          <p className="mt-1 text-2xl font-bold text-[#F59E0B]">{totals.late}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B] font-semibold uppercase flex items-center gap-1">
            <BookOpen className="w-3.5 h-3.5 text-[#4F46E5]" /> Shortage Subjects
          </p>
          <p className="mt-1 text-2xl font-bold">{totals.belowMin.length}</p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Circular Chart */}
        <div className="card-surface p-5 flex flex-col items-center justify-center">
          <h2 className="text-sm font-semibold self-start mb-2">Overall Attendance Ratio</h2>
          <div className="relative w-48 h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={donutData} innerRadius={62} outerRadius={84} dataKey="value" startAngle={90} endAngle={-270}>
                  <Cell fill={totals.conducted > 0 ? ringColor : '#CBD5E1'} />
                  <Cell fill="#E2E8F0" />
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-bold">{totals.conducted > 0 ? `${totals.pct}%` : '0%'}</span>
              <span className="text-[11px] text-[#64748B]">Min {minThreshold}%</span>
            </div>
          </div>
        </div>

        {/* Weekly Chart */}
        <div className="card-surface p-5">
          <h2 className="text-sm font-semibold mb-4">Weekly Attendance Breakdown</h2>
          {weeklyData.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-[#64748B]">No lecture records yet.</div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weeklyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="present" stackId="a" fill="#10B981" name="Present" />
                  <Bar dataKey="late" stackId="a" fill="#F59E0B" name="Late" />
                  <Bar dataKey="absent" stackId="a" fill="#EF4444" name="Absent" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Monthly Trend */}
        <div className="card-surface p-5">
          <h2 className="text-sm font-semibold mb-4">Monthly Attendance Trend (%)</h2>
          {monthlyData.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-[#64748B]">No monthly data yet.</div>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={monthlyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="percentage" stroke="#4F46E5" fill="#6366F1" fillOpacity={0.2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Subject-wise Progress Bars + Upcoming Lectures */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Subject-wise Progress</h2>
            <Link to="/student/subjects" className="text-xs font-semibold text-[#4F46E5] hover:underline">
              Detailed Cards &rarr;
            </Link>
          </div>
          {subjectStats.length === 0 ? (
            <p className="text-sm text-[#64748B]">You are not enrolled in any subjects yet.</p>
          ) : (
            <div className="space-y-3.5">
              {subjectStats.map((s) => {
                const status = getAttendanceStatus(Number(s.percentage), minThreshold, warningThreshold, Number(s.total_conducted));
                const barColor =
                  status === 'shortage' ? 'bg-[#EF4444]' : status === 'warning' ? 'bg-[#F59E0B]' : 'bg-[#10B981]';
                return (
                  <div key={s.subject_id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {s.subject_code} — {s.subject_name}
                      </span>
                      <span className="font-mono font-semibold">
                        {s.total_conducted > 0 ? `${s.percentage}%` : 'No lectures'} ({s.effective_attended}/{s.total_conducted})
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(100, Number(s.percentage))}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card-surface p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Today&apos;s Lectures</h2>
            <Link to="/student/timetable" className="text-xs font-semibold text-[#4F46E5] hover:underline">
              Weekly Timetable &rarr;
            </Link>
          </div>
          {upcomingLectures.length === 0 ? (
            <p className="text-sm text-[#64748B]">No lectures scheduled today.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {upcomingLectures.map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <p className="font-semibold">
                      {l.subject?.code} — {l.subject?.name}
                    </p>
                    <p className="text-xs text-[#64748B]">
                      Room {l.room_number} &middot; {l.teacher?.profile?.full_name}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-[#4F46E5] font-semibold">
                    {formatTime12h(l.time_slot?.start_time)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Attendance Records */}
      <div className="card-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent Attendance Records</h2>
          <Link to="/student/history" className="text-xs font-semibold text-[#4F46E5] hover:underline">
            View Full History
          </Link>
        </div>
        {records.length === 0 ? (
          <div className="p-6 text-sm text-[#64748B]">No attendance records recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Slot</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {records.slice(0, 6).map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-medium">{formatDateDisplay(r.session?.session_date ?? '')}</td>
                    <td className="px-5 py-3">
                      {r.session?.subject?.code} — {r.session?.subject?.name}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {formatTime12h(r.session?.time_slot?.start_time)} – {formatTime12h(r.session?.time_slot?.end_time)}
                    </td>
                    <td className="px-5 py-3"><StatusBadge status={r.session?.lecture_type ?? 'Theory'} /></td>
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
