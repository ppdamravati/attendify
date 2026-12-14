import React, { useCallback, useEffect, useState } from 'react';
import { FileCheck2, Plus, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateDisplay, getTodayInKolkata } from '../../utils/attendance';
import type { LeaveApplication, LeaveType } from '../../types/database';

export function StudentLeavesPage() {
  const { student } = useAuth();
  const { showToast } = useToast();
  const [leaves, setLeaves] = useState<LeaveApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const today = getTodayInKolkata();
  const [form, setForm] = useState({
    leave_type: 'medical' as LeaveType,
    start_date: today,
    end_date: today,
    reason: '',
    document_url: '',
  });

  const load = useCallback(async () => {
    if (!student) return;
    setLoading(true);
    const { data } = await supabase
      .from('leave_applications')
      .select('*')
      .eq('student_id', student.id)
      .order('created_at', { ascending: false });
    if (data) setLeaves(data as LeaveApplication[]);
    setLoading(false);
  }, [student]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!student) return;
    if (form.end_date < form.start_date) {
      showToast('Invalid dates', { message: 'End date cannot be earlier than start date.', variant: 'warning' });
      return;
    }
    setSaving(true);
    const { error } = await supabase.from('leave_applications').insert({
      student_id: student.id,
      leave_type: form.leave_type,
      start_date: form.start_date,
      end_date: form.end_date,
      reason: form.reason.trim(),
      document_url: form.document_url.trim() || null,
    });
    setSaving(false);
    if (error) {
      showToast('Leave submission failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Leave application submitted', { variant: 'success' });
    setModalOpen(false);
    setForm({ leave_type: 'medical', start_date: today, end_date: today, reason: '', document_url: '' });
    void load();
  };

  const handleCancel = async (id: string) => {
    const { error } = await supabase
      .from('leave_applications')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .eq('status', 'pending');
    if (error) {
      showToast('Unable to cancel leave', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Leave application cancelled', { variant: 'info' });
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <FileCheck2 className="w-6 h-6 text-[#4F46E5]" />
            Leave Applications
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Apply for medical, personal, emergency, event, or sports/cultural leave. Approved leave follows institutional policy.
          </p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Apply for Leave
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : leaves.length === 0 ? (
        <EmptyState
          title="No Leave Applications"
          description="Submit an online leave request with supporting documentation whenever you need authorized leave."
        />
      ) : (
        <div className="card-surface divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
          {leaves.map((l) => (
            <div key={l.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm capitalize">{l.leave_type.replace('_', ' ')} Leave</span>
                  <StatusBadge status={l.status} />
                </div>
                <p className="text-xs text-[#64748B]">
                  {formatDateDisplay(l.start_date)} to {formatDateDisplay(l.end_date)}
                </p>
                <p className="text-xs">{l.reason}</p>
                {l.reviewer_remarks && (
                  <p className="text-xs text-[#4F46E5] dark:text-[#818CF8]">Remarks: {l.reviewer_remarks}</p>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {l.document_url && (
                  <a href={l.document_url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#4F46E5] hover:underline">
                    Document &rarr;
                  </a>
                )}
                {l.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => void handleCancel(l.id)}
                    className="btn-secondary text-xs px-3 py-1.5 min-h-[36px] text-[#DC2626]"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Submit Leave Application">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Leave Type</label>
            <select
              value={form.leave_type}
              onChange={(e) => setForm((f) => ({ ...f, leave_type: e.target.value as LeaveType }))}
              className="input-field"
            >
              <option value="medical">Medical Leave</option>
              <option value="personal">Personal Leave</option>
              <option value="emergency">Emergency Leave</option>
              <option value="college_event">College Event Participation</option>
              <option value="sports_cultural">Sports &amp; Cultural Activity</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">From Date</label>
              <input type="date" required value={form.start_date} onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">To Date</label>
              <input type="date" required value={form.end_date} onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))} className="input-field" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Reason</label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={form.reason}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
              placeholder="Explain leave purpose..."
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Supporting Document Link (Optional)</label>
            <input
              type="url"
              value={form.document_url}
              onChange={(e) => setForm((f) => ({ ...f, document_url: e.target.value }))}
              placeholder="https://... (medical certificate / event letter)"
              className="input-field"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Submitting...' : 'Submit Application'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
