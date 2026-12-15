import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  MailCheck,
  MessageSquarePlus,
  Search,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useToast } from '../../contexts/ToastContext';
import { maskEmailAddress } from '../../utils/security';
import type { StudentRegistrationApplication } from '../../types/database';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';

export function AdminPendingRegistrationsPage() {
  const { showToast } = useToast();
  const [applications, setApplications] = useState<StudentRegistrationApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('pending_admin_approval');

  const [selectedApp, setSelectedApp] = useState<StudentRegistrationApplication | null>(null);
  const [actionModal, setActionModal] = useState<{
    app: StudentRegistrationApplication;
    mode: 'rejected' | 'request_info' | 'suspend';
  } | null>(null);
  const [reasonInput, setReasonInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadApplications = useCallback(async () => {
    setLoading(true);
    const res = await apiRequest<{ applications?: StudentRegistrationApplication[] }>('/api/admin/registrations', {
      method: 'GET',
    });
    if (!res.ok) {
      showToast('Failed to load registration queue', { message: res.error ?? 'Access denied', variant: 'error' });
    } else {
      setApplications(res.data?.applications ?? []);
    }
    setLoading(false);
  }, [showToast]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((app) => {
      const matchQuery =
        !q ||
        app.full_name.toLowerCase().includes(q) ||
        app.prn_number.toLowerCase().includes(q) ||
        app.roll_number.toLowerCase().includes(q) ||
        app.institutional_email.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'all' || app.status === statusFilter;
      return matchQuery && matchStatus;
    });
  }, [applications, search, statusFilter]);

  const handleApprove = async (app: StudentRegistrationApplication) => {
    if (!app.email_verified_at) {
      showToast('Cannot approve unverified email', {
        message: 'Student must verify their 6-digit email OTP before approval.',
        variant: 'warning',
      });
      return;
    }

    setBusyId(app.id);
    const res = await apiRequest<{ emailStatus?: string; emailError?: string | null }>('/api/admin/registrations/review', {
      method: 'POST',
      body: { applicationId: app.id, decision: 'approved' },
    });
    setBusyId(null);

    if (!res.ok) {
      showToast('Approval failed', { message: res.error ?? 'Error approving student', variant: 'error' });
      return;
    }

    showToast('Student registration approved', {
      message: `Activated ${app.full_name}. Brevo email status: ${res.data?.emailStatus ?? 'processed'}.`,
      variant: 'success',
    });
    await loadApplications();
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    if (!reasonInput.trim()) {
      showToast('Reason is mandatory', { variant: 'warning' });
      return;
    }

    setBusyId(actionModal.app.id);

    if (actionModal.mode === 'suspend') {
      const res = await apiRequest('/api/admin/accounts/status', {
        method: 'POST',
        body: {
          targetUserId: actionModal.app.user_id,
          newStatus: 'suspended',
          reason: reasonInput.trim(),
        },
      });
      setBusyId(null);
      if (!res.ok) {
        showToast('Suspension failed', { message: res.error ?? 'Request failed', variant: 'error' });
        return;
      }
      showToast('Account suspended & sessions revoked', { variant: 'warning' });
    } else {
      const res = await apiRequest('/api/admin/registrations/review', {
        method: 'POST',
        body: {
          applicationId: actionModal.app.id,
          decision: actionModal.mode,
          reason: reasonInput.trim(),
        },
      });
      setBusyId(null);
      if (!res.ok) {
        showToast('Review action failed', { message: res.error ?? 'Request failed', variant: 'error' });
        return;
      }
      showToast(
        actionModal.mode === 'rejected' ? 'Registration rejected & notified via Brevo' : 'Clarification email sent',
        { variant: 'info' }
      );
    }

    setActionModal(null);
    setReasonInput('');
    await loadApplications();
  };

  const matchBadge = (status: StudentRegistrationApplication['enrollment_match_status']) => {
    if (status === 'matched') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-[#059669] dark:bg-emerald-950/50 dark:text-emerald-300">
          <CheckCircle2 className="w-3 h-3" /> Matched Roster
        </span>
      );
    }
    if (status === 'duplicate_prn' || status === 'duplicate_roll') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-[#DC2626] dark:bg-red-950/50 dark:text-red-300">
          <AlertTriangle className="w-3 h-3" /> {status === 'duplicate_prn' ? 'Duplicate PRN' : 'Duplicate Roll'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-[#64748B] dark:bg-zinc-800 dark:text-zinc-300">
        New Enrollment
      </span>
    );
  };

  const counts = useMemo(() => ({
    pending: applications.filter((a) => a.status === 'pending_admin_approval').length,
    approved: applications.filter((a) => a.status === 'approved').length,
  }), [applications]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Pending Student Registrations</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Verify institutional enrollment, PRN, and Roll Number before activating accounts and dispatching Brevo notifications.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-[#D97706] font-semibold">
            {counts.pending} Pending Approval
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#059669] font-semibold">
            {counts.approved} Approved
          </span>
        </div>
      </div>

      <div className="card-surface p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3.5" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name, PRN, Roll Number..."
            className="input-field pl-10"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field sm:w-64"
        >
          <option value="pending_admin_approval">Pending Admin Approval</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="all">All Applications</option>
        </select>
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<UserCheck className="w-6 h-6" />}
          title="No matching registration applications"
          description="Verified student registrations awaiting administrator approval appear here."
        />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-[#F8FAFC] dark:bg-[#18181B] border-b border-[#E2E8F0] dark:border-[#3F3F46] text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">Student &amp; Email</th>
                  <th className="px-4 py-3">PRN / Roll No</th>
                  <th className="px-4 py-3">Class</th>
                  <th className="px-4 py-3">Verification</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {filtered.map((app) => (
                  <tr key={app.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#18181B]/60">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">{app.full_name}</p>
                      <p className="text-xs font-mono text-[#64748B]">{maskEmailAddress(app.institutional_email)}</p>
                      <p className="text-[11px] text-[#64748B]">
                        Applied {new Date(app.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      <p className="font-semibold">{app.prn_number}</p>
                      <p className="text-[#64748B]">Roll: {app.roll_number}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-medium">{app.course?.code ?? 'Course'}</p>
                      <p className="text-[#64748B]">
                        {app.semester?.name} &middot; Div {app.division?.name}
                      </p>
                    </td>
                    <td className="px-4 py-3 space-y-1">
                      <div>
                        {app.email_verified_at ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#059669]">
                            <MailCheck className="w-3.5 h-3.5" /> Email Verified
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#D97706]">Email Unverified</span>
                        )}
                      </div>
                      <div>{matchBadge(app.enrollment_match_status)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        status={
                          app.status === 'approved'
                            ? 'approved'
                            : app.status === 'rejected'
                              ? 'rejected'
                              : app.status === 'suspended'
                                ? 'suspended'
                                : 'pending'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedApp(app)}
                          className="p-2 rounded-lg border border-[#E2E8F0] dark:border-[#3F3F46] hover:bg-slate-100 dark:hover:bg-zinc-800"
                          title="Inspect application"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {app.status === 'pending_admin_approval' && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === app.id || app.enrollment_match_status === 'duplicate_prn' || app.enrollment_match_status === 'duplicate_roll'}
                              onClick={() => void handleApprove(app)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              disabled={busyId === app.id}
                              onClick={() => {
                                setReasonInput('');
                                setActionModal({ app, mode: 'request_info' });
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-[#D97706] hover:bg-amber-100 text-xs font-semibold inline-flex items-center gap-1"
                              title="Request clarification"
                            >
                              <MessageSquarePlus className="w-3.5 h-3.5" /> Info
                            </button>
                            <button
                              type="button"
                              disabled={busyId === app.id}
                              onClick={() => {
                                setReasonInput('');
                                setActionModal({ app, mode: 'rejected' });
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-red-50 text-[#DC2626] hover:bg-red-100 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Reject
                            </button>
                          </>
                        )}
                        {app.status === 'approved' && (
                          <button
                            type="button"
                            disabled={busyId === app.id}
                            onClick={() => {
                              setReasonInput('');
                              setActionModal({ app, mode: 'suspend' });
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-red-50 text-[#DC2626] hover:bg-red-100 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Ban className="w-3.5 h-3.5" /> Suspend
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(selectedApp)}
        onClose={() => setSelectedApp(null)}
        title="Student Registration Application Details"
      >
        {selectedApp && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-4 rounded-xl elevated-surface">
              <div><p className="text-[#64748B]">Full Name</p><p className="font-semibold">{selectedApp.full_name}</p></div>
              <div><p className="text-[#64748B]">Masked Email</p><p className="font-mono font-semibold">{maskEmailAddress(selectedApp.institutional_email)}</p></div>
              <div><p className="text-[#64748B]">PRN</p><p className="font-mono font-semibold">{selectedApp.prn_number}</p></div>
              <div><p className="text-[#64748B]">Roll Number</p><p className="font-mono font-semibold">{selectedApp.roll_number}</p></div>
              <div><p className="text-[#64748B]">Course &amp; Year</p><p className="font-semibold">{selectedApp.course?.name} ({selectedApp.academic_year?.label})</p></div>
              <div><p className="text-[#64748B]">Semester &amp; Division</p><p className="font-semibold">{selectedApp.semester?.name} &middot; Div {selectedApp.division?.name}</p></div>
              <div><p className="text-[#64748B]">Email Verified</p><p>{selectedApp.email_verified_at ? new Date(selectedApp.email_verified_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Pending'}</p></div>
              <div><p className="text-[#64748B]">Enrollment Match</p><div className="mt-0.5">{matchBadge(selectedApp.enrollment_match_status)}</div></div>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
              <ShieldCheck className="w-4 h-4 text-[#4F46E5]" />
              <span>Decision logs are recorded with your administrator ID and trigger the corresponding Brevo email.</span>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(actionModal)}
        onClose={() => setActionModal(null)}
        title={
          actionModal?.mode === 'rejected'
            ? 'Reject Student Registration'
            : actionModal?.mode === 'suspend'
              ? 'Suspend Student Account'
              : 'Request Clarification'
        }
      >
        {actionModal && (
          <form onSubmit={handleActionSubmit} className="space-y-4">
            <p className="text-xs text-[#64748B]">
              Applicant: <strong className="text-[#0F172A] dark:text-white">{actionModal.app.full_name}</strong> ({actionModal.app.prn_number})
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Mandatory {actionModal.mode === 'request_info' ? 'Clarification Guidance' : 'Reason'}
              </label>
              <textarea
                rows={3}
                required
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="Enter guidance or documented reason..."
                className="input-field"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActionModal(null)} className="btn-secondary">Cancel</button>
              <button
                type="submit"
                disabled={Boolean(busyId)}
                className={actionModal.mode === 'request_info' ? 'btn-primary' : 'px-4 py-2 rounded-xl bg-[#DC2626] text-white text-xs font-semibold'}
              >
                {busyId ? 'Saving...' : 'Confirm & Notify'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
