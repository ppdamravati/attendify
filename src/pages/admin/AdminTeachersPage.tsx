import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Edit3, MailPlus, Search, ShieldOff, Upload, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { parseCsvText } from '../../utils/export';
import { formatStudyYearLabel } from '../../utils/attendance';
import type { Course, Department, Teacher, TeacherInvitation } from '../../types/database';

export function AdminTeachersPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [invitations, setInvitations] = useState<TeacherInvitation[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    full_name: '',
    email: '',
    faculty_id: '',
    department_id: '',
    designation: 'Assistant Professor',
  });
  const [creatingInvite, setCreatingInvite] = useState(false);

  const [csvInviteOpen, setCsvInviteOpen] = useState(false);
  const [csvCount, setCsvCount] = useState(0);
  const [csvRows, setCsvRows] = useState<Array<{ full_name: string; email: string; faculty_id: string; department_code: string }>>([]);

  const [editing, setEditing] = useState<Teacher | null>(null);
  const [editForm, setEditForm] = useState({
    faculty_id: '',
    department_id: '',
    designation: '',
    can_approve_leaves: true,
    can_edit_within_window: true,
    class_teacher_course_id: '',
    class_teacher_year: '',
  });
  const [confirmToggle, setConfirmToggle] = useState<Teacher | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [tRes, iRes, dRes, cRes] = await Promise.all([
      supabase
        .from('teachers')
        .select('*, profile:profiles!teachers_profile_id_fkey(*), department:departments(*), class_teacher_course:courses(id, code, name, duration_years)')
        .order('created_at', { ascending: false }),
      supabase
        .from('teacher_invitations')
        .select('*, department:departments(name, code)')
        .order('created_at', { ascending: false }),
      supabase.from('departments').select('*').order('name'),
      supabase.from('courses').select('*').order('name'),
    ]);
    if (tRes.data) setTeachers(tRes.data as Teacher[]);
    if (iRes.data) setInvitations(iRes.data as TeacherInvitation[]);
    if (dRes.data) setDepartments(dRes.data as Department[]);
    if (cRes.data) setCourses(cRes.data as Course[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingInvite(true);
    const { error } = await supabase.from('teacher_invitations').insert({
      full_name: inviteForm.full_name.trim(),
      email: inviteForm.email.trim().toLowerCase(),
      faculty_id: inviteForm.faculty_id.trim(),
      department_id: inviteForm.department_id,
      designation: inviteForm.designation.trim() || 'Assistant Professor',
      invited_by: user?.id ?? null,
    });
    setCreatingInvite(false);
    if (error) {
      showToast('Invitation failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Faculty invitation created', { message: 'Share the invite link securely with the faculty member.', variant: 'success' });
    setInviteOpen(false);
    void load();
  };

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const { rows } = parseCsvText(text);
    const parsed = rows
      .map((r) => ({
        full_name: (r.full_name || r.name || '').trim(),
        email: (r.email || '').trim().toLowerCase(),
        faculty_id: (r.faculty_id || '').trim(),
        department_code: (r.department_code || r.department || '').trim().toUpperCase(),
      }))
      .filter((r) => r.full_name && r.email && r.faculty_id);
    setCsvRows(parsed);
    setCsvCount(parsed.length);
  };

  const handleConfirmCsvInvites = async () => {
    const deptMap = new Map(departments.map((d) => [d.code.toUpperCase(), d.id]));
    const inserts = csvRows
      .map((r) => ({
        full_name: r.full_name,
        email: r.email,
        faculty_id: r.faculty_id,
        department_id: deptMap.get(r.department_code) ?? departments[0]?.id,
        invited_by: user?.id ?? null,
      }))
      .filter((r) => Boolean(r.department_id));

    if (inserts.length === 0) return;
    const { error } = await supabase.from('teacher_invitations').insert(inserts);
    if (error) {
      showToast('Bulk invite failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Created ${inserts.length} faculty invitations`, { variant: 'success' });
    setCsvInviteOpen(false);
    setCsvRows([]);
    setCsvCount(0);
    void load();
  };

  const copyInviteLink = async (token: string) => {
    const link = `${window.location.origin}/invite/teacher?token=${token}`;
    await navigator.clipboard?.writeText(link);
    showToast('Invite link copied to clipboard', { variant: 'info' });
  };

  const revokeInvitation = async (id: string) => {
    await supabase.from('teacher_invitations').update({ status: 'revoked' }).eq('id', id);
    showToast('Invitation revoked', { variant: 'info' });
    void load();
  };

  const handleApproval = async (teacher: Teacher, status: 'approved' | 'rejected') => {
    const { error } = await supabase
      .from('teachers')
      .update({ approval_status: status, approved_by: user?.id ?? null, approved_at: new Date().toISOString() })
      .eq('id', teacher.id);
    if (error) {
      showToast('Action failed', { message: error.message, variant: 'error' });
      return;
    }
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
        can_approve_leaves: editForm.can_approve_leaves,
        can_edit_within_window: editForm.can_edit_within_window,
        class_teacher_course_id: editForm.class_teacher_course_id || null,
        class_teacher_year: editForm.class_teacher_course_id && editForm.class_teacher_year ? Number(editForm.class_teacher_year) : null,
      })
      .eq('id', editing.id);
    if (error) {
      showToast('Update failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Teacher updated', { variant: 'success' });
    setEditing(null);
    void load();
  };

  const handleToggleActive = async (teacher: Teacher) => {
    const { error } = await supabase.from('teachers').update({ is_active: !teacher.is_active }).eq('id', teacher.id);
    if (error) {
      showToast('Action failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(teacher.is_active ? 'Teacher deactivated' : 'Teacher reactivated', {
      message: teacher.is_active ? 'Warning: Faculty access and attendance submission have been suspended.' : undefined,
      variant: teacher.is_active ? 'warning' : 'success',
    });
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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Manage Teachers &amp; Invitations</h1>
          <p className="text-sm text-[#64748B]">Invite faculty via controlled links, approve onboarding, and manage departments.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setCsvInviteOpen(true)} className="btn-secondary">
            <Upload className="w-4 h-4" /> Bulk CSV Invite
          </button>
          <button
            type="button"
            onClick={() => {
              setInviteForm({
                full_name: '',
                email: '',
                faculty_id: '',
                department_id: departments[0]?.id ?? '',
                designation: 'Assistant Professor',
              });
              setInviteOpen(true);
            }}
            className="btn-primary"
          >
            <MailPlus className="w-4 h-4" /> Invite Teacher
          </button>
        </div>
      </div>

      {/* Pending Invitations */}
      {invitations.length > 0 && (
        <div className="card-surface overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#3F3F46] text-sm font-semibold">
            Faculty Invitations
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-2.5">Faculty</th>
                  <th className="px-5 py-2.5">Faculty ID</th>
                  <th className="px-5 py-2.5">Department</th>
                  <th className="px-5 py-2.5">Status</th>
                  <th className="px-5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {invitations.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium">{inv.full_name}</p>
                      <p className="text-xs text-[#64748B]">{inv.email}</p>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs">{inv.faculty_id}</td>
                    <td className="px-5 py-3 text-xs">{inv.department?.name}</td>
                    <td className="px-5 py-3"><StatusBadge status={inv.status} /></td>
                    <td className="px-5 py-3 text-right space-x-2">
                      {inv.status === 'pending' && (
                        <>
                          <button type="button" onClick={() => void copyInviteLink(inv.invite_token)} className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline">
                            <Copy className="w-3.5 h-3.5" /> Copy Invite Link
                          </button>
                          <button type="button" onClick={() => void revokeInvitation(inv.id)} className="text-xs font-semibold text-[#DC2626] hover:underline">
                            Revoke
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Existing Teachers */}
      <div className="card-surface p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3.5" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search teachers..." className="input-field pl-10" />
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No active teacher accounts" description="Send a teacher invitation above to onboard faculty securely." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Faculty ID</th>
                  <th className="px-5 py-3">Name &amp; Email</th>
                  <th className="px-5 py-3">Department</th>
                  <th className="px-5 py-3">Approval</th>
                  <th className="px-5 py-3">Active</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {filtered.map((t) => (
                  <tr key={t.id}>
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{t.faculty_id}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium">{t.profile?.full_name}</p>
                      <p className="text-xs text-[#64748B]">{t.profile?.email}</p>
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      <p>{t.department?.name}</p>
                      {t.class_teacher_course_id && t.class_teacher_year && (
                        <span className="inline-block mt-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#818CF8]">
                          Class Teacher: {t.class_teacher_course?.code ?? 'Course'} &middot; {formatStudyYearLabel(t.class_teacher_year)}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3"><StatusBadge status={t.approval_status} /></td>
                    <td className="px-5 py-3"><StatusBadge status={t.is_active ? 'active' : 'inactive'} /></td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {t.approval_status !== 'approved' && (
                          <button type="button" onClick={() => void handleApproval(t, 'approved')} className="px-2.5 py-1 rounded text-xs font-semibold bg-emerald-50 text-[#059669]">
                            <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />Approve
                          </button>
                        )}
                        {t.approval_status === 'pending' && (
                          <button type="button" onClick={() => void handleApproval(t, 'rejected')} className="px-2.5 py-1 rounded text-xs font-semibold bg-red-50 text-[#DC2626]">
                            <XCircle className="w-3.5 h-3.5 inline mr-1" />Reject
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(t);
                            setEditForm({
                              faculty_id: t.faculty_id,
                              department_id: t.department_id,
                              designation: t.designation ?? '',
                              can_approve_leaves: t.can_approve_leaves ?? true,
                              can_edit_within_window: t.can_edit_within_window ?? true,
                              class_teacher_course_id: t.class_teacher_course_id ?? '',
                              class_teacher_year: t.class_teacher_year ? String(t.class_teacher_year) : '',
                            });
                          }}
                          className="p-1.5 rounded text-[#64748B] hover:bg-slate-100"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => setConfirmToggle(t)} className="p-1.5 rounded text-[#DC2626] hover:bg-red-50">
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

      {/* Invite Modal */}
      <Modal isOpen={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite Faculty Member">
        <form onSubmit={handleCreateInvite} className="space-y-4">
          <input type="text" required value={inviteForm.full_name} onChange={(e) => setInviteForm((f) => ({ ...f, full_name: e.target.value }))} placeholder="Full Name" className="input-field" />
          <input type="email" required value={inviteForm.email} onChange={(e) => setInviteForm((f) => ({ ...f, email: e.target.value }))} placeholder="Institutional Email" className="input-field" />
          <div className="grid grid-cols-2 gap-3">
            <input type="text" required value={inviteForm.faculty_id} onChange={(e) => setInviteForm((f) => ({ ...f, faculty_id: e.target.value }))} placeholder="Faculty ID (FAC-101)" className="input-field" />
            <select required value={inviteForm.department_id} onChange={(e) => setInviteForm((f) => ({ ...f, department_id: e.target.value }))} className="input-field">
              <option value="">Department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <input type="text" value={inviteForm.designation} onChange={(e) => setInviteForm((f) => ({ ...f, designation: e.target.value }))} placeholder="Designation" className="input-field" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setInviteOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={creatingInvite} className="btn-primary">{creatingInvite ? 'Creating...' : 'Create Invite'}</button>
          </div>
        </form>
      </Modal>

      {/* Bulk CSV Faculty Invite Modal */}
      <Modal isOpen={csvInviteOpen} onClose={() => setCsvInviteOpen(false)} title="Bulk CSV Faculty Invitations" subtitle="Columns: full_name, email, faculty_id, department_code">
        <div className="space-y-4">
          <input type="file" accept=".csv" onChange={(e) => void handleCsvFile(e)} className="input-field" />
          {csvCount > 0 && <p className="text-xs font-semibold text-[#059669]">Ready to create {csvCount} faculty invitation(s).</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCsvInviteOpen(false)} className="btn-secondary">Cancel</button>
            <button type="button" disabled={csvCount === 0} onClick={() => void handleConfirmCsvInvites()} className="btn-primary">Send Invitations</button>
          </div>
        </div>
      </Modal>

      {/* Edit Modal */}
      <Modal isOpen={Boolean(editing)} onClose={() => setEditing(null)} title="Edit Teacher & Permissions">
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <input type="text" required value={editForm.faculty_id} onChange={(e) => setEditForm((f) => ({ ...f, faculty_id: e.target.value }))} className="input-field" />
          <select required value={editForm.department_id} onChange={(e) => setEditForm((f) => ({ ...f, department_id: e.target.value }))} className="input-field">
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <input type="text" value={editForm.designation} onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))} className="input-field" />
          <div className="p-3 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] space-y-2 text-xs">
            <p className="font-semibold text-[#4F46E5]">Class Teacher Role (Optional)</p>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={editForm.class_teacher_course_id}
                onChange={(e) => setEditForm((f) => ({ ...f, class_teacher_course_id: e.target.value, class_teacher_year: '' }))}
                className="input-field"
              >
                <option value="">None</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                ))}
              </select>
              <select
                value={editForm.class_teacher_year}
                disabled={!editForm.class_teacher_course_id}
                onChange={(e) => setEditForm((f) => ({ ...f, class_teacher_year: e.target.value }))}
                className="input-field"
              >
                <option value="">Study Year</option>
                {Array.from(
                  { length: courses.find((c) => c.id === editForm.class_teacher_course_id)?.duration_years ?? 4 },
                  (_, i) => i + 1
                ).map((yr) => {
                  const holder = teachers.find(
                    (other) => other.class_teacher_course_id === editForm.class_teacher_course_id && other.class_teacher_year === yr && other.id !== editing?.id
                  );
                  return (
                    <option key={yr} value={String(yr)} disabled={Boolean(holder)}>
                      {formatStudyYearLabel(yr)}{holder ? ` (Taken)` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>
          <div className="space-y-2 p-3 rounded-xl elevated-surface text-xs">
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={editForm.can_approve_leaves}
                onChange={(e) => setEditForm((f) => ({ ...f, can_approve_leaves: e.target.checked }))}
              />
              Can review &amp; approve student leave applications
            </label>
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={editForm.can_edit_within_window}
                onChange={(e) => setEditForm((f) => ({ ...f, can_edit_within_window: e.target.checked }))}
              />
              Can edit attendance directly within institutional time window
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save</button>
          </div>
        </form>
      </Modal>

      {/* Toggle Active Modal */}
      <Modal
        isOpen={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        title={confirmToggle?.is_active ? 'Deactivate Teacher' : 'Reactivate Teacher'}
        footer={
          <>
            <button type="button" onClick={() => setConfirmToggle(null)} className="btn-secondary">Cancel</button>
            <button type="button" onClick={() => confirmToggle && void handleToggleActive(confirmToggle)} className="btn-primary bg-[#DC2626] hover:bg-red-700">Confirm</button>
          </>
        }
      >
        <p className="text-sm text-[#64748B]">Confirm status update for <strong>{confirmToggle?.profile?.full_name}</strong>?</p>
      </Modal>
    </div>
  );
}
