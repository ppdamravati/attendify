import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CreditCard,
  DatabaseBackup,
  Download,
  IndianRupee,
  Megaphone,
  Plus,
  Receipt,
  ShieldCheck,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { LeaveWorkflowCardDetails, computeInclusiveLeaveDays } from '../../components/shared/LeaveWorkflowCard';
import { calculateFineFromPolicy } from '../../utils/intelligence';
import { exportToExcel } from '../../utils/export';
import type {
  AcademicYear,
  Announcement,
  BackupLog,
  Course,
  Department,
  Division,
  FineAssessment,
  FineMethod,
  FinePayment,
  FinePolicy,
  FineSlab,
  HodDepartmentLink,
  LeaveApplication,
  ParentStudentLink,
  Profile,
  Semester,
  Student,
} from '../../types/database';

/* ============================================================================
 * 1. ADMIN FINE MANAGEMENT SYSTEM
 * ============================================================================ */

export function AdminFinesPage() {
  const { user, settings } = useAuth();
  const { showToast } = useToast();

  const [policies, setPolicies] = useState<FinePolicy[]>([]);
  const [assessments, setAssessments] = useState<FineAssessment[]>([]);
  const [payments, setPayments] = useState<FinePayment[]>([]);
  const [loading, setLoading] = useState(true);

  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [policyForm, setPolicyForm] = useState({
    name: 'Standard Shortage Policy',
    calculation_method: 'slab' as FineMethod,
    amount_per_unit: 50,
    max_fine_limit: 2000,
    grace_percentage: 0,
    slabsText: '70-75:100\n65-70:250\n60-65:500\n0-60:1000',
    is_active: true,
  });

  const [payTarget, setPayTarget] = useState<FineAssessment | null>(null);
  const [payForm, setPayForm] = useState({
    amount: 0,
    method: 'manual_cash' as 'manual_cash' | 'manual_upi' | 'manual_bank',
    notes: '',
  });

  const [waiveTarget, setWaiveTarget] = useState<FineAssessment | null>(null);
  const [waiveForm, setWaiveForm] = useState({ amount: 0, reason: '' });
  const [receiptModal, setReceiptModal] = useState<FinePayment | null>(null);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [pRes, aRes, payRes] = await Promise.all([
      supabase.from('fine_policies').select('*').order('created_at', { ascending: false }),
      supabase
        .from('fine_assessments')
        .select('*, student:students(full_name, roll_number, prn_number), subject:subjects(code, name), policy:fine_policies(name)')
        .order('created_at', { ascending: false }),
      supabase
        .from('fine_payments')
        .select('*, student:students(full_name, roll_number)')
        .order('paid_at', { ascending: false })
        .limit(40),
    ]);
    if (pRes.data) setPolicies(pRes.data as FinePolicy[]);
    if (aRes.data) setAssessments(aRes.data as FineAssessment[]);
    if (payRes.data) setPayments(payRes.data as FinePayment[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const parseSlabs = (raw: string): FineSlab[] =>
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [rangePart, amtPart] = line.split(':');
        const [minStr, maxStr] = (rangePart ?? '').split('-');
        return {
          min_pct: Number(minStr ?? 0),
          max_pct: Number(maxStr ?? 75),
          amount: Number(amtPart ?? 0),
        };
      })
      .filter((s) => !Number.isNaN(s.min_pct) && !Number.isNaN(s.max_pct) && !Number.isNaN(s.amount));

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const slabs = policyForm.calculation_method === 'slab' ? parseSlabs(policyForm.slabsText) : [];
    if (policyForm.is_active) {
      await supabase.from('fine_policies').update({ is_active: false }).eq('is_active', true);
    }
    const { error } = await supabase.from('fine_policies').insert({
      name: policyForm.name.trim(),
      calculation_method: policyForm.calculation_method,
      amount_per_unit: Number(policyForm.amount_per_unit),
      slabs,
      max_fine_limit: policyForm.max_fine_limit > 0 ? Number(policyForm.max_fine_limit) : null,
      grace_percentage: Number(policyForm.grace_percentage),
      is_active: policyForm.is_active,
      approved_by: user?.id ?? null,
      approved_at: new Date().toISOString(),
    });
    if (error) {
      showToast('Failed to save fine policy', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Fine policy created and approved', { variant: 'success' });
    setPolicyModalOpen(false);
    void load();
  };

  const handleGenerateShortageAssessments = async () => {
    const activePolicy = policies.find((p) => p.is_active);
    if (!activePolicy) {
      showToast('No active fine policy', { message: 'Create and activate a fine policy first.', variant: 'warning' });
      return;
    }
    setGenerating(true);

    const [{ data: studentsData }, { data: recData }] = await Promise.all([
      supabase.from('students').select('id').eq('is_active', true),
      supabase.from('attendance_records').select('student_id, status'),
    ]);

    const reqPct = settings?.min_attendance_percentage ?? 75;
    const byStudent = new Map<string, { attended: number; total: number }>();
    ((recData as Array<{ student_id: string; status: string }> | null) ?? []).forEach((r) => {
      const cur = byStudent.get(r.student_id) ?? { attended: 0, total: 0 };
      cur.total += 1;
      if (r.status === 'present' || r.status === 'late' || r.status === 'approved_leave') {
        cur.attended += 1;
      }
      byStudent.set(r.student_id, cur);
    });

    const rowsToInsert: Array<Record<string, unknown>> = [];
    ((studentsData as Array<{ id: string }> | null) ?? []).forEach((st) => {
      const counts = byStudent.get(st.id);
      if (!counts || counts.total === 0) return;
      const calc = calculateFineFromPolicy({
        attended: counts.attended,
        totalConducted: counts.total,
        requiredPercentage: reqPct,
        policy: activePolicy,
      });
      if (calc.estimatedFine > 0) {
        const existsPending = assessments.some(
          (a) => a.student_id === st.id && (a.status === 'estimated' || a.status === 'approved' || a.status === 'partially_paid')
        );
        if (!existsPending) {
          rowsToInsert.push({
            student_id: st.id,
            policy_id: activePolicy.id,
            required_percentage: calc.requiredPercentage,
            actual_percentage: calc.actualPercentage,
            shortage_lectures: calc.lectureShortage,
            estimated_amount: calc.estimatedFine,
            assessed_amount: calc.estimatedFine,
            status: 'estimated',
          });
        }
      }
    });

    if (rowsToInsert.length === 0) {
      setGenerating(false);
      showToast('No new shortage assessments needed', { variant: 'info' });
      return;
    }

    const { error } = await supabase.from('fine_assessments').insert(rowsToInsert);
    setGenerating(false);
    if (error) {
      showToast('Generation failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Generated ${rowsToInsert.length} provisional fine assessment(s)`, { variant: 'success' });
    void load();
  };

  const handleApproveAssessment = async (a: FineAssessment) => {
    const { error } = await supabase
      .from('fine_assessments')
      .update({ status: 'approved', approved_by: user?.id ?? null, approved_at: new Date().toISOString() })
      .eq('id', a.id);
    if (error) {
      showToast('Approval failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Fine officially assessed & student notified', { variant: 'success' });
    void load();
  };

  const handleWaiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waiveTarget || !waiveForm.reason.trim()) return;
    const nextWaived = Math.min(Number(waiveTarget.assessed_amount), Number(waiveForm.amount));
    const netDue = Math.max(0, Number(waiveTarget.assessed_amount) - nextWaived - Number(waiveTarget.paid_amount));
    const { error } = await supabase
      .from('fine_assessments')
      .update({
        waived_amount: nextWaived,
        waiver_reason: waiveForm.reason.trim(),
        status: netDue <= 0 ? 'waived' : waiveTarget.status,
      })
      .eq('id', waiveTarget.id);
    if (error) {
      showToast('Concession/Waiver failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Waiver applied cleanly', { variant: 'success' });
    setWaiveTarget(null);
    void load();
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    const { error } = await supabase.rpc('record_fine_payment', {
      p_assessment_id: payTarget.id,
      p_amount: Number(payForm.amount),
      p_method: payForm.method,
      p_notes: payForm.notes.trim() || null,
    });
    if (error) {
      showToast('Payment recording failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Manual payment recorded with receipt', { variant: 'success' });
    setPayTarget(null);
    void load();
  };

  const handleExportFines = () => {
    const headers = ['Roll No', 'Student', 'Actual %', 'Required %', 'Assessed (INR)', 'Waived', 'Paid', 'Status'];
    const rows = assessments.map((a) => [
      a.student?.roll_number ?? '--',
      a.student?.full_name ?? '--',
      `${a.actual_percentage}%`,
      `${a.required_percentage}%`,
      a.assessed_amount,
      a.waived_amount,
      a.paid_amount,
      a.status.toUpperCase(),
    ]);
    exportToExcel('Fines Ledger', 'attendify-fine-collection', headers, rows);
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Fine Management &amp; Receipts</h1>
          <p className="text-sm text-[#64748B]">
            Configure approved institutional policies, review estimates, waive fines, and record manual payments.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleExportFines} className="btn-secondary text-xs">
            <Download className="w-4 h-4" /> Export Collection
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateShortageAssessments()}
            className="btn-secondary text-xs"
          >
            <IndianRupee className="w-4 h-4" /> {generating ? 'Calculating...' : 'Generate Shortage Estimates'}
          </button>
          <button type="button" onClick={() => setPolicyModalOpen(true)} className="btn-primary text-xs">
            <Plus className="w-4 h-4" /> New Fine Policy
          </button>
        </div>
      </div>

      {/* Policies Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {policies.map((p) => (
          <div key={p.id} className={`card-surface p-4 space-y-2 ${p.is_active ? 'border-l-4 border-l-[#059669]' : 'opacity-75'}`}>
            <div className="flex items-center justify-between">
              <p className="font-semibold text-sm">{p.name}</p>
              <StatusBadge status={p.is_active ? 'Active' : 'Inactive'} />
            </div>
            <p className="text-xs text-[#64748B] capitalize">
              Method: {p.calculation_method.replace(/_/g, ' ')} &middot; Grace: {p.grace_percentage}%
              {p.max_fine_limit ? ` • Max ₹${p.max_fine_limit}` : ''}
            </p>
            {!p.is_active && (
              <button
                type="button"
                onClick={async () => {
                  await supabase.from('fine_policies').update({ is_active: false }).eq('is_active', true);
                  await supabase.from('fine_policies').update({ is_active: true }).eq('id', p.id);
                  void load();
                }}
                className="text-xs font-semibold text-[#4F46E5] hover:underline"
              >
                Activate This Policy
              </button>
            )}
          </div>
        ))}
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] font-semibold text-sm">
            Fine Assessments Ledger ({assessments.length})
          </div>
          {assessments.length === 0 ? (
            <EmptyState title="No fine assessments yet" description="Use Generate Shortage Estimates when an approved policy is active." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Attendance</th>
                    <th className="px-4 py-3">Assessed</th>
                    <th className="px-4 py-3">Paid / Waived</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] tabular-metrics">
                  {assessments.map((a) => {
                    const outstanding = Math.max(0, Number(a.assessed_amount) - Number(a.waived_amount) - Number(a.paid_amount));
                    return (
                      <tr key={a.id}>
                        <td className="px-4 py-3">
                          <p className="font-medium">{a.student?.full_name}</p>
                          <p className="text-xs font-mono text-[#64748B]">{a.student?.roll_number}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-bold text-[#DC2626]">{a.actual_percentage}%</span> / Req {a.required_percentage}%
                        </td>
                        <td className="px-4 py-3 font-bold">&#8377;{a.assessed_amount}</td>
                        <td className="px-4 py-3 text-xs">
                          Paid &#8377;{a.paid_amount} &middot; Waived &#8377;{a.waived_amount}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={a.status} />
                          {a.dispute_reason && <p className="text-[11px] text-[#D97706] mt-1">Dispute: {a.dispute_reason}</p>}
                        </td>
                        <td className="px-4 py-3 text-right space-x-1.5">
                          {(a.status === 'estimated' || a.status === 'disputed') && (
                            <button
                              type="button"
                              onClick={() => void handleApproveAssessment(a)}
                              className="px-2.5 py-1 rounded text-xs font-semibold bg-indigo-50 text-[#4F46E5]"
                            >
                              Approve Official
                            </button>
                          )}
                          {outstanding > 0 && a.status !== 'estimated' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayTarget(a);
                                setPayForm({ amount: outstanding, method: 'manual_cash', notes: '' });
                              }}
                              className="px-2.5 py-1 rounded text-xs font-semibold bg-emerald-50 text-[#059669]"
                            >
                              <CreditCard className="w-3.5 h-3.5 inline mr-1" /> Pay
                            </button>
                          )}
                          {outstanding > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setWaiveTarget(a);
                                setWaiveForm({ amount: outstanding, reason: '' });
                              }}
                              className="px-2.5 py-1 rounded text-xs font-semibold bg-amber-50 text-[#D97706]"
                            >
                              Waive
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Recent Payments / Receipts */}
      {payments.length > 0 && (
        <div className="card-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] font-semibold text-sm flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#059669]" /> Recorded Payment Receipts
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {payments.map((p) => (
              <div key={p.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <p className="font-medium">
                    {p.student?.full_name} ({p.student?.roll_number}) &middot;{' '}
                    <span className="font-mono text-xs text-[#4F46E5]">{p.receipt_number}</span>
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {p.payment_method.replace('_', ' ')} &middot; {new Date(p.paid_at).toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-bold text-[#059669]">&#8377;{p.amount}</span>
                  <button type="button" onClick={() => setReceiptModal(p)} className="text-xs font-semibold text-[#4F46E5] hover:underline">
                    Receipt
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* New Policy Modal */}
      <Modal isOpen={policyModalOpen} onClose={() => setPolicyModalOpen(false)} title="Configure Institutional Fine Policy">
        <form onSubmit={handleSavePolicy} className="space-y-4">
          <input type="text" required value={policyForm.name} onChange={(e) => setPolicyForm((f) => ({ ...f, name: e.target.value }))} placeholder="Policy Title" className="input-field" />
          <select
            value={policyForm.calculation_method}
            onChange={(e) => setPolicyForm((f) => ({ ...f, calculation_method: e.target.value as FineMethod }))}
            className="input-field"
          >
            <option value="slab">Slab-based Fine Tiers</option>
            <option value="fixed_per_missed">Fixed Amount Per Missed Lecture</option>
            <option value="per_percentage_below">Amount Per % Point Below Threshold</option>
            <option value="subject_fixed">Subject-wise Fixed Fine</option>
          </select>
          {policyForm.calculation_method === 'slab' ? (
            <div>
              <label className="block text-xs font-semibold mb-1">Slabs (min-max:amount per line)</label>
              <textarea rows={4} value={policyForm.slabsText} onChange={(e) => setPolicyForm((f) => ({ ...f, slabsText: e.target.value }))} className="input-field font-mono text-xs" />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold mb-1">Rate Amount (INR)</label>
              <input type="number" min={0} value={policyForm.amount_per_unit} onChange={(e) => setPolicyForm((f) => ({ ...f, amount_per_unit: Number(e.target.value) }))} className="input-field" />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Max Fine Cap (0 = no cap)</label>
              <input type="number" min={0} value={policyForm.max_fine_limit} onChange={(e) => setPolicyForm((f) => ({ ...f, max_fine_limit: Number(e.target.value) }))} className="input-field" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Grace Allowance (%)</label>
              <input type="number" min={0} max={25} step={0.5} value={policyForm.grace_percentage} onChange={(e) => setPolicyForm((f) => ({ ...f, grace_percentage: Number(e.target.value) }))} className="input-field" />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium">
            <input type="checkbox" checked={policyForm.is_active} onChange={(e) => setPolicyForm((f) => ({ ...f, is_active: e.target.checked }))} />
            Set as active institutional policy immediately
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPolicyModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Approve &amp; Save</button>
          </div>
        </form>
      </Modal>

      {/* Payment Modal */}
      <Modal isOpen={Boolean(payTarget)} onClose={() => setPayTarget(null)} title="Record Manual Payment">
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <p className="text-xs text-[#64748B]">Student: <strong>{payTarget?.student?.full_name}</strong></p>
          <input type="number" min={1} step="0.01" required value={payForm.amount} onChange={(e) => setPayForm((f) => ({ ...f, amount: Number(e.target.value) }))} className="input-field" />
          <select value={payForm.method} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value as 'manual_cash' | 'manual_upi' | 'manual_bank' }))} className="input-field">
            <option value="manual_cash">Manual Cash Counter</option>
            <option value="manual_upi">Institutional UPI Reference</option>
            <option value="manual_bank">Bank Challan / Transfer</option>
          </select>
          <input type="text" value={payForm.notes} onChange={(e) => setPayForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Challan / Transaction Reference (optional)" className="input-field" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPayTarget(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Confirm Receipt</button>
          </div>
        </form>
      </Modal>

      {/* Waiver Modal */}
      <Modal isOpen={Boolean(waiveTarget)} onClose={() => setWaiveTarget(null)} title="Apply Authorized Fine Waiver">
        <form onSubmit={handleWaiveSubmit} className="space-y-4">
          <input type="number" min={0} max={waiveTarget?.assessed_amount} required value={waiveForm.amount} onChange={(e) => setWaiveForm((f) => ({ ...f, amount: Number(e.target.value) }))} className="input-field" />
          <textarea required rows={3} value={waiveForm.reason} onChange={(e) => setWaiveForm((f) => ({ ...f, reason: e.target.value }))} placeholder="Mandatory documented justification (e.g., medical exemption)" className="input-field" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setWaiveTarget(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Confirm Waiver</button>
          </div>
        </form>
      </Modal>

      {/* Printable Receipt Modal */}
      <Modal isOpen={Boolean(receiptModal)} onClose={() => setReceiptModal(null)} title="Official Payment Receipt">
        {receiptModal && (
          <div className="space-y-3 text-sm">
            <div className="p-4 rounded-xl elevated-surface space-y-1.5">
              <p className="font-bold">{settings?.institution_name ?? 'Attendify'}</p>
              <p className="text-xs font-mono text-[#4F46E5]">Receipt #{receiptModal.receipt_number}</p>
              <p>Student: <strong>{receiptModal.student?.full_name}</strong> ({receiptModal.student?.roll_number})</p>
              <p>Amount Paid: <strong className="text-[#059669]">&#8377;{receiptModal.amount}</strong></p>
              <p className="text-xs text-[#64748B]">Method: {receiptModal.payment_method.replace('_', ' ')}</p>
              <p className="text-xs text-[#64748B]">Date: {new Date(receiptModal.paid_at).toLocaleString('en-IN')}</p>
            </div>
            <button type="button" onClick={() => window.print()} className="btn-primary w-full">Print Receipt</button>
          </div>
        )}
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 2. ADMIN TARGETED ANNOUNCEMENTS
 * ============================================================================ */

export function AdminAnnouncementsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteAnnouncementTarget, setDeleteAnnouncementTarget] = useState<Announcement | null>(null);

  const [form, setForm] = useState({
    title: '',
    body: '',
    priority: 'normal' as Announcement['priority'],
    target_scope: 'all' as Announcement['target_scope'],
    target_id: '',
    expires_at: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    const [aRes, dRes, cRes, sRes, divRes] = await Promise.all([
      supabase.from('announcements').select('*').order('publish_at', { ascending: false }),
      supabase.from('departments').select('*').order('name'),
      supabase.from('courses').select('*').order('name'),
      supabase.from('semesters').select('*').order('name'),
      supabase.from('divisions').select('*').order('name'),
    ]);
    if (aRes.data) setAnnouncements(aRes.data as Announcement[]);
    if (dRes.data) setDepartments(dRes.data as Department[]);
    if (cRes.data) setCourses(cRes.data as Course[]);
    if (sRes.data) setSemesters(sRes.data as Semester[]);
    if (divRes.data) setDivisions(divRes.data as Division[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('announcements').insert({
      title: form.title.trim(),
      body: form.body.trim(),
      priority: form.priority,
      target_scope: form.target_scope,
      target_department_id: form.target_scope === 'department' ? form.target_id || null : null,
      target_course_id: form.target_scope === 'course' ? form.target_id || null : null,
      target_semester_id: form.target_scope === 'semester' ? form.target_id || null : null,
      target_division_id: form.target_scope === 'division' ? form.target_id || null : null,
      expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
      created_by: user?.id ?? null,
    });
    if (error) {
      showToast('Failed to publish announcement', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Announcement published', { variant: 'success' });
    setModalOpen(false);
    setForm({ title: '', body: '', priority: 'normal', target_scope: 'all', target_id: '', expires_at: '' });
    void load();
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Institutional Announcements</h1>
          <p className="text-sm text-[#64748B]">Broadcast targeted notices with priority and automatic expiry.</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="btn-primary">
          <Megaphone className="w-4 h-4" /> New Announcement
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : announcements.length === 0 ? (
        <EmptyState title="No announcements published" description="Create notices for students, faculty, or specific cohorts." />
      ) : (
        <div className="space-y-3">
          {announcements.map((a) => (
            <div key={a.id} className="card-surface p-5 flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-base">{a.title}</h2>
                  <StatusBadge status={a.priority} />
                  <span className="text-xs px-2 py-0.5 rounded-full elevated-surface capitalize">
                    Scope: {a.target_scope}
                  </span>
                </div>
                <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">{a.body}</p>
                <p className="text-[11px] text-[#64748B]">
                  Published {new Date(a.publish_at).toLocaleString('en-IN')}
                  {a.expires_at ? ` • Expires ${new Date(a.expires_at).toLocaleDateString('en-IN')}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteAnnouncementTarget(a)}
                className="p-2 rounded-lg text-[#DC2626] hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Publish Announcement">
        <form onSubmit={handlePublish} className="space-y-4">
          <input type="text" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="Announcement Title" className="input-field" />
          <textarea required rows={3} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} placeholder="Message details..." className="input-field" />
          <div className="grid grid-cols-2 gap-3">
            <select value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as Announcement['priority'] }))} className="input-field">
              <option value="low">Low Priority</option>
              <option value="normal">Normal Priority</option>
              <option value="high">High Priority</option>
              <option value="urgent">Urgent Notice</option>
            </select>
            <select value={form.target_scope} onChange={(e) => setForm((f) => ({ ...f, target_scope: e.target.value as Announcement['target_scope'], target_id: '' }))} className="input-field">
              <option value="all">All Institutional Users</option>
              <option value="students">Students Only</option>
              <option value="teachers">Faculty Only</option>
              <option value="department">Specific Department</option>
              <option value="course">Specific Course</option>
              <option value="semester">Specific Semester</option>
              <option value="division">Specific Division</option>
            </select>
          </div>
          {form.target_scope === 'department' && (
            <select required value={form.target_id} onChange={(e) => setForm((f) => ({ ...f, target_id: e.target.value }))} className="input-field">
              <option value="">Select Department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          {form.target_scope === 'course' && (
            <select required value={form.target_id} onChange={(e) => setForm((f) => ({ ...f, target_id: e.target.value }))} className="input-field">
              <option value="">Select Course</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {form.target_scope === 'semester' && (
            <select required value={form.target_id} onChange={(e) => setForm((f) => ({ ...f, target_id: e.target.value }))} className="input-field">
              <option value="">Select Semester</option>
              {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {form.target_scope === 'division' && (
            <select required value={form.target_id} onChange={(e) => setForm((f) => ({ ...f, target_id: e.target.value }))} className="input-field">
              <option value="">Select Division</option>
              {divisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1">Optional Expiry Date</label>
            <input type="date" value={form.expires_at} onChange={(e) => setForm((f) => ({ ...f, expires_at: e.target.value }))} className="input-field" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Publish Now</button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deleteAnnouncementTarget)}
        onClose={() => setDeleteAnnouncementTarget(null)}
        title="Delete Announcement"
        footer={
          <>
            <button type="button" onClick={() => setDeleteAnnouncementTarget(null)} className="btn-secondary">Cancel</button>
            <button
              type="button"
              onClick={async () => {
                if (!deleteAnnouncementTarget) return;
                await supabase.from('announcements').delete().eq('id', deleteAnnouncementTarget.id);
                showToast(`Announcement "${deleteAnnouncementTarget.title}" Deleted`, {
                  message: 'Warning: This notice has been permanently removed from all portals.',
                  variant: 'warning',
                });
                setDeleteAnnouncementTarget(null);
                void load();
              }}
              className="btn-primary bg-[#DC2626] hover:bg-red-700"
            >
              Delete Announcement
            </button>
          </>
        }
      >
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Warning:</strong> Permanently delete announcement <strong>{deleteAnnouncementTarget?.title}</strong>? Users will no longer see it.
          </span>
        </div>
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 3. ADMIN BACKUPS & ACADEMIC ARCHIVING
 * ============================================================================ */

export function AdminBackupsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [logs, setLogs] = useState<BackupLog[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [backingUp, setBackingUp] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [bRes, ayRes] = await Promise.all([
      supabase.from('backup_logs').select('*').order('created_at', { ascending: false }).limit(25),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
    ]);
    if (bRes.data) setLogs(bRes.data as BackupLog[]);
    if (ayRes.data) setYears(ayRes.data as AcademicYear[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDownloadSnapshot = async () => {
    setBackingUp(true);
    const [dept, course, ay, sem, div, sub, stud, teach, tt, sess, sett] = await Promise.all([
      supabase.from('departments').select('*'),
      supabase.from('courses').select('*'),
      supabase.from('academic_years').select('*'),
      supabase.from('semesters').select('*'),
      supabase.from('divisions').select('*'),
      supabase.from('subjects').select('*'),
      supabase.from('students').select('*'),
      supabase.from('teachers').select('*'),
      supabase.from('timetable_entries').select('*'),
      supabase.from('attendance_sessions').select('*'),
      supabase.from('institution_settings').select('*'),
    ]);

    const snapshot = {
      exported_at: new Date().toISOString(),
      departments: dept.data ?? [],
      courses: course.data ?? [],
      academic_years: ay.data ?? [],
      semesters: sem.data ?? [],
      divisions: div.data ?? [],
      subjects: sub.data ?? [],
      students: stud.data ?? [],
      teachers: teach.data ?? [],
      timetable_entries: tt.data ?? [],
      attendance_sessions: sess.data ?? [],
      institution_settings: sett.data ?? [],
    };

    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendify-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);

    await supabase.from('backup_logs').insert({
      triggered_by: user?.id ?? null,
      backup_type: 'manual_json',
      record_summary: {
        students: snapshot.students.length,
        teachers: snapshot.teachers.length,
        sessions: snapshot.attendance_sessions.length,
      },
    });

    setBackingUp(false);
    showToast('Institutional JSON backup downloaded & logged', { variant: 'success' });
    void load();
  };

  const handleArchiveAcademicYear = async (year: AcademicYear) => {
    const { error } = await supabase.from('academic_years').update({ is_current: false }).eq('id', year.id);
    if (error) {
      showToast('Archiving failed', { message: error.message, variant: 'error' });
      return;
    }
    await supabase.from('backup_logs').insert({
      triggered_by: user?.id ?? null,
      backup_type: 'archive',
      record_summary: { archived_academic_year: year.label },
    });
    showToast(`Archived academic year ${year.label}`, { variant: 'info' });
    void load();
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Backup &amp; Data Management</h1>
          <p className="text-sm text-[#64748B]">Export full institutional snapshots, preserve historical sessions, and archive completed academic years.</p>
        </div>
        <button type="button" disabled={backingUp} onClick={() => void handleDownloadSnapshot()} className="btn-primary">
          <DatabaseBackup className="w-4 h-4" /> {backingUp ? 'Preparing Snapshot...' : 'Download JSON Backup'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5 space-y-3">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Archive className="w-4 h-4 text-[#4F46E5]" /> Academic Year Archiving
          </h2>
          <p className="text-xs text-[#64748B]">
            Archiving closes the active year flag while keeping all historical attendance sessions and receipts read-only.
          </p>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {years.map((y) => (
              <div key={y.id} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <p className="font-semibold">{y.label}</p>
                  <p className="text-xs text-[#64748B]">{y.start_date} to {y.end_date}</p>
                </div>
                {y.is_current ? (
                  <button type="button" onClick={() => void handleArchiveAcademicYear(y)} className="btn-secondary text-xs">
                    Archive Year
                  </button>
                ) : (
                  <StatusBadge status="Archived" />
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="card-surface p-5 space-y-3">
          <h2 className="font-semibold text-sm">Backup &amp; Archive Audit Logs</h2>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : logs.length === 0 ? (
            <EmptyState title="No backups recorded yet" description="Run a manual backup snapshot to create an audit entry." />
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {logs.map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-mono font-semibold uppercase">{l.backup_type}</p>
                    <p className="text-[#64748B]">{JSON.stringify(l.record_summary)}</p>
                  </div>
                  <span className="text-[#64748B]">{new Date(l.created_at).toLocaleString('en-IN')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. ADMIN LEAVE REVIEW MODULE
 * ============================================================================ */

export function AdminLeavesPage() {
  const { showToast } = useToast();
  const [leaves, setLeaves] = useState<LeaveApplication[]>([]);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('leave_applications')
      .select(
        `*, student:students(full_name, roll_number, division:divisions(name), course:courses(code)),
         assigned_teacher:teachers(id, faculty_id, profile:profiles!teachers_profile_id_fkey(full_name)),
         teacher_reviewer:profiles!leave_applications_teacher_reviewed_by_fkey(full_name),
         hod_reviewer:profiles!leave_applications_hod_reviewed_by_fkey(full_name)`
      )
      .order('created_at', { ascending: false });
    if (data) setLeaves(data as LeaveApplication[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecision = async (leave: LeaveApplication, decision: 'approved' | 'rejected' | 'under_review') => {
    const days = leave.duration_days ?? computeInclusiveLeaveDays(leave.start_date, leave.end_date);
    const stage = leave.workflow_stage ?? (leave.status === 'awaiting_hod' ? 'hod_review' : 'teacher_review');
    const { error } = await supabase.rpc('review_leave_application', {
      p_leave_id: leave.id,
      p_decision: decision,
      p_remarks: remarks[leave.id]?.trim() || `Marked ${decision.replace('_', ' ')} by Administration`,
    });
    if (error) {
      showToast('Review failed', { message: error.message, variant: 'error' });
      return;
    }
    if (decision === 'approved' && stage === 'teacher_review' && days > 5) {
      showToast('Step 1 Approved — Forwarded to HOD (> 5 Days)', {
        message: 'Waiting for HOD final approval before attendance is marked Approved Leave.',
        variant: 'info',
      });
    } else {
      showToast(`Leave ${decision.replace('_', ' ')}`, {
        message:
          decision === 'approved'
            ? 'All subject attendance records for those leave dates are automatically set to Approved Leave.'
            : undefined,
        variant: decision === 'rejected' ? 'warning' : 'success',
      });
    }
    void load();
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Leave Applications Review</h1>
        <p className="text-sm text-[#64748B]">Institutional oversight over medical, personal, emergency, and event leaves.</p>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : leaves.length === 0 ? (
        <EmptyState title="No leave applications" description="Student leave requests will appear here." />
      ) : (
        <div className="space-y-3">
          {leaves.map((l) => {
            const actionable = l.status === 'pending' || l.status === 'under_review' || l.status === 'awaiting_hod';
            const stage = l.workflow_stage ?? (l.status === 'awaiting_hod' ? 'hod_review' : 'teacher_review');
            const days = l.duration_days ?? computeInclusiveLeaveDays(l.start_date, l.end_date);
            return (
              <div key={l.id} className="card-surface p-5 space-y-3">
                <LeaveWorkflowCardDetails leave={l} />
                {actionable && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <input
                      type="text"
                      placeholder="Admin remarks..."
                      value={remarks[l.id] ?? ''}
                      onChange={(e) => setRemarks((p) => ({ ...p, [l.id]: e.target.value }))}
                      className="input-field flex-1 min-w-[200px]"
                    />
                    <button type="button" onClick={() => void handleDecision(l, 'approved')} className="btn-primary bg-[#059669] text-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {stage === 'teacher_review' && days > 5 ? 'Approve Step 1 & Forward to HOD' : 'Grant Final Leave'}
                    </button>
                    <button type="button" onClick={() => void handleDecision(l, 'rejected')} className="btn-primary bg-[#DC2626] text-xs">
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 5. ADMIN HOD & PARENT PORTAL ACCESS MANAGEMENT
 * ============================================================================ */

export function AdminPortalsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [hodLinks, setHodLinks] = useState<HodDepartmentLink[]>([]);
  const [parentLinks, setParentLinks] = useState<ParentStudentLink[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);

  const [hodForm, setHodForm] = useState({ profile_id: '', department_id: '' });
  const [parentForm, setParentForm] = useState({ parent_profile_id: '', student_id: '', relationship: 'Guardian' });
  const [deleteHodTarget, setDeleteHodTarget] = useState<HodDepartmentLink | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [hRes, pRes, profRes, dRes, sRes] = await Promise.all([
      supabase.from('hod_departments').select('*, profile:profiles(id, full_name, email, role), department:departments(id, name, code)'),
      supabase.from('parent_student_links').select('*, parent:profiles(id, full_name, email, role), student:students(id, full_name, roll_number, prn_number)'),
      supabase.from('profiles').select('*').order('full_name'),
      supabase.from('departments').select('*').order('name'),
      supabase.from('students').select('*').eq('is_active', true).order('roll_number'),
    ]);
    if (hRes.data) setHodLinks(hRes.data as HodDepartmentLink[]);
    if (pRes.data) setParentLinks(pRes.data as ParentStudentLink[]);
    if (profRes.data) setProfiles(profRes.data as Profile[]);
    if (dRes.data) setDepartments(dRes.data as Department[]);
    if (sRes.data) setStudents(sRes.data as Student[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAssignHod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hodForm.profile_id || !hodForm.department_id) return;
    await supabase.from('profiles').update({ role: 'hod', status: 'active' }).eq('id', hodForm.profile_id);
    const { error } = await supabase.from('hod_departments').insert({
      profile_id: hodForm.profile_id,
      department_id: hodForm.department_id,
      assigned_by: user?.id ?? null,
    });
    if (error) {
      showToast('Failed to assign HOD', { message: error.message, variant: 'error' });
      return;
    }
    showToast('HOD department scope assigned', { variant: 'success' });
    setHodForm({ profile_id: '', department_id: '' });
    void load();
  };

  const handleLinkParent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parentForm.parent_profile_id || !parentForm.student_id) return;
    await supabase.from('profiles').update({ role: 'parent', status: 'active' }).eq('id', parentForm.parent_profile_id);
    const { error } = await supabase.from('parent_student_links').insert({
      parent_profile_id: parentForm.parent_profile_id,
      student_id: parentForm.student_id,
      relationship: parentForm.relationship,
      verification_status: 'verified',
      verified_by: user?.id ?? null,
    });
    if (error) {
      showToast('Failed to link guardian', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Parent / Guardian link verified', { variant: 'success' });
    setParentForm({ parent_profile_id: '', student_id: '', relationship: 'Guardian' });
    void load();
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div>
        <h1 className="font-display text-2xl font-bold">HOD &amp; Parent Portal Access</h1>
        <p className="text-sm text-[#64748B]">
          Securely grant department-scoped HOD coordination access or verified parent-student portal links.
        </p>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* HOD Coordinator Card */}
          <div className="card-surface p-5 space-y-4">
            <h2 className="font-semibold text-base flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#4F46E5]" /> HOD Department Assignments
            </h2>
            <form onSubmit={handleAssignHod} className="space-y-3">
              <select required value={hodForm.profile_id} onChange={(e) => setHodForm((f) => ({ ...f, profile_id: e.target.value }))} className="input-field">
                <option value="">Select Account Profile (sets role = HOD)</option>
                {profiles.filter((p) => p.role !== 'admin').map((p) => (
                  <option key={p.id} value={p.id}>{p.full_name} ({p.email})</option>
                ))}
              </select>
              <div className="flex gap-2">
                <select required value={hodForm.department_id} onChange={(e) => setHodForm((f) => ({ ...f, department_id: e.target.value }))} className="input-field flex-1">
                  <option value="">Select Department</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                <button type="submit" className="btn-primary text-xs">
                  <UserPlus className="w-4 h-4" /> Assign
                </button>
              </div>
            </form>

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-sm">
              {hodLinks.map((h) => (
                <div key={h.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{h.profile?.full_name}</p>
                    <p className="text-xs text-[#64748B]">{h.department?.name} ({h.profile?.email})</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteHodTarget(h)}
                    className="p-1.5 text-[#DC2626] hover:bg-red-50 rounded"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {hodLinks.length === 0 && <p className="text-xs text-[#64748B] py-3">No HOD coordinators assigned.</p>}
            </div>
          </div>

          {/* Parent Guardian Card */}
          <div className="card-surface p-5 space-y-4">
            <h2 className="font-semibold text-base flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#059669]" /> Verified Parent-Student Links
            </h2>
            <form onSubmit={handleLinkParent} className="space-y-3">
              <select required value={parentForm.parent_profile_id} onChange={(e) => setParentForm((f) => ({ ...f, parent_profile_id: e.target.value }))} className="input-field">
                <option value="">Select Guardian Account (sets role = Parent)</option>
                {profiles.filter((p) => p.role !== 'admin').map((p) => (
                  <option key={p.id} value={p.id}>{p.full_name} ({p.email})</option>
                ))}
              </select>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select required value={parentForm.student_id} onChange={(e) => setParentForm((f) => ({ ...f, student_id: e.target.value }))} className="input-field">
                  <option value="">Select Student</option>
                  {students.map((s) => <option key={s.id} value={s.id}>{s.roll_number} — {s.full_name}</option>)}
                </select>
                <div className="flex gap-2">
                  <input type="text" value={parentForm.relationship} onChange={(e) => setParentForm((f) => ({ ...f, relationship: e.target.value }))} placeholder="Relationship" className="input-field flex-1" />
                  <button type="submit" className="btn-primary text-xs">Link</button>
                </div>
              </div>
            </form>

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-sm">
              {parentLinks.map((pl) => (
                <div key={pl.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{pl.parent?.full_name} &rarr; {pl.student?.full_name}</p>
                    <p className="text-xs text-[#64748B]">
                      {pl.relationship} &middot; Roll {pl.student?.roll_number} &middot; <span className="uppercase">{pl.verification_status}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {pl.verification_status !== 'revoked' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await supabase.from('parent_student_links').update({ verification_status: 'revoked' }).eq('id', pl.id);
                          void load();
                        }}
                        className="text-xs text-[#DC2626] font-semibold hover:underline"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {parentLinks.length === 0 && <p className="text-xs text-[#64748B] py-3">No verified guardian links yet.</p>}
            </div>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(deleteHodTarget)}
        onClose={() => setDeleteHodTarget(null)}
        title="Revoke HOD Department Access"
        footer={
          <>
            <button type="button" onClick={() => setDeleteHodTarget(null)} className="btn-secondary">Cancel</button>
            <button
              type="button"
              onClick={async () => {
                if (!deleteHodTarget) return;
                await supabase.from('hod_departments').delete().eq('id', deleteHodTarget.id);
                showToast(`HOD Scope Removed: ${deleteHodTarget.department?.name ?? ''}`, {
                  message: `Warning: ${deleteHodTarget.profile?.full_name ?? 'User'} no longer has coordinator access to this department.`,
                  variant: 'warning',
                });
                setDeleteHodTarget(null);
                void load();
              }}
              className="btn-primary bg-[#DC2626] hover:bg-red-700"
            >
              Remove Access
            </button>
          </>
        }
      >
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Warning:</strong> Remove department coordinator access for <strong>{deleteHodTarget?.profile?.full_name}</strong> from <strong>{deleteHodTarget?.department?.name}</strong>?
          </span>
        </div>
      </Modal>
    </div>
  );
}
