import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Plus, Trash2, Edit3 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type {
  AcademicYear,
  Batch,
  Course,
  Department,
  Division,
  LectureType,
  Semester,
  Subject,
  TimeSlot,
} from '../../types/database';

function StructureDeleteModal({
  target,
  entityTitle,
  tableName,
  rpcEntity,
  onClose,
  onDeleted,
}: {
  target: { id: string; name: string } | null;
  entityTitle: string;
  tableName: string;
  rpcEntity: 'department' | 'course' | 'academic_year' | 'semester' | 'division' | 'batch' | 'subject' | 'time_slot';
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { showToast } = useToast();
  const [forceCascade, setForceCascade] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [fkError, setFkError] = useState<string | null>(null);
  const [sessionCount, setSessionCount] = useState<number | null>(null);

  useEffect(() => {
    if (!target) return;
    setForceCascade(false);
    setFkError(null);
    setSessionCount(null);

    if (rpcEntity === 'subject') {
      supabase
        .from('attendance_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('subject_id', target.id)
        .then(({ count }) => {
          setSessionCount(count ?? 0);
        });
    }
  }, [target, rpcEntity]);

  const handleConfirmDelete = async () => {
    if (!target) return;
    setDeleting(true);
    setFkError(null);

    if (rpcEntity === 'subject' && forceCascade) {
      const { error } = await supabase.rpc('delete_subject_and_analytics', {
        p_subject_id: target.id,
      });
      setDeleting(false);
      if (error) {
        const needsMigration =
          error.message.toLowerCase().includes('could not find the function') ||
          error.message.toLowerCase().includes('does not exist');
        setFkError(
          needsMigration
            ? 'Please run migration supabase/migrations/009_subject_delete_analytics_cleanup.sql in Supabase SQL Editor first.'
            : error.message
        );
        return;
      }
      showToast(`Subject "${target.name}" & Attendance Analytics Deleted`, {
        message: 'Warning: All sessions, student marks, corrections, enrollments, and subject analytics were permanently removed.',
        variant: 'warning',
      });
      onClose();
      onDeleted();
      return;
    }

    if (forceCascade) {
      const { error } = await supabase.rpc('admin_cascade_delete_structure', {
        p_entity: rpcEntity,
        p_id: target.id,
      });
      setDeleting(false);
      if (error) {
        const needsMigration =
          error.message.toLowerCase().includes('could not find the function') ||
          error.message.toLowerCase().includes('does not exist');
        setFkError(
          needsMigration
            ? 'Please run migration supabase/migrations/009_subject_delete_analytics_cleanup.sql in Supabase SQL Editor first to enable Force Cascade Delete.'
            : error.message
        );
        return;
      }
      showToast(`${entityTitle} "${target.name}" & Linked Data Deleted`, {
        message: 'Warning: All dependent institutional records and attendance analytics under this item were permanently deleted.',
        variant: 'warning',
      });
      onClose();
      onDeleted();
      return;
    }

    const { error } = await supabase.from(tableName).delete().eq('id', target.id);
    setDeleting(false);
    if (error) {
      const isFk = error.code === '23503' || error.message.toLowerCase().includes('foreign key');
      setFkError(
        isFk
          ? rpcEntity === 'subject'
            ? `This subject has ${sessionCount ?? 'existing'} recorded attendance session(s) or student enrollments. Check "Delete subject & all attendance analytics" below to permanently wipe them.`
            : 'Blocked because other records (courses, subjects, students, or attendance sessions) reference this item. Delete child items first or check "Force delete linked child records" below.'
          : error.message
      );
      return;
    }

    showToast(`${entityTitle} "${target.name}" Deleted`, {
      message: 'Warning: This record has been permanently removed from the institution database.',
      variant: 'warning',
    });
    onClose();
    onDeleted();
  };

  return (
    <Modal
      isOpen={Boolean(target)}
      onClose={() => !deleting && onClose()}
      title={`Delete ${entityTitle}`}
      footer={
        <>
          <button type="button" disabled={deleting} onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleConfirmDelete()}
            className="btn-primary bg-[#EF4444] hover:bg-red-700"
          >
            {deleting ? 'Deleting...' : forceCascade ? 'Permanently Delete All' : 'Confirm Delete'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Important Deletion Warning:</strong> Removing <strong>{target?.name}</strong> is irreversible.
            {rpcEntity === 'subject' && sessionCount !== null
              ? ` This subject currently has ${sessionCount} recorded lecture session(s).`
              : ''}
          </span>
        </div>

        {fkError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-[#DC2626] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{fkError}</span>
          </div>
        )}

        <label className="flex items-start gap-2.5 p-3 rounded-xl elevated-surface cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={forceCascade}
            onChange={(e) => setForceCascade(e.target.checked)}
            className="mt-0.5 accent-[#EF4444]"
          />
          <span>
            {rpcEntity === 'subject' ? (
              <>
                <strong className="text-[#DC2626]">Also delete all attendance analytics for this subject</strong> — permanently wipes all attendance sessions, student attendance marks, correction logs, timetable slots, enrollments, and subject fine records.
              </>
            ) : (
              <>
                <strong className="text-[#DC2626]">Force delete linked child records</strong> — permanently deletes all dependent courses, semesters, subjects, students, teachers, timetables, fines, and attendance analytics under this {entityTitle.toLowerCase()}.
              </>
            )}
          </span>
        </label>
      </div>
    </Modal>
  );
}

export function AdminDepartmentsPage() {
  const { showToast } = useToast();
  const [items, setItems] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [form, setForm] = useState({ code: '', name: '', head_name: '' });
  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('departments').select('*').order('code');
    if (data) setItems(data as Department[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { code: form.code.trim().toUpperCase(), name: form.name.trim(), head_name: form.head_name.trim() || null };
    const { error } = editing
      ? await supabase.from('departments').update(payload).eq('id', editing.id)
      : await supabase.from('departments').insert(payload);
    if (error) {
      showToast('Save failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(editing ? 'Department updated' : 'Department created', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Manage Departments</h1>
          <p className="text-sm text-[#64748B]">Organize academic departments and department heads.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setForm({ code: '', name: '', head_name: '' });
            setModalOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="w-4 h-4" />
          Add Department
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Code</th>
                <th className="px-5 py-3">Department Name</th>
                <th className="px-5 py-3">Head of Department</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {items.map((d) => (
                <tr key={d.id}>
                  <td className="px-5 py-3 font-mono font-semibold text-xs">{d.code}</td>
                  <td className="px-5 py-3 font-medium">{d.name}</td>
                  <td className="px-5 py-3 text-[#64748B]">{d.head_name ?? '--'}</td>
                  <td className="px-5 py-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(d);
                        setForm({ code: d.code, name: d.name, head_name: d.head_name ?? '' });
                        setModalOpen(true);
                      }}
                      className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(d)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Department' : 'Add Department'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Code</label>
            <input type="text" required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} className="input-field" placeholder="CSE" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Name</label>
            <input type="text" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="input-field" placeholder="Computer Science & Engineering" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Department Head</label>
            <input type="text" value={form.head_name} onChange={(e) => setForm((f) => ({ ...f, head_name: e.target.value }))} className="input-field" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save</button>
          </div>
        </form>
      </Modal>

      <StructureDeleteModal
        target={deleteTarget}
        entityTitle="Department"
        tableName="departments"
        rpcEntity="department"
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />
    </div>
  );
}

export function AdminCoursesPage() {
  const { showToast } = useToast();
  const [courses, setCourses] = useState<Course[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ department_id: '', code: '', name: '', duration_years: 4 });
  const [editing, setEditing] = useState<Course | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Course | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [cRes, dRes] = await Promise.all([
      supabase.from('courses').select('*, department:departments(name, code)').order('code'),
      supabase.from('departments').select('*').order('name'),
    ]);
    if (cRes.data) setCourses(cRes.data as Course[]);
    if (dRes.data) setDepartments(dRes.data as Department[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { ...form, code: form.code.trim().toUpperCase(), name: form.name.trim() };
    const { error } = editing
      ? await supabase.from('courses').update(payload).eq('id', editing.id)
      : await supabase.from('courses').insert(payload);
    if (error) {
      showToast('Save failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(editing ? 'Course updated' : 'Course created', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Manage Courses</h1>
          <p className="text-sm text-[#64748B]">Degree programs mapped to departments.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setForm({ department_id: departments[0]?.id ?? '', code: '', name: '', duration_years: 4 });
            setModalOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="w-4 h-4" />
          Add Course
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Code</th>
                <th className="px-5 py-3">Course Name</th>
                <th className="px-5 py-3">Department</th>
                <th className="px-5 py-3">Duration</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {courses.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-3 font-mono text-xs font-semibold">{c.code}</td>
                  <td className="px-5 py-3 font-medium">{c.name}</td>
                  <td className="px-5 py-3 text-[#64748B]">{c.department?.name}</td>
                  <td className="px-5 py-3">{c.duration_years} yrs</td>
                  <td className="px-5 py-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(c);
                        setForm({ department_id: c.department_id, code: c.code, name: c.name, duration_years: c.duration_years });
                        setModalOpen(true);
                      }}
                      className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StructureDeleteModal
        target={deleteTarget}
        entityTitle="Course"
        tableName="courses"
        rpcEntity="course"
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Course' : 'Add Course'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Department</label>
            <select required value={form.department_id} onChange={(e) => setForm((f) => ({ ...f, department_id: e.target.value }))} className="input-field">
              <option value="">Select Department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Course Code</label>
            <input type="text" required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} className="input-field" placeholder="BTECH-CSE" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Course Name</label>
            <input type="text" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="input-field" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Duration (Years)</label>
            <input type="number" min={1} max={6} required value={form.duration_years} onChange={(e) => setForm((f) => ({ ...f, duration_years: Number(e.target.value) }))} className="input-field" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminAcademicYearsPage() {
  const { showToast } = useToast();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ label: '', start_date: '', end_date: '', is_current: false });
  const [deleteTarget, setDeleteTarget] = useState<AcademicYear | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('academic_years').select('*').order('label', { ascending: false });
    if (data) setYears(data as AcademicYear[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('academic_years').insert({ ...form, label: form.label.trim() });
    if (error) {
      showToast('Failed to add academic year', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Academic year created', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  const toggleCurrent = async (id: string) => {
    await supabase.from('academic_years').update({ is_current: false }).neq('id', id);
    await supabase.from('academic_years').update({ is_current: true }).eq('id', id);
    showToast('Current academic year updated', { variant: 'success' });
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Academic Years</h1>
          <p className="text-sm text-[#64748B]">Configure institutional academic year cycles.</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="btn-primary">
          <Plus className="w-4 h-4" />
          Add Academic Year
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={3} />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Label</th>
                <th className="px-5 py-3">Start Date</th>
                <th className="px-5 py-3">End Date</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {years.map((y) => (
                <tr key={y.id}>
                  <td className="px-5 py-3 font-semibold">{y.label}</td>
                  <td className="px-5 py-3">{y.start_date}</td>
                  <td className="px-5 py-3">{y.end_date}</td>
                  <td className="px-5 py-3"><StatusBadge status={y.is_current ? 'active' : 'inactive'} label={y.is_current ? 'Current' : 'Archived'} /></td>
                  <td className="px-5 py-3 text-right space-x-2">
                    {!y.is_current && (
                      <button type="button" onClick={() => void toggleCurrent(y.id)} className="text-xs font-semibold text-[#4F46E5] hover:underline">
                        Set Current
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(y)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StructureDeleteModal
        target={deleteTarget ? { id: deleteTarget.id, name: deleteTarget.label } : null}
        entityTitle="Academic Year"
        tableName="academic_years"
        rpcEntity="academic_year"
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Add Academic Year">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Label (e.g. 2026-27)</label>
            <input type="text" required value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} className="input-field" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Start Date</label>
              <input type="date" required value={form.start_date} onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))} className="input-field" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">End Date</label>
              <input type="date" required value={form.end_date} onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))} className="input-field" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminSemestersPage() {
  const { showToast } = useToast();
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ course_id: '', academic_year_id: '', semester_number: 1, name: '', is_active: true });
  const [deleteTarget, setDeleteTarget] = useState<Semester | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [sRes, cRes, yRes] = await Promise.all([
      supabase.from('semesters').select('*, course:courses(name, code), academic_year:academic_years(label)').order('semester_number'),
      supabase.from('courses').select('*').order('name'),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
    ]);
    if (sRes.data) setSemesters(sRes.data as Semester[]);
    if (cRes.data) setCourses(cRes.data as Course[]);
    if (yRes.data) setYears(yRes.data as AcademicYear[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('semesters').insert({ ...form, name: form.name.trim() });
    if (error) {
      showToast('Failed to create semester', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Semester created', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Manage Semesters</h1>
          <p className="text-sm text-[#64748B]">Configure semesters per course and academic year.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm({ course_id: courses[0]?.id ?? '', academic_year_id: years[0]?.id ?? '', semester_number: 1, name: 'Semester 1', is_active: true });
            setModalOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="w-4 h-4" />
          Add Semester
        </button>
      </div>

      {loading ? <TableSkeleton rows={4} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Course</th>
                <th className="px-5 py-3">Academic Year</th>
                <th className="px-5 py-3">Sem #</th>
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {semesters.map((s) => (
                <tr key={s.id}>
                  <td className="px-5 py-3 font-medium">{s.course?.code}</td>
                  <td className="px-5 py-3">{s.academic_year?.label}</td>
                  <td className="px-5 py-3">{s.semester_number}</td>
                  <td className="px-5 py-3">{s.name}</td>
                  <td className="px-5 py-3"><StatusBadge status={s.is_active ? 'active' : 'inactive'} /></td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StructureDeleteModal
        target={deleteTarget}
        entityTitle="Semester"
        tableName="semesters"
        rpcEntity="semester"
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Add Semester">
        <form onSubmit={handleCreate} className="space-y-4">
          <select required value={form.course_id} onChange={(e) => setForm((f) => ({ ...f, course_id: e.target.value }))} className="input-field">
            <option value="">Select Course</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select required value={form.academic_year_id} onChange={(e) => setForm((f) => ({ ...f, academic_year_id: e.target.value }))} className="input-field">
            <option value="">Select Academic Year</option>
            {years.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}
          </select>
          <input type="number" min={1} max={12} required value={form.semester_number} onChange={(e) => setForm((f) => ({ ...f, semester_number: Number(e.target.value) }))} className="input-field" placeholder="Semester Number" />
          <input type="text" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="input-field" placeholder="Semester Name" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminDivisionsPage() {
  const { showToast } = useToast();
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [form, setForm] = useState({ semester_id: '', name: '', capacity: 60 });
  const [batchForm, setBatchForm] = useState({ division_id: '', name: '', capacity: 25 });
  const [deleteDivisionTarget, setDeleteDivisionTarget] = useState<Division | null>(null);
  const [deleteBatchTarget, setDeleteBatchTarget] = useState<Batch | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [dRes, bRes, sRes] = await Promise.all([
      supabase.from('divisions').select('*, semester:semesters(name, course:courses(code))').order('name'),
      supabase.from('batches').select('*, division:divisions(name)').order('name'),
      supabase.from('semesters').select('*, course:courses(code)').order('semester_number'),
    ]);
    if (dRes.data) setDivisions(dRes.data as Division[]);
    if (bRes.data) setBatches(bRes.data as Batch[]);
    if (sRes.data) setSemesters(sRes.data as Semester[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('divisions').insert({ ...form, name: form.name.trim() });
    if (error) {
      showToast('Failed to add division', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Division added', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('batches').insert({ ...batchForm, name: batchForm.name.trim() });
    if (error) {
      showToast('Failed to add practical batch', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Practical batch added', { variant: 'success' });
    setBatchModalOpen(false);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Manage Divisions &amp; Practical Batches</h1>
          <p className="text-sm text-[#64748B]">Create class divisions/sections and lab practical batches.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setBatchForm({ division_id: divisions[0]?.id ?? '', name: 'Batch A1', capacity: 25 });
              setBatchModalOpen(true);
            }}
            className="btn-secondary"
          >
            <Plus className="w-4 h-4" /> Add Batch
          </button>
          <button
            type="button"
            onClick={() => {
              setForm({ semester_id: semesters[0]?.id ?? '', name: 'Division A', capacity: 60 });
              setModalOpen(true);
            }}
            className="btn-primary"
          >
            <Plus className="w-4 h-4" />
            Add Division
          </button>
        </div>
      </div>

      {loading ? <TableSkeleton rows={4} /> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="card-surface overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-sm">Divisions</div>
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Division Name</th>
                  <th className="px-5 py-3">Course &amp; Semester</th>
                  <th className="px-5 py-3">Capacity</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {divisions.map((d) => (
                  <tr key={d.id}>
                    <td className="px-5 py-3 font-medium">{d.name}</td>
                    <td className="px-5 py-3 text-[#64748B]">{d.semester?.course?.code} &middot; {d.semester?.name}</td>
                    <td className="px-5 py-3">{d.capacity}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteDivisionTarget(d)}
                        className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card-surface overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-sm">Practical Batches</div>
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Batch</th>
                  <th className="px-5 py-3">Division</th>
                  <th className="px-5 py-3">Capacity</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="px-5 py-3 font-medium">{b.name}</td>
                    <td className="px-5 py-3 text-[#64748B]">{b.division?.name}</td>
                    <td className="px-5 py-3">{b.capacity}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteBatchTarget(b)}
                        className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
                {batches.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-6 text-center text-xs text-[#64748B]">No practical batches defined yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Add Division">
        <form onSubmit={handleCreate} className="space-y-4">
          <select required value={form.semester_id} onChange={(e) => setForm((f) => ({ ...f, semester_id: e.target.value }))} className="input-field">
            <option value="">Select Semester</option>
            {semesters.map((s) => <option key={s.id} value={s.id}>{s.course?.code} - {s.name}</option>)}
          </select>
          <input type="text" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="input-field" placeholder="Division A" />
          <input type="number" min={1} required value={form.capacity} onChange={(e) => setForm((f) => ({ ...f, capacity: Number(e.target.value) }))} className="input-field" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={batchModalOpen} onClose={() => setBatchModalOpen(false)} title="Add Practical Batch">
        <form onSubmit={handleCreateBatch} className="space-y-4">
          <select required value={batchForm.division_id} onChange={(e) => setBatchForm((f) => ({ ...f, division_id: e.target.value }))} className="input-field">
            <option value="">Select Division</option>
            {divisions.map((d) => <option key={d.id} value={d.id}>{d.semester?.course?.code} - {d.name}</option>)}
          </select>
          <input type="text" required value={batchForm.name} onChange={(e) => setBatchForm((f) => ({ ...f, name: e.target.value }))} className="input-field" placeholder="Batch A1" />
          <input type="number" min={1} required value={batchForm.capacity} onChange={(e) => setBatchForm((f) => ({ ...f, capacity: Number(e.target.value) }))} className="input-field" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBatchModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create Batch</button>
          </div>
        </form>
      </Modal>

      <StructureDeleteModal
        target={deleteDivisionTarget}
        entityTitle="Division"
        tableName="divisions"
        rpcEntity="division"
        onClose={() => setDeleteDivisionTarget(null)}
        onDeleted={() => void load()}
      />
      <StructureDeleteModal
        target={deleteBatchTarget}
        entityTitle="Practical Batch"
        tableName="batches"
        rpcEntity="batch"
        onClose={() => setDeleteBatchTarget(null)}
        onDeleted={() => void load()}
      />
    </div>
  );
}

export function AdminSubjectsPage() {
  const { showToast } = useToast();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Subject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null);
  const [form, setForm] = useState({
    department_id: '',
    course_id: '',
    semester_id: '',
    code: '',
    name: '',
    credits: 4,
    lecture_type: 'Theory' as LectureType,
    total_planned_lectures: 40,
  });

  const load = useCallback(async () => {
    setLoading(true);
    const [subRes, dRes, cRes, sRes] = await Promise.all([
      supabase.from('subjects').select('*, department:departments(code), course:courses(code), semester:semesters(name)').order('code'),
      supabase.from('departments').select('*').order('name'),
      supabase.from('courses').select('*').order('name'),
      supabase.from('semesters').select('*').order('semester_number'),
    ]);
    if (subRes.data) setSubjects(subRes.data as Subject[]);
    if (dRes.data) setDepartments(dRes.data as Department[]);
    if (cRes.data) setCourses(cRes.data as Course[]);
    if (sRes.data) setSemesters(sRes.data as Semester[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      ...form,
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
    };
    const { error } = editing
      ? await supabase.from('subjects').update(payload).eq('id', editing.id)
      : await supabase.from('subjects').insert(payload);
    if (error) {
      showToast(editing ? 'Failed to update subject' : 'Failed to create subject', { message: error.message, variant: 'error' });
      return;
    }
    showToast(editing ? 'Subject updated' : 'Subject created', { variant: 'success' });
    setModalOpen(false);
    setEditing(null);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Manage Subjects</h1>
          <p className="text-sm text-[#64748B]">View, create, and update subjects (including faculty-added subjects).</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setForm({
              department_id: departments[0]?.id ?? '',
              course_id: courses[0]?.id ?? '',
              semester_id: semesters[0]?.id ?? '',
              code: '',
              name: '',
              credits: 4,
              lecture_type: 'Theory',
              total_planned_lectures: 40,
            });
            setModalOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="w-4 h-4" />
          Add Subject
        </button>
      </div>

      {loading ? <TableSkeleton rows={5} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Code</th>
                <th className="px-5 py-3">Subject Name</th>
                <th className="px-5 py-3">Course / Sem</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Planned Lectures</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {subjects.map((sub) => (
                <tr key={sub.id}>
                  <td className="px-5 py-3 font-mono font-semibold text-xs">{sub.code}</td>
                  <td className="px-5 py-3 font-medium">
                    {sub.name}
                    {sub.created_by_teacher_id && (
                      <span className="ml-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60">
                        Faculty Added
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-xs text-[#64748B]">{sub.course?.code} &middot; {sub.semester?.name}</td>
                  <td className="px-5 py-3"><StatusBadge status={sub.lecture_type} /></td>
                  <td className="px-5 py-3">{sub.total_planned_lectures ?? 'Not set'}</td>
                  <td className="px-5 py-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(sub);
                        setForm({
                          department_id: sub.department_id,
                          course_id: sub.course_id,
                          semester_id: sub.semester_id,
                          code: sub.code,
                          name: sub.name,
                          credits: sub.credits,
                          lecture_type: sub.lecture_type,
                          total_planned_lectures: sub.total_planned_lectures ?? 40,
                        });
                        setModalOpen(true);
                      }}
                      title="Edit subject"
                      className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(sub)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StructureDeleteModal
        target={deleteTarget}
        entityTitle="Subject"
        tableName="subjects"
        rpcEntity="subject"
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />

      <Modal isOpen={modalOpen} onClose={() => { setModalOpen(false); setEditing(null); }} title={editing ? 'Edit Subject' : 'Add Subject'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <select required value={form.department_id} onChange={(e) => setForm((f) => ({ ...f, department_id: e.target.value }))} className="input-field">
              <option value="">Department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select required value={form.course_id} onChange={(e) => setForm((f) => ({ ...f, course_id: e.target.value }))} className="input-field">
              <option value="">Course</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <select required value={form.semester_id} onChange={(e) => setForm((f) => ({ ...f, semester_id: e.target.value }))} className="input-field">
            <option value="">Semester</option>
            {semesters.filter((s) => !form.course_id || s.course_id === form.course_id).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input type="text" required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} className="input-field" placeholder="Subject Code (CS501)" />
            <select value={form.lecture_type} onChange={(e) => setForm((f) => ({ ...f, lecture_type: e.target.value as LectureType }))} className="input-field">
              <option value="Theory">Theory</option>
              <option value="Practical">Practical</option>
              <option value="Tutorial">Tutorial</option>
            </select>
          </div>
          <input type="text" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="input-field" placeholder="Subject Name" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Credits</label>
              <input type="number" min={1} max={10} value={form.credits} onChange={(e) => setForm((f) => ({ ...f, credits: Number(e.target.value) }))} className="input-field" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Planned Lectures</label>
              <input type="number" min={0} value={form.total_planned_lectures} onChange={(e) => setForm((f) => ({ ...f, total_planned_lectures: Number(e.target.value) }))} className="input-field" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setModalOpen(false); setEditing(null); }} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">{editing ? 'Save Changes' : 'Create Subject'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminTimeSlotsPage() {
  const { showToast } = useToast();
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ label: '', start_time: '09:00', end_time: '10:00', sort_order: 1 });
  const [deleteTarget, setDeleteTarget] = useState<TimeSlot | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('time_slots').select('*').order('sort_order');
    if (data) setSlots(data as TimeSlot[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('time_slots').insert({ ...form, label: form.label.trim() });
    if (error) {
      showToast('Failed to add time slot', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Time slot created', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  const toggleSlot = async (slot: TimeSlot) => {
    await supabase.from('time_slots').update({ is_active: !slot.is_active }).eq('id', slot.id);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Lecture Time Slots</h1>
          <p className="text-sm text-[#64748B]">Configure institutional lecture hours used in timetables and attendance marking.</p>
        </div>
        <button type="button" onClick={() => { setForm({ label: `Slot ${slots.length + 1}`, start_time: '09:00', end_time: '10:00', sort_order: slots.length + 1 }); setModalOpen(true); }} className="btn-primary">
          <Plus className="w-4 h-4" />
          Add Time Slot
        </button>
      </div>

      {loading ? <TableSkeleton rows={4} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Order</th>
                <th className="px-5 py-3">Label</th>
                <th className="px-5 py-3">Start</th>
                <th className="px-5 py-3">End</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Toggle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {slots.map((s) => (
                <tr key={s.id}>
                  <td className="px-5 py-3">{s.sort_order}</td>
                  <td className="px-5 py-3 font-medium">{s.label}</td>
                  <td className="px-5 py-3 font-mono text-xs">{s.start_time}</td>
                  <td className="px-5 py-3 font-mono text-xs">{s.end_time}</td>
                  <td className="px-5 py-3"><StatusBadge status={s.is_active ? 'active' : 'inactive'} /></td>
                  <td className="px-5 py-3 text-right space-x-2">
                    <button type="button" onClick={() => void toggleSlot(s)} className="text-xs font-semibold text-[#4F46E5] hover:underline">
                      {s.is_active ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StructureDeleteModal
        target={deleteTarget ? { id: deleteTarget.id, name: deleteTarget.label } : null}
        entityTitle="Time Slot"
        tableName="time_slots"
        rpcEntity="time_slot"
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Add Time Slot">
        <form onSubmit={handleSave} className="space-y-4">
          <input type="text" required value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} className="input-field" placeholder="Slot 1 (09:00 - 10:00)" />
          <div className="grid grid-cols-2 gap-3">
            <input type="time" required value={form.start_time} onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))} className="input-field" />
            <input type="time" required value={form.end_time} onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))} className="input-field" />
          </div>
          <input type="number" min={1} required value={form.sort_order} onChange={(e) => setForm((f) => ({ ...f, sort_order: Number(e.target.value) }))} className="input-field" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Create</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
