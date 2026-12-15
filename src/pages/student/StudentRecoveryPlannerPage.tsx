import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarCheck, CheckCircle2, TrendingUp } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { attendifyQueryClient } from '../../lib/queryClient';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { CardSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  calculateSmartRecovery,
  formatDateDisplay,
  formatTime12h,
  projectRecoveryDates,
} from '../../utils/attendance';
import type { StudentSubjectStat, TimetableEntry } from '../../types/database';

const DAY_LABELS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function StudentRecoveryPlannerPage() {
  const { student, settings } = useAuth();

  const minThreshold = settings?.min_attendance_percentage ?? 75;

  const { data: stats = [], isLoading: loadingStats } = useQuery<StudentSubjectStat[]>(
    {
      queryKey: ['student', 'subjects', student?.id ?? 'anon'],
      enabled: Boolean(student?.id),
      staleTime: 60_000,
      queryFn: async () => {
        const res = await apiRequest<{ subjects: StudentSubjectStat[] }>('/api/dashboard/student/subjects', { method: 'GET' });
        if (res.ok && res.data) return res.data.subjects;
        const { data } = await supabase.rpc('get_student_subject_stats', { p_student_id: student!.id });
        return (data as StudentSubjectStat[] | null) ?? [];
      },
    },
    attendifyQueryClient
  );

  const { data: ttData, isLoading: loadingTt } = useQuery<{ entries: TimetableEntry[] }>(
    {
      queryKey: ['dashboard', 'timetable', 'student', student?.division_id ?? 'none'],
      enabled: Boolean(student?.division_id),
      staleTime: 300_000,
      queryFn: async () => {
        const res = await apiRequest<{ entries: TimetableEntry[] }>('/api/dashboard/timetable', { method: 'GET' });
        if (res.ok && res.data) return { entries: res.data.entries };
        const { data } = await supabase
          .from('timetable_entries')
          .select('*, time_slot:time_slots(*)')
          .eq('division_id', student!.division_id)
          .neq('status', 'cancelled');
        return { entries: (data as TimetableEntry[] | null) ?? [] };
      },
    },
    attendifyQueryClient
  );

  const timetable = useMemo(() => (ttData?.entries ?? []).filter((e) => e.status !== 'cancelled'), [ttData?.entries]);
  const loading = loadingStats || loadingTt;

  const affected = stats.filter(
    (s) => Number(s.total_conducted) > 0 && Number(s.percentage) < minThreshold
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <TrendingUp className="w-6 h-6 text-[#4F46E5]" />
            Smart Attendance Recovery Planner
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Deterministic action plans for every subject currently below the {minThreshold}% institutional requirement.
          </p>
        </div>
        <Link to="/student/calculator" className="btn-secondary">
          Open Custom Predictor
        </Link>
      </div>

      {loading ? (
        <CardSkeleton count={3} />
      ) : affected.length === 0 ? (
        <EmptyState
          title="All Subjects Meet Requirement"
          description={`None of your conducted subjects are currently below ${minThreshold}%. Keep up your regular attendance!`}
          icon={<CheckCircle2 className="w-6 h-6 text-[#059669]" />}
          action={
            <Link to="/student/subjects" className="btn-primary">
              View Subject Standings
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          {affected.map((sub) => {
            const total = Number(sub.total_conducted);
            const attended = Number(sub.effective_attended);
            const remaining =
              sub.total_planned_lectures !== null && sub.total_planned_lectures >= total
                ? sub.total_planned_lectures - total
                : null;

            const calc = calculateSmartRecovery({
              attended,
              totalConducted: total,
              targetPercentage: minThreshold,
              remainingLectures: remaining,
              latePolicy: 'count_as_present',
            });

            const subjectSlots = timetable.filter((t) => t.subject_id === sub.subject_id);
            const recoveryDates =
              calc.minConsecutiveNeeded && calc.minConsecutiveNeeded > 0
                ? projectRecoveryDates(calc.minConsecutiveNeeded, sub.subject_id, timetable)
                : [];

            return (
              <div key={sub.subject_id} className="card-surface p-6 space-y-4 border-l-4 border-l-[#DC2626]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#4F46E5]">{sub.subject_code}</span>
                      <StatusBadge status="shortage" label={`${sub.percentage}%`} />
                    </div>
                    <h2 className="text-lg font-bold mt-1">{sub.subject_name}</h2>
                  </div>
                  <Link to={`/student/subjects/${sub.subject_id}`} className="btn-secondary text-xs">
                    Subject Details
                  </Link>
                </div>

                <div className="p-4 rounded-xl elevated-surface space-y-2 text-sm">
                  <p className="font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                    {sub.subject_name} attendance is currently {sub.percentage}% ({attended}/{total}).
                  </p>
                  <p className="text-[#0F172A] dark:text-[#FAFAFA]">
                    Attend the next <strong>{calc.minConsecutiveNeeded ?? 'N/A'}</strong> {sub.subject_name} lectures
                    consecutively to reach <strong>{minThreshold}%</strong>, assuming all lectures count equally.
                  </p>
                  {calc.remainingAnalysis && (
                    <p
                      className={`text-xs font-semibold ${
                        calc.remainingAnalysis.isTargetAchievable ? 'text-[#059669]' : 'text-[#DC2626]'
                      }`}
                    >
                      {calc.remainingAnalysis.isTargetAchievable
                        ? `Target achievable within ${calc.remainingAnalysis.remainingLectures} remaining planned lectures (max achievable: ${calc.remainingAnalysis.maxAchievablePercentage}%).`
                        : `Warning: Maximum achievable attendance with ${calc.remainingAnalysis.remainingLectures} remaining planned lectures is ${calc.remainingAnalysis.maxAchievablePercentage}%.`}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <p className="font-semibold text-[#64748B] mb-2">Upcoming Weekly Schedule</p>
                    {subjectSlots.length === 0 ? (
                      <p className="text-[#64748B]">No timetable slots configured for this subject.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {subjectSlots.map((slot) => (
                          <span key={slot.id} className="px-2.5 py-1 rounded-md elevated-surface">
                            {DAY_LABELS[slot.day_of_week]} &middot; {formatTime12h(slot.time_slot?.start_time)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-[#64748B] mb-2 flex items-center gap-1.5">
                      <CalendarCheck className="w-3.5 h-3.5 text-[#059669]" />
                      Projected Target Recovery Date
                    </p>
                    {recoveryDates.length > 0 ? (
                      <p className="text-sm font-bold text-[#059669]">
                        {formatDateDisplay(recoveryDates[recoveryDates.length - 1])} ({recoveryDates.length} upcoming slots)
                      </p>
                    ) : (
                      <p className="text-[#64748B]">
                        Timetable slots unavailable; projection depends on upcoming scheduled lectures.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
