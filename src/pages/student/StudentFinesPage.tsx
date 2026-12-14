import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, CreditCard, Info, ShieldAlert } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { calculateFineFromPolicy } from '../../utils/intelligence';
import { formatDateDisplay } from '../../utils/attendance';
import type { FineAssessment, FinePayment, FinePolicy, StudentSubjectStat } from '../../types/database';

export function StudentFinesPage() {
  const { student, settings } = useAuth();
  const { showToast } = useToast();
  const [stats, setStats] = useState<StudentSubjectStat[]>([]);
  const [policies, setPolicies] = useState<FinePolicy[]>([]);
  const [assessments, setAssessments] = useState<FineAssessment[]>([]);
  const [payments, setPayments] = useState<FinePayment[]>([]);
  const [loading, setLoading] = useState(true);

  const [disputeTarget, setDisputeTarget] = useState<FineAssessment | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  const reqPct = Number(settings?.min_attendance_percentage ?? 75);

  const load = useCallback(async () => {
    if (!student) return;
    setLoading(true);
    const [stRes, polRes, assRes, payRes] = await Promise.all([
      supabase.rpc('get_student_subject_stats', { p_student_id: student.id }),
      supabase.from('fine_policies').select('*').eq('is_active', true),
      supabase.from('fine_assessments').select('*, subject:subjects(code, name), policy:fine_policies(name)').eq('student_id', student.id).order('created_at', { ascending: false }),
      supabase.from('fine_payments').select('*').eq('student_id', student.id).order('paid_at', { ascending: false }),
    ]);

    if (stRes.data) setStats(stRes.data as StudentSubjectStat[]);
    if (polRes.data) setPolicies(polRes.data as FinePolicy[]);
    if (assRes.data) setAssessments(assRes.data as FineAssessment[]);
    if (payRes.data) setPayments(payRes.data as FinePayment[]);
    setLoading(false);
  }, [student]);

  useEffect(() => {
    void load();
  }, [load]);

  const activePolicy = policies[0] ?? null;

  const estimatedBySubject = useMemo(() => {
    return stats.map((sub) => {
      const calc = calculateFineFromPolicy({
        attended: Number(sub.effective_attended),
        totalConducted: Number(sub.total_conducted),
        requiredPercentage: reqPct,
        policy: activePolicy,
      });
      return { sub, calc };
    });
  }, [stats, reqPct, activePolicy]);

  const totalEstimated = useMemo(() => {
    if (!activePolicy) return 0;
    if (activePolicy.calculation_method === 'slab' || activePolicy.calculation_method === 'per_percentage_below') {
      const totalAtt = stats.reduce((s, r) => s + Number(r.effective_attended), 0);
      const totalCond = stats.reduce((s, r) => s + Number(r.total_conducted), 0);
      return calculateFineFromPolicy({
        attended: totalAtt,
        totalConducted: totalCond,
        requiredPercentage: reqPct,
        policy: activePolicy,
      }).estimatedFine;
    }
    const sum = estimatedBySubject.reduce((s, item) => s + item.calc.estimatedFine, 0);
    return activePolicy.max_fine_limit ? Math.min(sum, Number(activePolicy.max_fine_limit)) : sum;
  }, [activePolicy, stats, estimatedBySubject, reqPct]);

  const officialTotals = useMemo(() => {
    const approved = assessments.filter((a) => ['approved', 'partially_paid', 'paid', 'disputed'].includes(a.status));
    const assessed = approved.reduce((s, a) => s + Number(a.assessed_amount), 0);
    const waived = approved.reduce((s, a) => s + Number(a.waived_amount), 0);
    const paid = approved.reduce((s, a) => s + Number(a.paid_amount), 0);
    const outstanding = Math.max(0, assessed - waived - paid);
    return { assessed, waived, paid, outstanding };
  }, [assessments]);

  const handleDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeTarget || disputeReason.trim().length < 5) {
      showToast('Provide a detailed dispute reason', { variant: 'warning' });
      return;
    }
    setSubmittingDispute(true);
    const { error } = await supabase
      .from('fine_assessments')
      .update({ status: 'disputed', dispute_reason: disputeReason.trim() })
      .eq('id', disputeTarget.id);
    setSubmittingDispute(false);
    if (error) {
      showToast('Failed to submit dispute', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Fine assessment disputed for review', { variant: 'success' });
    setDisputeTarget(null);
    setDisputeReason('');
    void load();
  };

  if (settings?.enable_fine_module === false) {
    return (
      <EmptyState
        title="Fine Module Disabled"
        description="Your institution does not have attendance shortage fines enabled."
        action={<Link to="/student/dashboard" className="btn-primary">Back to Dashboard</Link>}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold flex items-center gap-2">
          <CreditCard className="w-6 h-6 text-[#4F46E5]" />
          Intelligent Fine Calculator &amp; Official Dues
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
          Live shortage fine estimation separated clearly from officially approved institutional assessments.
        </p>
      </div>

      {/* Policy Disclaimer */}
      <div className="card-surface p-4 border-l-4 border-l-[#4F46E5] flex items-start gap-3 text-xs">
        <Info className="w-4 h-4 text-[#4F46E5] shrink-0 mt-0.5" />
        <div>
          {activePolicy ? (
            <p>
              Active Policy: <strong>{activePolicy.name}</strong> (Method:{' '}
              <span className="font-mono">{activePolicy.calculation_method}</span> &middot; Grace:{' '}
              {activePolicy.grace_percentage}%). Estimated values are projections only; official dues apply only after administrator approval.
            </p>
          ) : (
            <p>No approved institutional fine policy is currently active. Fines are never imposed automatically without an approved policy.</p>
          )}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 tabular-metrics">
            <div className="card-surface p-4">
              <p className="text-xs text-[#64748B]">Estimated (Projected)</p>
              <p className="mt-1 text-2xl font-bold text-[#D97706]">₹{totalEstimated.toFixed(2)}</p>
            </div>
            <div className="card-surface p-4">
              <p className="text-xs text-[#64748B]">Officially Assessed</p>
              <p className="mt-1 text-2xl font-bold">₹{officialTotals.assessed.toFixed(2)}</p>
            </div>
            <div className="card-surface p-4">
              <p className="text-xs text-[#059669]">Waived / Concession</p>
              <p className="mt-1 text-2xl font-bold text-[#059669]">₹{officialTotals.waived.toFixed(2)}</p>
            </div>
            <div className="card-surface p-4">
              <p className="text-xs text-[#059669]">Paid Amount</p>
              <p className="mt-1 text-2xl font-bold text-[#059669]">₹{officialTotals.paid.toFixed(2)}</p>
            </div>
            <div className="card-surface p-4 col-span-2 lg:col-span-1">
              <p className="text-xs text-[#DC2626]">Outstanding Balance</p>
              <p className="mt-1 text-2xl font-bold text-[#DC2626]">₹{officialTotals.outstanding.toFixed(2)}</p>
            </div>
          </div>

          {/* Subject-wise Estimated Fine Breakdown */}
          <div className="card-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
              <h2 className="text-base font-semibold">Subject-wise Estimated Shortage &amp; Fine Breakdown</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                  <tr>
                    <th className="px-5 py-3">Subject</th>
                    <th className="px-5 py-3">Required / Actual</th>
                    <th className="px-5 py-3">Shortage</th>
                    <th className="px-5 py-3">Breakdown</th>
                    <th className="px-5 py-3 text-right">Estimated Fine</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] tabular-metrics">
                  {estimatedBySubject.map(({ sub, calc }) => (
                    <tr key={sub.subject_id}>
                      <td className="px-5 py-3 font-medium">{sub.subject_code} — {sub.subject_name}</td>
                      <td className="px-5 py-3">{reqPct}% / <strong>{calc.actualPercentage}%</strong></td>
                      <td className="px-5 py-3 text-xs">
                        {calc.attendanceShortagePct > 0
                          ? `${calc.attendanceShortagePct}% (${calc.lectureShortage} lec)`
                          : 'None'}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#64748B]">{calc.breakdown}</td>
                      <td className="px-5 py-3 text-right font-bold">₹{calc.estimatedFine.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Official Assessments & Dispute */}
          <div className="card-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
              <h2 className="text-base font-semibold">Officially Assessed Fines</h2>
            </div>
            {assessments.length === 0 ? (
              <div className="p-6 text-sm text-[#64748B] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#059669]" /> No official fine assessments issued.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                    <tr>
                      <th className="px-5 py-3">Scope</th>
                      <th className="px-5 py-3">Assessed</th>
                      <th className="px-5 py-3">Waived</th>
                      <th className="px-5 py-3">Paid</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Dispute</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] tabular-metrics">
                    {assessments.map((a) => (
                      <tr key={a.id}>
                        <td className="px-5 py-3">
                          <p className="font-medium">{a.subject ? `${a.subject.code} — ${a.subject.name}` : 'Overall Attendance'}</p>
                          <p className="text-xs text-[#64748B]">{a.actual_percentage}% vs {a.required_percentage}%</p>
                        </td>
                        <td className="px-5 py-3 font-semibold">₹{Number(a.assessed_amount).toFixed(2)}</td>
                        <td className="px-5 py-3 text-[#059669]">₹{Number(a.waived_amount).toFixed(2)}</td>
                        <td className="px-5 py-3">₹{Number(a.paid_amount).toFixed(2)}</td>
                        <td className="px-5 py-3"><StatusBadge status={a.status} /></td>
                        <td className="px-5 py-3 text-right">
                          {(a.status === 'approved' || a.status === 'partially_paid') && (
                            <button
                              type="button"
                              onClick={() => setDisputeTarget(a)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC2626] hover:underline"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" /> Dispute
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Payment & Waiver History */}
          {payments.length > 0 && (
            <div className="card-surface overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
                <h2 className="text-base font-semibold">Payment &amp; Receipt History</h2>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {payments.map((p) => (
                  <div key={p.id} className="p-4 flex items-center justify-between text-sm">
                    <div>
                      <p className="font-mono font-semibold text-xs">{p.receipt_number}</p>
                      <p className="text-xs text-[#64748B]">{formatDateDisplay(p.paid_at)} &middot; {p.payment_method.replace('_', ' ')}</p>
                    </div>
                    <span className="font-bold text-[#059669] tabular-metrics">₹{Number(p.amount).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <Modal isOpen={Boolean(disputeTarget)} onClose={() => setDisputeTarget(null)} title="Dispute Fine Assessment">
        <form onSubmit={handleDispute} className="space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 text-xs text-[#D97706] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Explain why this fine assessment is inaccurate (e.g., pending medical leave or attendance correction).</span>
          </div>
          <textarea
            required
            minLength={5}
            rows={3}
            value={disputeReason}
            onChange={(e) => setDisputeReason(e.target.value)}
            placeholder="Reason for disputing fine..."
            className="input-field"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDisputeTarget(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={submittingDispute} className="btn-primary">
              {submittingDispute ? 'Submitting...' : 'Submit Dispute'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
