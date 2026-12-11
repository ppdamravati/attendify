import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { CardSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { calculateSmartRecovery, getAttendanceStatus } from '../../utils/attendance';
import type { StudentSubjectStat } from '../../types/database';

export function StudentSubjectsPage() {
  const { student, settings } = useAuth();
  const [stats, setStats] = useState<StudentSubjectStat[]>([]);
  const [loading, setLoading] = useState(true);

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const warningThreshold = settings?.warning_threshold_percentage ?? 80;

  useEffect(() => {
    if (!student) return;
    supabase
      .rpc('get_student_subject_stats', { p_student_id: student.id })
      .then(({ data }) => {
        if (data) setStats(data as StudentSubjectStat[]);
        setLoading(false);
      });
  }, [student]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Subject-wise Attendance</h1>
          <p className="text-sm text-[#64748B]">
            Institutional minimum threshold: <strong>{minThreshold}%</strong> (Warning below {warningThreshold}%).
          </p>
        </div>
        <Link to="/student/calculator" className="btn-primary">
          Open Smart Calculator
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
            const status = getAttendanceStatus(pct, minThreshold, warningThreshold, total);
            const calc = calculateSmartRecovery({
              attended,
              totalConducted: total,
              targetPercentage: minThreshold,
              latePolicy: 'count_as_present', // already adjusted by RPC
            });

            return (
              <div key={sub.subject_id} className="card-surface p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-xs font-bold text-[#4F46E5]">{sub.subject_code}</span>
                    <h2 className="text-lg font-bold">{sub.subject_name}</h2>
                    <p className="text-xs text-[#64748B]">Faculty: {sub.teacher_name}</p>
                  </div>
                  <StatusBadge status={status === 'no-data' ? 'pending' : status} label={status === 'no-data' ? 'No Lectures' : status} />
                </div>

                <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl">
                  <div>
                    <p className="text-[11px] text-[#64748B]">Conducted</p>
                    <p className="text-base font-bold">{total}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#10B981]">Attended</p>
                    <p className="text-base font-bold text-[#10B981]">{attended}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#EF4444]">Missed</p>
                    <p className="text-base font-bold text-[#EF4444]">{Number(sub.absent_count)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#64748B]">Current</p>
                    <p className="text-base font-bold">{total > 0 ? `${pct}%` : '--'}</p>
                  </div>
                </div>

                <div className="text-xs space-y-1 text-[#64748B] dark:text-slate-300">
                  {total === 0 ? (
                    <p>No lectures have been conducted in this subject yet.</p>
                  ) : pct < minThreshold ? (
                    <p className="text-[#EF4444] font-medium">
                      Attend <strong>{calc.minConsecutiveNeeded ?? 'N/A'}</strong> consecutive lecture(s) to reach{' '}
                      {minThreshold}%.
                    </p>
                  ) : (
                    <p className="text-[#10B981] font-medium">
                      You can safely miss up to <strong>{calc.maxConsecutiveCanMiss ?? 'unlimited'}</strong> lecture(s)
                      while staying above {minThreshold}%.
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[#E2E8F0] dark:border-slate-800 text-xs">
                  <Link to="/student/history" className="font-semibold text-[#4F46E5] hover:underline">
                    View Lecture History
                  </Link>
                  <Link
                    to="/student/calculator"
                    state={{ subjectId: sub.subject_id }}
                    className="font-semibold text-[#64748B] hover:text-[#0F172A]"
                  >
                    Simulate Future &rarr;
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
