import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Calculator, CheckCircle2, Info } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { attendifyQueryClient } from '../../lib/queryClient';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { calculateSmartRecovery } from '../../utils/attendance';
import type { LatePolicy, StudentSubjectStat } from '../../types/database';

export function StudentCalculatorPage() {
  const { student, settings } = useAuth();
  const location = useLocation();
  const initialSubId = (location.state as { subjectId?: string } | null)?.subjectId ?? 'overall';

  const [selectedScope, setSelectedScope] = useState<string>(initialSubId);

  const [attended, setAttended] = useState<number>(0);
  const [totalConducted, setTotalConducted] = useState<number>(0);
  const [lateCount, setLateCount] = useState<number>(0);
  const [targetPercentage, setTargetPercentage] = useState<number>(settings?.min_attendance_percentage ?? 75);
  const [futureAttended, setFutureAttended] = useState<number>(0);
  const [futureMissed, setFutureMissed] = useState<number>(0);
  const [remainingLecturesInput, setRemainingLecturesInput] = useState<string>('');
  const [latePolicy, setLatePolicy] = useState<LatePolicy>(settings?.late_policy ?? 'count_as_present');
  const [includeApprovedLeave, setIncludeApprovedLeave] = useState<boolean>(false);
  const [approvedLeaveCount, setApprovedLeaveCount] = useState<number>(0);

  const { data: stats = [] } = useQuery<StudentSubjectStat[]>(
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

  useEffect(() => {
    if (selectedScope === 'custom') return;
    if (selectedScope === 'overall') {
      const total = stats.reduce((s, r) => s + Number(r.total_conducted), 0);
      const presentPlusLate = stats.reduce((s, r) => s + Number(r.present_count) + Number(r.late_count), 0);
      const late = stats.reduce((s, r) => s + Number(r.late_count), 0);
      const plannedTotal =
        stats.length > 0 && stats.every((r) => r.total_planned_lectures !== null)
          ? stats.reduce((s, r) => s + (r.total_planned_lectures ?? 0), 0)
          : null;
      setTotalConducted(total);
      setAttended(presentPlusLate);
      setLateCount(late);
      setRemainingLecturesInput(plannedTotal !== null && plannedTotal >= total ? String(plannedTotal - total) : '');
    } else {
      const sub = stats.find((s) => s.subject_id === selectedScope);
      if (sub) {
        const total = Number(sub.total_conducted);
        setTotalConducted(total);
        setAttended(Number(sub.present_count) + Number(sub.late_count));
        setLateCount(Number(sub.late_count));
        setRemainingLecturesInput(
          sub.total_planned_lectures !== null && sub.total_planned_lectures >= total
            ? String(sub.total_planned_lectures - total)
            : ''
        );
      }
    }
  }, [selectedScope, stats]);

  const parsedRemaining = remainingLecturesInput.trim() === '' ? null : Number(remainingLecturesInput);

  const result = useMemo(
    () =>
      calculateSmartRecovery({
        attended,
        totalConducted,
        targetPercentage,
        futureAttended,
        futureMissed,
        remainingLectures: parsedRemaining,
        lateCount,
        latePolicy,
        approvedLeaveCount,
        includeApprovedLeave,
      }),
    [
      attended,
      totalConducted,
      targetPercentage,
      futureAttended,
      futureMissed,
      parsedRemaining,
      lateCount,
      latePolicy,
      approvedLeaveCount,
      includeApprovedLeave,
    ]
  );

  const chartData = useMemo(
    () => [
      { label: 'Current', value: result.currentPercentage, fill: '#64748B' },
      { label: 'Projected', value: result.projectedPercentage, fill: '#4F46E5' },
      { label: 'Target', value: result.targetPercentage, fill: '#059669' },
    ],
    [result.currentPercentage, result.projectedPercentage, result.targetPercentage]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold flex items-center gap-2">
          <Calculator className="w-6 h-6 text-[#4F46E5]" />
          Advanced Attendance Predictor
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Simulate future attendance, test quick scenarios, and verify exact recovery requirements.
        </p>
      </div>

      {/* Quick Scenario Pills */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setFutureAttended(5);
            setFutureMissed(0);
          }}
          className="btn-secondary text-xs px-3 py-1.5 min-h-[36px]"
        >
          Attend next 5 lectures
        </button>
        <button
          type="button"
          onClick={() => {
            setFutureAttended(10);
            setFutureMissed(0);
          }}
          className="btn-secondary text-xs px-3 py-1.5 min-h-[36px]"
        >
          Attend next 10 lectures
        </button>
        <button
          type="button"
          onClick={() => {
            setFutureAttended(0);
            setFutureMissed(1);
          }}
          className="btn-secondary text-xs px-3 py-1.5 min-h-[36px]"
        >
          Miss next lecture
        </button>
        {[75, 80, 85, 90].map((pct) => (
          <button
            key={pct}
            type="button"
            onClick={() => setTargetPercentage(pct)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              targetPercentage === pct
                ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                : 'bg-white dark:bg-[#18181B] border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
            }`}
          >
            Reach {pct}%
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Controls */}
        <div className="lg:col-span-2 card-surface p-5 sm:p-6 space-y-5">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Data Source</label>
            <select value={selectedScope} onChange={(e) => setSelectedScope(e.target.value)} className="input-field">
              <option value="overall">Overall Attendance (Live Database)</option>
              {stats.map((s) => (
                <option key={s.subject_id} value={s.subject_id}>
                  {s.subject_code} — {s.subject_name} ({s.effective_attended}/{s.total_conducted})
                </option>
              ))}
              <option value="custom">Custom Manual Simulation</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Total Lectures Conducted (T)</label>
              <input
                type="number"
                min={0}
                value={totalConducted}
                onChange={(e) => {
                  setSelectedScope('custom');
                  setTotalConducted(Number(e.target.value));
                }}
                className="input-field tabular-metrics"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Lectures Attended (A)</label>
              <input
                type="number"
                min={0}
                value={attended}
                onChange={(e) => {
                  setSelectedScope('custom');
                  setAttended(Number(e.target.value));
                }}
                className="input-field tabular-metrics"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Target Percentage (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={targetPercentage}
                onChange={(e) => setTargetPercentage(Number(e.target.value))}
                className="input-field tabular-metrics"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Future Lectures to Attend</label>
              <input
                type="number"
                min={0}
                value={futureAttended}
                onChange={(e) => setFutureAttended(Number(e.target.value))}
                className="input-field tabular-metrics"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Future Lectures to Miss</label>
              <input
                type="number"
                min={0}
                value={futureMissed}
                onChange={(e) => setFutureMissed(Number(e.target.value))}
                className="input-field tabular-metrics"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Remaining Scheduled (Optional)</label>
              <input
                type="number"
                min={0}
                value={remainingLecturesInput}
                onChange={(e) => setRemainingLecturesInput(e.target.value)}
                placeholder="Unknown if not configured"
                className="input-field tabular-metrics"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Late Count</label>
              <input
                type="number"
                min={0}
                value={lateCount}
                onChange={(e) => setLateCount(Number(e.target.value))}
                className="input-field tabular-metrics"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Late Attendance Policy</label>
              <select value={latePolicy} onChange={(e) => setLatePolicy(e.target.value as LatePolicy)} className="input-field">
                <option value="count_as_present">Full Present (1.0)</option>
                <option value="count_as_half">Half Credit (0.5)</option>
                <option value="count_as_absent">Absent (0.0)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Approved Leave Credit</label>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeApprovedLeave}
                  onChange={(e) => setIncludeApprovedLeave(e.target.checked)}
                  className="w-4 h-4 accent-[#4F46E5]"
                />
                <input
                  type="number"
                  min={0}
                  disabled={!includeApprovedLeave}
                  value={approvedLeaveCount}
                  onChange={(e) => setApprovedLeaveCount(Number(e.target.value))}
                  className="input-field tabular-metrics"
                />
              </div>
            </div>
          </div>

          {/* Interactive Projection Chart */}
          {result.isValid && (
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
              <p className="text-xs font-semibold text-[#64748B] mb-3">Attendance Projection Comparison (%)</p>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {chartData.map((entry) => (
                        <Cell key={entry.label} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>

        {/* Prediction Summary */}
        <div className="card-surface p-6 space-y-5">
          <h2 className="text-base font-semibold">Prediction Summary</h2>

          {!result.isValid ? (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-[#DC2626] dark:text-red-300 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{result.validationError}</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 tabular-metrics">
                <div className="p-3.5 rounded-xl elevated-surface">
                  <p className="text-xs text-[#64748B]">Current</p>
                  <p className="text-2xl font-bold">{result.currentPercentage}%</p>
                  <p className="text-[11px] text-[#64748B]">
                    {result.effectiveAttended} / {result.totalConducted}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50">
                  <p className="text-xs text-[#4F46E5] dark:text-[#818CF8]">Projected</p>
                  <p className="text-2xl font-bold text-[#4F46E5] dark:text-[#818CF8]">{result.projectedPercentage}%</p>
                  <p className="text-[11px] text-[#64748B]">
                    {result.projectedAttended} / {result.projectedTotal}
                  </p>
                </div>
              </div>

              <div className="space-y-3 text-sm tabular-metrics">
                <div className="p-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46]">
                  <p className="text-xs text-[#64748B]">Lectures Required for {result.targetPercentage}%</p>
                  <p className="mt-1 text-xl font-bold">
                    {result.minConsecutiveNeeded === null
                      ? 'Impossible (100% unreachable)'
                      : `${result.minConsecutiveNeeded} lecture(s)`}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46]">
                  <p className="text-xs text-[#64748B]">Max Safe Consecutive Absences</p>
                  <p className="mt-1 text-xl font-bold text-[#059669]">
                    {result.maxConsecutiveCanMiss === null ? 'Unlimited' : `${result.maxConsecutiveCanMiss} lecture(s)`}
                  </p>
                </div>

                {result.remainingAnalysis && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                      result.remainingAnalysis.isTargetAchievable
                        ? 'bg-emerald-50/70 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800'
                        : 'bg-red-50/70 border-red-200 dark:bg-red-950/30 dark:border-red-800'
                    }`}
                  >
                    <p className="font-semibold flex items-center gap-1.5">
                      {result.remainingAnalysis.isTargetAchievable ? (
                        <CheckCircle2 className="w-4 h-4 text-[#059669]" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-[#DC2626]" />
                      )}
                      {result.remainingAnalysis.isTargetAchievable
                        ? 'Target Achievable Within Remaining Lectures'
                        : 'Target Unachievable Within Remaining Lectures'}
                    </p>
                    <p>Remaining lectures: {result.remainingAnalysis.remainingLectures}</p>
                    <p>Max achievable attendance: {result.remainingAnalysis.maxAchievablePercentage}%</p>
                    <p>Minimum must attend: {result.remainingAnalysis.minLecturesMustAttend}</p>
                    <p>Maximum may miss: {result.remainingAnalysis.maxLecturesCanMiss}</p>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
                <p className="text-xs font-semibold flex items-center gap-1.5 mb-2">
                  <Info className="w-3.5 h-3.5 text-[#4F46E5]" />
                  Assumptions Used
                </p>
                <ul className="space-y-1 text-[11px] text-[#64748B] dark:text-[#A1A1AA] list-disc pl-4">
                  {result.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
