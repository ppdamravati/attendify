import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Edit3, Search, ShieldOff, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import type { Department, Teacher } from '../../types/database';

export function AdminTeachersPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [editForm, setEditForm] = useState({ faculty_id: '', department_id: '', designation: '' });
  const [confirmToggle, setConfirmToggle] = useState<Teacher | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [tRes, dRes] = await Promise.all([
      supabase
        .from('teachers')
        .select('*, profile:profiles!teachers_profile_id_fkey(*), department:departments(*)')
        .order('created_at', { ascending: false }),
      supabase.from('departments').select('*').order('name'),
    ]);
    if (tRes.data) setTeachers(tRes.data as Teacher[]);
    if (dRes.data) setDepartments(dRes.data as Department[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleApproval = async (teacher: Teacher, status: 'approved' | 'rejected') => {
    const { error } = await supabase
      .from('teachers')
      .update({
        approval_status: status,
        approved_by: user?.id ?? null,
        approved_at: new Date().toISOString(),
      })
      .eq('id', teacher.id);

    if (error) {
      showToast('Failed to update teacher status', { message: error.message, variant: 'error' });
      return;
    }

    await supabase.from('notifications').insert({
      user_id: teacher.profile_id,
      title: `Teacher Account ${status === 'approved' ? 'Approved' : 'Rejected'}`,
      message:
        status === 'approved'
          ? 'Your faculty account has been approved. You can now mark attendance and view assigned subjects.'
          : 'Your faculty registration was rejected by the administrator.',
      category: 'approval',
      link: '/teacher',
    });

    showToast(`Teacher ${status}`, { variant: status === 'approved' ? 'success' : 'warning' });
    void load();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const { error } = await supabase
      .from('teachers')
      .update({
        faculty_id: editForm.faculty_id.trim(),
        department_id: editForm.department_id,
        designation: editForm.designation.trim(),
      })
      .eq('id', editing.id);

    if (error) {
      showToast('Update failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Teacher profile updated', { variant: 'success' });
    setEditing(null);
    void load();
  };

  const handleToggleActive = async (teacher: Teacher) => {
    const { error } = await supabase
      .from('teachers')
      .update({ is_active: !teacher.is_active })
      .eq('id', teacher.id);
    if (error) {
      showToast('Action failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(teacher.is_active ? 'Teacher deactivated' : 'Teacher reactivated', { variant: 'info' });
    setConfirmToggle(null);
    void load();
  };

  const filtered = teachers.filter((t) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      t.faculty_id.toLowerCase().includes(q) ||
      t.profile?.full_name?.toLowerCase().includes(q) ||
      t.profile?.email?.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Manage Teachers</h1>
        <p className="text-sm text-[#64748B]">Approve new teacher registrations, update departments, and control access.</p>
      </div>

      <div className="card-surface p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by faculty name, ID, or email..."
            className="input-field pl-10"
          />
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No teacher accounts yet"
          description="Teachers who sign up via the Teacher Registration page will appear here for approval."
        />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Faculty ID</th>
                  <th className="px-5 py-3">Name &amp; Email</th>
                  <th className="px-5 py-3">Department</th>
                  <th className="px-5 py-3">Approval</th>
                  <th className="px-5 py-3">Active</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {filtered.map((t) => (
                  <tr key={t.id}>
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{t.faculty_id}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium">{t.profile?.full_name}</p>
                      <p className="text-xs text-[#64748B]">{t.profile?.email}</p>
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {t.department?.name} ({t.department?.code})
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={t.approval_status} />
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={t.is_active ? 'active' : 'inactive'} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {t.approval_status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleApproval(t, 'approved')}
                            title="Approve teacher"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                        )}
                        {t.approval_status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void handleApproval(t, 'rejected')}
                            title="Reject teacher"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-red-50 text-red-700 hover:bg-red-100"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(t);
                            setEditForm({
                              faculty_id: t.faculty_id,
                              department_id: t.department_id,
                              designation: t.designation ?? 'Assistant Professor',
                            });
                          }}
                          className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit teacher"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmToggle(t)}
                          className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                          title={t.is_active ? 'Deactivate' : 'Reactivate'}
                        >
                          <ShieldOff className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={Boolean(editing)} onClose={() => setEditing(null)} title="Edit Teacher Details">
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Faculty ID</label>
            <input
              type="text"
              required
              value={editForm.faculty_id}
              onChange={(e) => setEditForm((f) => ({ ...f, faculty_id: e.target.value }))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Department</label>
            <select
              required
              value={editForm.department_id}
              onChange={(e) => setEditForm((f) => ({ ...f, department_id: e.target.value }))}
              className="input-field"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Designation</label>
            <input
              type="text"
              value={editForm.designation}
              onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))}
              className="input-field"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" className="btn-primary">
              Save Changes
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        title={confirmToggle?.is_active ? 'Deactivate Teacher' : 'Reactivate Teacher'}
        footer={
          <>
            <button type="button" onClick={() => setConfirmToggle(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => confirmToggle && void handleToggleActive(confirmToggle)}
              className="btn-primary bg-[#EF4444] hover:bg-red-700"
            >
              Confirm
            </button>
          </>
        }
      >
        <p className="text-sm text-[#64748B]">
          Confirm status change for{' '}
          <span className="font-semibold text-[#0F172A] dark:text-white">{confirmToggle?.profile?.full_name}</span>?
        </p>
      </Modal>
    </div>
  );
}
