import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Edit3, Plus, Trash2, Users } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { TableSkeleton } from '../../components/ui/Skeleton';
import type {
  AcademicYear,
  Division,
  Semester,
  Student,
  Subject,
  Teacher,
  TeacherSubjectAssignment,
} from '../../types/database';

export function AdminAllocationsPage() {
  const { showToast } = useToast();
  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);

  const [allocModalOpen, setAllocModalOpen] = useState(false);
  const [editingAlloc, setEditingAlloc] = useState<TeacherSubjectAssignment | null>(null);
  const [allocForm, setAllocForm] = useState({
    teacher_id: '',
    subject_id: '',
    division_id: '',
    academic_year_id: '',
    semester_id: '',
  });

  const [enrollModalOpen, setEnrollModalOpen] = useState(false);
  const [enrollForm, setEnrollForm] = useState({ division_id: '', subject_id: '' });
  const [enrolling, setEnrolling] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TeacherSubjectAssignment | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [aRes, tRes, subRes, divRes, semRes, ayRes] = await Promise.all([
      supabase
        .from('teacher_subject_assignments')
        .select(
          '*, teacher:teachers(id, faculty_id, profile:profiles!teachers_profile_id_fkey(full_name)), subject:subjects(code, name), division:divisions(name), semester:semesters(name), academic_year:academic_years(label)'
        )
        .order('created_at', { ascending: false }),
      supabase.from('teachers').select('*, profile:profiles!teachers_profile_id_fkey(full_name)').eq('approval_status', 'approved').eq('is_active', true),
      supabase.from('subjects').select('*').order('code'),
      supabase.from('divisions').select('*, semester:semesters(id, name, academic_year_id)').order('name'),
      supabase.from('semesters').select('*').order('semester_number'),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
    ]);
    if (aRes.data) setAssignments(aRes.data as TeacherSubjectAssignment[]);
    if (tRes.data) setTeachers(tRes.data as Teacher[]);
    if (subRes.data) setSubjects(subRes.data as Subject[]);
    if (divRes.data) setDivisions(divRes.data as Division[]);
    if (semRes.data) setSemesters(semRes.data as Semester[]);
    if (ayRes.data) setYears(ayRes.data as AcademicYear[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAssignTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = editingAlloc
      ? await supabase.from('teacher_subject_assignments').update(allocForm).eq('id', editingAlloc.id)
      : await supabase.from('teacher_subject_assignments').insert(allocForm);
    if (error) {
      showToast(editingAlloc ? 'Update failed' : 'Allocation failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(editingAlloc ? 'Allocation updated' : 'Teacher assigned to subject and class', { variant: 'success' });
    setAllocModalOpen(false);
    setEditingAlloc(null);
    void load();
  };

  const handleBulkEnrollDivision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollForm.division_id || !enrollForm.subject_id) return;
    setEnrolling(true);

    const { data: divStudents } = await supabase
      .from('students')
      .select('id, division_id, academic_year_id, semester_id')
      .eq('division_id', enrollForm.division_id)
      .eq('is_active', true);

    const studentsList = (divStudents as Student[] | null) ?? [];
    if (studentsList.length === 0) {
      setEnrolling(false);
      showToast('No active students in selected division', { variant: 'warning' });
      return;
    }

    const rows = studentsList.map((st) => ({
      student_id: st.id,
      subject_id: enrollForm.subject_id,
      division_id: st.division_id,
      academic_year_id: st.academic_year_id,
      semester_id: st.semester_id,
      status: 'active',
    }));

    const { error } = await supabase
      .from('student_enrollments')
      .upsert(rows, { onConflict: 'student_id,subject_id,academic_year_id,semester_id' });

    setEnrolling(false);
    if (error) {
      showToast('Enrollment failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Enrolled ${rows.length} student(s) in subject`, { variant: 'success' });
    setEnrollModalOpen(false);
  };

  const handleDeleteAllocation = async () => {
    if (!deleteTarget) return;
    const { error } = await supabase.from('teacher_subject_assignments').delete().eq('id', deleteTarget.id);
    if (error) {
      showToast('Remove failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Subject Allocation Removed', {
      message: `Warning: ${deleteTarget.teacher?.profile?.full_name ?? 'Faculty'} was unassigned from ${deleteTarget.subject?.code ?? 'subject'}.`,
      variant: 'warning',
    });
    setDeleteTarget(null);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Subject Allocation &amp; Enrollment</h1>
          <p className="text-sm text-[#64748B]">
            Assign approved teachers to subjects and classes, and enroll division students into subjects.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" onClick={() => setEnrollModalOpen(true)} className="btn-secondary">
            <Users className="w-4 h-4" />
            Enroll Division Students
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingAlloc(null);
              setAllocForm({
                teacher_id: teachers[0]?.id ?? '',
                subject_id: subjects[0]?.id ?? '',
                division_id: divisions[0]?.id ?? '',
                academic_year_id: years[0]?.id ?? '',
                semester_id: semesters[0]?.id ?? '',
              });
              setAllocModalOpen(true);
            }}
            className="btn-primary"
          >
            <Plus className="w-4 h-4" />
            Assign Teacher
          </button>
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Teacher</th>
                <th className="px-5 py-3">Subject</th>
                <th className="px-5 py-3">Division</th>
                <th className="px-5 py-3">Semester / Year</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {assignments.map((a) => (
                <tr key={a.id}>
                  <td className="px-5 py-3">
                    <p className="font-medium">{a.teacher?.profile?.full_name}</p>
                    <p className="text-xs text-[#64748B]">{a.teacher?.faculty_id}</p>
                  </td>
                  <td className="px-5 py-3">
                    <span className="font-mono text-xs font-semibold mr-1.5">{a.subject?.code}</span>
                    {a.subject?.name}
                  </td>
                  <td className="px-5 py-3">{a.division?.name}</td>
                  <td className="px-5 py-3 text-xs text-[#64748B]">
                    {a.semester?.name} &middot; {a.academic_year?.label}
                  </td>
                  <td className="px-5 py-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAlloc(a);
                        setAllocForm({
                          teacher_id: a.teacher_id,
                          subject_id: a.subject_id,
                          division_id: a.division_id,
                          academic_year_id: a.academic_year_id,
                          semester_id: a.semester_id,
                        });
                        setAllocModalOpen(true);
                      }}
                      title="Edit or reassign"
                      className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(a)}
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

      <Modal
        isOpen={allocModalOpen}
        onClose={() => {
          setAllocModalOpen(false);
          setEditingAlloc(null);
        }}
        title={editingAlloc ? 'Edit / Reassign Subject Allocation' : 'Assign Teacher to Subject & Class'}
      >
        <form onSubmit={handleAssignTeacher} className="space-y-4">
          <select required value={allocForm.teacher_id} onChange={(e) => setAllocForm((f) => ({ ...f, teacher_id: e.target.value }))} className="input-field">
            <option value="">Select Approved Teacher</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.profile?.full_name} ({t.faculty_id})</option>)}
          </select>
          <select required value={allocForm.subject_id} onChange={(e) => setAllocForm((f) => ({ ...f, subject_id: e.target.value }))} className="input-field">
            <option value="">Select Subject</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} - {s.name}</option>)}
          </select>
          <select required value={allocForm.academic_year_id} onChange={(e) => setAllocForm((f) => ({ ...f, academic_year_id: e.target.value }))} className="input-field">
            <option value="">Academic Year</option>
            {years.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}
          </select>
          <select required value={allocForm.semester_id} onChange={(e) => setAllocForm((f) => ({ ...f, semester_id: e.target.value }))} className="input-field">
            <option value="">Semester</option>
            {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select required value={allocForm.division_id} onChange={(e) => setAllocForm((f) => ({ ...f, division_id: e.target.value }))} className="input-field">
            <option value="">Division</option>
            {divisions.filter((d) => !allocForm.semester_id || d.semester_id === allocForm.semester_id).map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAllocModalOpen(false);
                setEditingAlloc(null);
              }}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary">{editingAlloc ? 'Save Changes' : 'Assign'}</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={enrollModalOpen} onClose={() => setEnrollModalOpen(false)} title="Bulk Enroll Division in Subject">
        <form onSubmit={handleBulkEnrollDivision} className="space-y-4">
          <select required value={enrollForm.division_id} onChange={(e) => setEnrollForm((f) => ({ ...f, division_id: e.target.value }))} className="input-field">
            <option value="">Select Division</option>
            {divisions.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.semester?.name})</option>)}
          </select>
          <select required value={enrollForm.subject_id} onChange={(e) => setEnrollForm((f) => ({ ...f, subject_id: e.target.value }))} className="input-field">
            <option value="">Select Subject</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} - {s.name}</option>)}
          </select>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEnrollModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={enrolling} className="btn-primary">
              {enrolling ? 'Enrolling...' : 'Enroll All Active Students'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Remove Subject Allocation"
        footer={
          <>
            <button type="button" onClick={() => setDeleteTarget(null)} className="btn-secondary">Cancel</button>
            <button type="button" onClick={() => void handleDeleteAllocation()} className="btn-primary bg-[#EF4444] hover:bg-red-700">Remove</button>
          </>
        }
      >
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Warning:</strong> Removing <strong>{deleteTarget?.teacher?.profile?.full_name}</strong> from <strong>{deleteTarget?.subject?.name}</strong> ({deleteTarget?.division?.name}) revokes their ability to mark new attendance for this class.
          </span>
        </div>
      </Modal>
    </div>
  );
}
