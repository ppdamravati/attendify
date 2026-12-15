import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, FileCheck2, Plus, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { FileUploadField } from '../../components/ui/FileUploadField';
import { LeaveWorkflowCardDetails, computeInclusiveLeaveDays } from '../../components/shared/LeaveWorkflowCard';
import { formatStudyYearLabel, getTodayInKolkata, getYearOfStudyFromSemester } from '../../utils/attendance';
import type { LeaveApplication, LeaveType, Teacher } from '../../types/database';

interface ClassTeacherOption {
  id: string;
  name: string;
  facultyId: string;
  subjectLabel: string;
}

export function StudentLeavesPage() {
  const { student } = useAuth();
  const { showToast } = useToast();
  const [leaves, setLeaves] = useState<LeaveApplication[]>([]);
  const [designatedClassTeacher, setDesignatedClassTeacher] = useState<Teacher | null>(null);
  const [classTeachers, setClassTeachers] = useState<ClassTeacherOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const studyYear = getYearOfStudyFromSemester(student?.semester?.semester_number);

  const today = getTodayInKolkata();
  const [form, setForm] = useState({
    leave_type: 'medical' as LeaveType,
    start_date: today,
    end_date: today,
    assigned_teacher_id: '',
    reason: '',
    document_url: '',
  });

  const load = useCallback(async () => {
    if (!student) return;
    setLoading(true);
    const [lRes, ctRes, tRes] = await Promise.all([
      supabase
        .from('leave_applications')
        .select(
          `*, student:students(full_name, roll_number, division:divisions(name), course:courses(code)),
           assigned_teacher:teachers(id, faculty_id, profile:profiles!teachers_profile_id_fkey(full_name)),
           teacher_reviewer:profiles!leave_applications_teacher_reviewed_by_fkey(full_name),
           hod_reviewer:profiles!leave_applications_hod_reviewed_by_fkey(full_name)`
        )
        .eq('student_id', student.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('teachers')
        .select('*, profile:profiles!teachers_profile_id_fkey(full_name)')
        .eq('class_teacher_course_id', student.course_id)
        .eq('class_teacher_year', studyYear)
        .eq('approval_status', 'approved')
        .eq('is_active', true)
        .maybeSingle(),
      supabase
        .from('teacher_subject_assignments')
        .select('teacher_id, subject:subjects(code), teacher:teachers(id, faculty_id, profile:profiles!teachers_profile_id_fkey(full_name))')
        .eq('division_id', student.division_id),
    ]);
    if (lRes.data) setLeaves(lRes.data as LeaveApplication[]);
    setDesignatedClassTeacher((ctRes.data as Teacher | null) ?? null);
    if (tRes.data) {
      const map = new Map<string, ClassTeacherOption>();
      (
        tRes.data as unknown as Array<{
          teacher_id: string;
          subject: { code: string } | null;
          teacher: { id: string; faculty_id: string; profile: { full_name: string } | null } | null;
        }>
      ).forEach((row) => {
        if (!row.teacher) return;
        const existing = map.get(row.teacher.id);
        const subCode = row.subject?.code ?? '';
        if (existing) {
          if (subCode && !existing.subjectLabel.includes(subCode)) {
            existing.subjectLabel += `, ${subCode}`;
          }
        } else {
          map.set(row.teacher.id, {
            id: row.teacher.id,
            name: row.teacher.profile?.full_name ?? row.teacher.faculty_id,
            facultyId: row.teacher.faculty_id,
            subjectLabel: subCode,
          });
        }
      });
      setClassTeachers([...map.values()]);
    }
    setLoading(false);
  }, [student, studyYear]);

  useEffect(() => {
    void load();
  }, [load]);

  const requestedDays = computeInclusiveLeaveDays(form.start_date, form.end_date);
  const needsHod = requestedDays > 5;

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
      assigned_teacher_id: designatedClassTeacher?.id || form.assigned_teacher_id || classTeachers[0]?.id || null,
      reason: form.reason.trim(),
      document_url: form.document_url.trim() || null,
    });
    setSaving(false);
    if (error) {
      showToast('Leave submission failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Leave sent to Class Teacher', {
      message: needsHod
        ? `${requestedDays} days requested: after Class Teacher approval, it will automatically forward to your HOD for final leave approval.`
        : `${requestedDays} day(s): Class Teacher approval grants final leave.`,
      variant: 'success',
    });
    setModalOpen(false);
    setForm({ leave_type: 'medical', start_date: today, end_date: today, assigned_teacher_id: '', reason: '', document_url: '' });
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
            Requests go to your Class Teacher first. Leaves exceeding 5 days automatically forward to your HOD after Class Teacher approval.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm((f) => ({ ...f, assigned_teacher_id: designatedClassTeacher?.id ?? classTeachers[0]?.id ?? '' }));
            setModalOpen(true);
          }}
          className="btn-primary"
        >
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
        <div className="space-y-3">
          {leaves.map((l) => (
            <div key={l.id} className="card-surface p-5 space-y-3">
              <LeaveWorkflowCardDetails leave={l} />
              {l.status === 'pending' && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleCancel(l.id)}
                    className="btn-secondary text-xs px-3 py-1.5 min-h-[36px] text-[#DC2626]"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Cancel Pending Request
                  </button>
                </div>
              )}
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
          {designatedClassTeacher ? (
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs space-y-0.5">
              <p className="font-semibold text-[#059669]">
                Auto-Selected Class Teacher ({formatStudyYearLabel(studyYear)})
              </p>
              <p>
                <strong>{designatedClassTeacher.profile?.full_name ?? designatedClassTeacher.faculty_id}</strong> ({designatedClassTeacher.faculty_id})
              </p>
            </div>
          ) : classTeachers.length > 0 ? (
            <div>
              <label className="block text-xs font-semibold mb-1">
                Send To Faculty (No exclusive {formatStudyYearLabel(studyYear)} Class Teacher set yet)
              </label>
              <select
                value={form.assigned_teacher_id}
                onChange={(e) => setForm((f) => ({ ...f, assigned_teacher_id: e.target.value }))}
                className="input-field"
              >
                {classTeachers.map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    {ct.name} ({ct.facultyId}{ct.subjectLabel ? ` • ${ct.subjectLabel}` : ''})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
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
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
              needsHod
                ? 'bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-900 text-[#4F46E5] dark:text-[#818CF8]'
                : 'elevated-surface border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
            }`}
          >
            <CalendarDays className="w-4 h-4 shrink-0" />
            <span>
              <strong>{requestedDays} day{requestedDays > 1 ? 's' : ''}</strong>:{' '}
              {needsHod
                ? 'More than 5 days — requires Class Teacher approval first, then HOD final approval.'
                : '5 days or fewer — approved directly by your Class Teacher.'}
            </span>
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
          <FileUploadField
            label="Supporting Document (Optional)"
            value={form.document_url}
            onChange={(url) => setForm((f) => ({ ...f, document_url: url }))}
            kind="private-doc"
            folder="leaves"
            helperText="Upload medical certificate or event letter (PDF, PNG, JPG up to 5 MB)"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Submitting...' : 'Submit Application'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
