import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, GitPullRequest, TrendingUp } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { CardSkeleton, PageSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  calculateAttendancePercentage,
  calculateSmartRecovery,
  formatDateDisplay,
  formatTime12h,
  getAttendanceHealth,
  projectRecoveryDates,
} from '../../utils/attendance';
import type { AttendanceRecord, StudentSubjectStat, TimetableEntry } from '../../types/database';

export function StudentSubjectsPage() {
  const { student, settings } = useAuth();

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const warningThreshold = settings?.warning_threshold_percentage ?? 80;

  const { data: stats = [], isLoading: loading } = useQuery<StudentSubjectStat[]>({
    queryKey: ['student', 'subjects', student?.id ?? 'anon'],
    enabled: Boolean(student?.id),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await apiRequest<{ subjects: StudentSubjectStat[] }>('/api/dashboard/student/subjects', { method: 'GET' });
      if (!res.ok || !res.data) {
        const { data } = await supabase.rpc('get_student_subject_stats', { p_student_id: student!.id });
        return (data as StudentSubjectStat[] | null) ?? [];
      }
      return res.data.subjects;
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Subject-wise Attendance</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Institutional requirement: <strong>{minThreshold}%</strong>. Click any subject for full history and recovery plan.
          </p>
        </div>
        <Link to="/student/recovery" className="btn-primary">
          <TrendingUp className="w-4 h-4" />
          Recovery Planner
        </Link>
      </div>

      {loading ? (
        <CardSkeleton count={4} />
      ) : stats.length === 0 ? (
        <EmptyState
          title="No Enrolled Subjects"
          description="Once your administrator enrolls your division into subjects, your cards will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {stats.map((sub) => {
            const total = Number(sub.total_conducted);
            const attended = Number(sub.effective_attended);
            const pct = Number(sub.percentage);
            const health = getAttendanceHealth(pct, minThreshold, warningThreshold, total);
            const calc = calculateSmartRecovery({
              attended,
              totalConducted: total,
              targetPercentage: minThreshold,
              latePolicy: 'count_as_present',
            });

            return (
              <div key={sub.subject_id} className="card-surface p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">
                      {sub.subject_code}
                    </span>
                    <h2 className="text-lg font-bold">{sub.subject_name}</h2>
                    <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">Faculty: {sub.teacher_name}</p>
                  </div>
                  <StatusBadge status={health.tier} label={health.label} />
                </div>

                <div className="space-y-1.5">
                  <div className="relative h-2 w-full rounded-full bg-slate-200 dark:bg-zinc-700/80 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        health.tier === 'shortage'
                          ? 'bg-[#DC2626]'
                          : health.tier === 'at_risk'
                          ? 'bg-[#D97706]'
                          : 'bg-gradient-to-r from-[#4F46E5] to-[#10B981]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, total > 0 ? pct : 0))}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2 text-center elevated-surface p-3 tabular-metrics">
                  <div>
                    <p className="text-[11px] text-[#64748B]">Conducted</p>
                    <p className="text-base font-bold">{total}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#059669]">Attended</p>
                    <p className="text-base font-bold text-[#059669]">{attended}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#DC2626]">Missed</p>
                    <p className="text-base font-bold text-[#DC2626]">{Number(sub.absent_count)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#64748B]">Current</p>
                    <p className="text-base font-bold">{total > 0 ? `${pct}%` : '--'}</p>
                  </div>
                </div>

                <div className="text-xs">
                  {total === 0 ? (
                    <p className="text-[#64748B]">No lectures conducted yet.</p>
                  ) : pct < minThreshold ? (
                    <p className="text-[#DC2626] font-medium">
                      Attend <strong>{calc.minConsecutiveNeeded ?? 'N/A'}</strong> consecutive lecture(s) to reach {minThreshold}%.
                    </p>
                  ) : (
                    <p className="text-[#059669] font-medium">
                      Safe miss buffer: <strong>{calc.maxConsecutiveCanMiss ?? 'unlimited'}</strong> lecture(s).
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#E2E8F0] dark:border-[#3F3F46] text-xs">
                  <Link to={`/student/subjects/${sub.subject_id}`} className="font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline">
                    Open Subject Details &rarr;
                  </Link>
                  <Link to="/student/calculator" state={{ subjectId: sub.subject_id }} className="font-medium text-[#64748B] hover:text-[#0F172A]">
                    Simulate
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function StudentSubjectDetailPage() {
  const { subjectId } = useParams<{ subjectId: string }>();
  const { student, settings } = useAuth();
  const [stat, setStat] = useState<StudentSubjectStat | null>(null);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [timetable, setTimetable] = useState<TimetableEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const warningThreshold = settings?.warning_threshold_percentage ?? 80;

  useEffect(() => {
    if (!student || !subjectId) return;
    const load = async () => {
      setLoading(true);
      const [statsRes, recRes, ttRes] = await Promise.all([
        supabase.rpc('get_student_subject_stats', { p_student_id: student.id }),
        supabase
          .from('attendance_records')
          .select('*, session:attendance_sessions!inner(id, session_date, lecture_type, subject_id, time_slot:time_slots(start_time, end_time))')
          .eq('student_id', student.id)
          .eq('session.subject_id', subjectId)
          .order('marked_at', { ascending: false }),
        supabase
          .from('timetable_entries')
          .select('*, time_slot:time_slots(*)')
          .eq('division_id', student.division_id)
          .eq('subject_id', subjectId)
          .neq('status', 'cancelled'),
      ]);

      if (statsRes.data) {
        const found = (statsRes.data as StudentSubjectStat[]).find((s) => s.subject_id === subjectId) ?? null;
        setStat(found);
      }
      if (recRes.data) setRecords(recRes.data as AttendanceRecord[]);
      if (ttRes.data) setTimetable(ttRes.data as TimetableEntry[]);
      setLoading(false);
    };
    void load();
  }, [student, subjectId]);

  const monthlyTrend = useMemo(() => {
    const map = new Map<string, { month: string; attended: number; total: number }>();
    records.forEach((r) => {
      const d = r.session?.session_date;
      if (!d) return;
      const key = d.slice(0, 7);
      const cur = map.get(key) ?? { month: key, attended: 0, total: 0 };
      cur.total += 1;
      if (r.status === 'present' || r.status === 'late' || r.status === 'approved_leave') cur.attended += 1;
      map.set(key, cur);
    });
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => ({ month: v.month, percentage: calculateAttendancePercentage(v.attended, v.total) }));
  }, [records]);

  if (loading) return <PageSkeleton />;
  if (!stat) {
    return (
      <EmptyState
        title="Subject Not Found"
        description="This subject is not part of your active enrollments."
        action={<Link to="/student/subjects" className="btn-primary">Back to Subjects</Link>}
      />
    );
  }

  const total = Number(stat.total_conducted);
  const attended = Number(stat.effective_attended);
  const pct = Number(stat.percentage);
  const health = getAttendanceHealth(pct, minThreshold, warningThreshold, total);
  const remainingLectures =
    stat.total_planned_lectures !== null && stat.total_planned_lectures >= total
      ? stat.total_planned_lectures - total
      : null;
  const calc = calculateSmartRecovery({
    attended,
    totalConducted: total,
    targetPercentage: minThreshold,
    remainingLectures,
    latePolicy: 'count_as_present',
  });
  const recoveryDates =
    calc.minConsecutiveNeeded && calc.minConsecutiveNeeded > 0
      ? projectRecoveryDates(calc.minConsecutiveNeeded, stat.subject_id, timetable)
      : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/student/subjects" className="inline-flex items-center gap-1 text-xs font-semibold text-[#64748B] hover:text-[#4F46E5] mb-2">
            <ArrowLeft className="w-3.5 h-3.5" /> All Subjects
          </Link>
          <div className="flex items-center gap-3">
            <h1 className="font-display text-2xl font-bold">{stat.subject_name}</h1>
            <StatusBadge status={health.tier} label={health.label} />
          </div>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            {stat.subject_code} &middot; Faculty: {stat.teacher_name}
          </p>
        </div>
        <Link to="/student/history" className="btn-secondary">
          <GitPullRequest className="w-4 h-4" />
          Request Correction
        </Link>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 tabular-metrics">
        <div className="card-surface p-4"><p className="text-xs text-[#64748B]">Current</p><p className="text-2xl font-bold">{total > 0 ? `${pct}%` : '--'}</p></div>
        <div className="card-surface p-4"><p className="text-xs text-[#64748B]">Required</p><p className="text-2xl font-bold">{minThreshold}%</p></div>
        <div className="card-surface p-4"><p className="text-xs text-[#64748B]">Conducted</p><p className="text-2xl font-bold">{total}</p></div>
        <div className="card-surface p-4"><p className="text-xs text-[#059669]">Attended</p><p className="text-2xl font-bold text-[#059669]">{attended}</p></div>
        <div className="card-surface p-4"><p className="text-xs text-[#DC2626]">Missed</p><p className="text-2xl font-bold text-[#DC2626]">{Number(stat.absent_count)}</p></div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5 space-y-3">
          <h2 className="text-base font-semibold">Recovery &amp; Safe Absence Plan</h2>
          {pct < minThreshold ? (
            <div className="space-y-2 text-sm">
              <p className="text-[#DC2626] font-medium">
                Attend the next <strong>{calc.minConsecutiveNeeded ?? 'N/A'}</strong> consecutive {stat.subject_name} lectures to reach {minThreshold}%.
              </p>
              {recoveryDates.length > 0 && (
                <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                  Projected target recovery date based on weekly timetable:{' '}
                  <strong>{formatDateDisplay(recoveryDates[recoveryDates.length - 1])}</strong>
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-[#059669] font-medium">
              Maximum consecutive absences allowed while staying above {minThreshold}%:{' '}
              <strong>{calc.maxConsecutiveCanMiss ?? 'Unlimited'}</strong> lecture(s).
            </p>
          )}

          <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
            <p className="text-xs font-semibold mb-2 flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5 text-[#4F46E5]" /> Weekly Scheduled Slots
            </p>
            {timetable.length === 0 ? (
              <p className="text-xs text-[#64748B]">No timetable slots scheduled.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {timetable.map((t) => (
                  <span key={t.id} className="px-2.5 py-1 rounded-lg elevated-surface text-xs">
                    {DAY_NAMES[t.day_of_week]} &middot; {formatTime12h(t.time_slot?.start_time)} (Rm {t.room_number})
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card-surface p-5 space-y-3">
          <h2 className="text-base font-semibold">Monthly Attendance Trend</h2>
          {monthlyTrend.length === 0 ? (
            <div className="h-44 flex items-center justify-center text-xs text-[#64748B]">No trend data yet.</div>
          ) : (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={monthlyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="percentage" stroke="#4F46E5" fill="#818CF8" fillOpacity={0.2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
          <h2 className="text-base font-semibold">Subject Lecture History</h2>
        </div>
        {records.length === 0 ? (
          <div className="p-6 text-sm text-[#64748B]">No lectures recorded for this subject yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {records.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3">{formatDateDisplay(r.session?.session_date ?? '')}</td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{formatTime12h(r.session?.time_slot?.start_time)}</td>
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
