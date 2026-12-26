import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, KeyRound, Plus, Search, Upload, Edit3, Trash2, Users, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { exportToCsv, parseCsvText, validateStudentCsvRows, type StudentCsvRow } from '../../utils/export';
import type { AcademicYear, Batch, Course, Division, Semester, Student } from '../../types/database';

export function AdminStudentsPage() {
  const { showToast } = useToast();
  const [students, setStudents] = useState<Student[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkTarget, setBulkTarget] = useState({ semester_id: '', division_id: '', action: 'promote' as 'promote' | 'archive' });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    roll_number: '',
    prn_number: '',
    course_id: '',
    academic_year_id: '',
    semester_id: '',
    division_id: '',
    batch_id: '',
    verification_status: 'verified' as 'pending' | 'verified' | 'rejected',
  });
  const [saving, setSaving] = useState(false);

  // CSV Import modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvScope, setCsvScope] = useState({ course_id: '', academic_year_id: '', semester_id: '', division_id: '' });
  const [csvPreview, setCsvPreview] = useState<{
    validRows: StudentCsvRow[];
    errors: Array<{ rowNumber: number; message: string }>;
    duplicates: Array<{ rowNumber: number; reason: string }>;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  // Destructive confirmation modal
  const [confirmDeactivate, setConfirmDeactivate] = useState<Student | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [stRes, cRes, ayRes, sRes, dRes, bRes] = await Promise.all([
      supabase
        .from('students')
        .select('*, course:courses(name, code), academic_year:academic_years(label), semester:semesters(name), division:divisions(name), batch:batches(name)')
        .order('roll_number'),
      supabase.from('courses').select('*').order('name'),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
      supabase.from('semesters').select('*').order('semester_number'),
      supabase.from('divisions').select('*').order('name'),
      supabase.from('batches').select('*').order('name'),
    ]);
    if (stRes.data) setStudents(stRes.data as Student[]);
    if (cRes.data) setCourses(cRes.data as Course[]);
    if (ayRes.data) setAcademicYears(ayRes.data as AcademicYear[]);
    if (sRes.data) setSemesters(sRes.data as Semester[]);
    if (dRes.data) setDivisions(dRes.data as Division[]);
    if (bRes.data) setBatches(bRes.data as Batch[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      const matchesQuery =
        !q ||
        s.full_name.toLowerCase().includes(q) ||
        s.roll_number.toLowerCase().includes(q) ||
        s.prn_number.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || s.verification_status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [students, search, statusFilter]);

  const openCreateModal = () => {
    setEditing(null);
    setForm({
      full_name: '',
      email: '',
      roll_number: '',
      prn_number: '',
      course_id: courses[0]?.id ?? '',
      academic_year_id: academicYears[0]?.id ?? '',
      semester_id: '',
      division_id: '',
      batch_id: '',
      verification_status: 'verified',
    });
    setModalOpen(true);
  };

  const openEditModal = (st: Student) => {
    setEditing(st);
    setForm({
      full_name: st.full_name,
      email: st.email,
      roll_number: st.roll_number,
      prn_number: st.prn_number,
      course_id: st.course_id,
      academic_year_id: st.academic_year_id,
      semester_id: st.semester_id,
      division_id: st.division_id,
      batch_id: st.batch_id ?? '',
      verification_status: st.verification_status,
    });
    setModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      ...form,
      batch_id: form.batch_id || null,
      email: form.email.trim().toLowerCase(),
      full_name: form.full_name.trim(),
      roll_number: form.roll_number.trim(),
      prn_number: form.prn_number.trim(),
    };

    const { error } = editing
      ? await supabase.from('students').update(payload).eq('id', editing.id)
      : await supabase.from('students').insert(payload);

    setSaving(false);
    if (error) {
      showToast('Failed to save student', { message: error.message, variant: 'error' });
      return;
    }

    showToast(editing ? 'Student updated' : 'Student added', { variant: 'success' });
    setModalOpen(false);
    void loadData();
  };

  const handleVerify = async (student: Student, status: 'verified' | 'rejected') => {
    const { error } = await supabase.from('students').update({ verification_status: status }).eq('id', student.id);
    if (error) {
      showToast('Verification failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Student ${status}`, { variant: status === 'verified' ? 'success' : 'warning' });
    void loadData();
  };

  const handleToggleActive = async (student: Student) => {
    const nextActive = !student.is_active;
    const { error } = await supabase.from('students').update({ is_active: nextActive }).eq('id', student.id);
    if (error) {
      showToast('Action failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(nextActive ? 'Student reactivated' : 'Student deactivated', {
      message: nextActive ? undefined : `Warning: ${student.full_name} will no longer appear in active attendance sheets.`,
      variant: nextActive ? 'success' : 'warning',
    });
    setConfirmDeactivate(null);
    void loadData();
  };

  const handleResetPasswordEmail = async (student: Student) => {
    if (import.meta.env.VITE_AMPLIFY === 'true') {
      await navigator.clipboard.writeText(window.location.origin + '/forgot-password');
      showToast('Recovery link copied', { message: 'Share this link with the student to request an email verification code.', variant: 'success' });
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(student.email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) {
      showToast('Password reset email failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Password reset link sent', { message: `Sent reset email to ${student.email}`, variant: 'success' });
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    if (bulkTarget.action === 'archive') {
      const { error } = await supabase
        .from('students')
        .update({ is_active: false, graduated_at: new Date().toISOString() })
        .in('id', selectedIds);
      if (error) {
        showToast('Archive failed', { message: error.message, variant: 'error' });
        return;
      }
      showToast(`Archived ${selectedIds.length} graduated student(s)`, { variant: 'info' });
    } else {
      if (!bulkTarget.semester_id || !bulkTarget.division_id) {
        showToast('Select destination semester and division', { variant: 'warning' });
        return;
      }
      const { error } = await supabase
        .from('students')
        .update({ semester_id: bulkTarget.semester_id, division_id: bulkTarget.division_id, batch_id: null })
        .in('id', selectedIds);
      if (error) {
        showToast('Transfer/Promote failed', { message: error.message, variant: 'error' });
        return;
      }
      showToast(`Updated ${selectedIds.length} student(s)`, { variant: 'success' });
    }
    setSelectedIds([]);
    setBulkOpen(false);
    void loadData();
  };

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      showToast('Invalid file type', { message: 'Please upload a .csv file.', variant: 'error' });
      return;
    }
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    if (headers.length === 0 || rows.length === 0) {
      showToast('Empty CSV', { message: 'The CSV file contains no data rows.', variant: 'warning' });
      return;
    }

    const existingRolls = new Set(students.map((s) => s.roll_number.toLowerCase()));
    const existingPrns = new Set(students.map((s) => s.prn_number.toLowerCase()));
    const existingEmails = new Set(students.map((s) => s.email.toLowerCase()));

    const parsed = validateStudentCsvRows(rows, existingRolls, existingPrns, existingEmails);
    setCsvPreview(parsed);
  };

  const handleConfirmImport = async () => {
    if (!csvPreview || csvPreview.validRows.length === 0) return;
    if (!csvScope.course_id || !csvScope.academic_year_id || !csvScope.semester_id || !csvScope.division_id) {
      showToast('Select target class', {
        message: 'Choose Course, Academic Year, Semester, and Division for imported students.',
        variant: 'warning',
      });
      return;
    }

    setImporting(true);
    const inserts = csvPreview.validRows.map((row) => ({
      ...row,
      course_id: csvScope.course_id,
      academic_year_id: csvScope.academic_year_id,
      semester_id: csvScope.semester_id,
      division_id: csvScope.division_id,
      verification_status: 'verified',
      is_active: true,
    }));

    const { error } = await supabase.from('students').insert(inserts);
    setImporting(false);
    if (error) {
      showToast('CSV import failed', { message: error.message, variant: 'error' });
      return;
    }

    showToast(`Imported ${inserts.length} students`, { variant: 'success' });
    setCsvModalOpen(false);
    setCsvPreview(null);
    void loadData();
  };

  const formSemesters = semesters.filter(
    (s) => (!form.course_id || s.course_id === form.course_id) && (!form.academic_year_id || s.academic_year_id === form.academic_year_id)
  );
  const formDivisions = divisions.filter((d) => !form.semester_id || d.semester_id === form.semester_id);

  const csvSemesters = semesters.filter(
    (s) => (!csvScope.course_id || s.course_id === csvScope.course_id) && (!csvScope.academic_year_id || s.academic_year_id === csvScope.academic_year_id)
  );
  const csvDivisions = divisions.filter((d) => !csvScope.semester_id || d.semester_id === csvScope.semester_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Manage Students</h1>
          <p className="text-sm text-[#64748B]">Verify accounts, manage enrollments, and bulk import student rosters.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              exportToCsv(
                'attendify-student-import-template',
                ['full_name', 'email', 'roll_number', 'prn_number'],
                [['Aarav Sharma', 'aarav@institution.edu', 'CS01', 'PRN2026001']]
              )
            }
            className="btn-secondary text-xs"
          >
            <Download className="w-4 h-4" /> Template
          </button>
          <button
            type="button"
            onClick={() =>
              exportToCsv(
                'attendify-students-export',
                ['Roll No', 'PRN', 'Full Name', 'Email', 'Course', 'Semester', 'Division', 'Status'],
                filteredStudents.map((s) => [
                  s.roll_number,
                  s.prn_number,
                  s.full_name,
                  s.email,
                  s.course?.code ?? '',
                  s.semester?.name ?? '',
                  s.division?.name ?? '',
                  s.is_active ? 'Active' : 'Inactive',
                ])
              )
            }
            className="btn-secondary text-xs"
          >
            <FileSpreadsheet className="w-4 h-4" /> Export
          </button>
          <button
            type="button"
            onClick={() => {
              setCsvPreview(null);
              setCsvModalOpen(true);
            }}
            className="btn-secondary"
          >
            <Upload className="w-4 h-4" />
            Import CSV
          </button>
          <button type="button" onClick={openCreateModal} className="btn-primary">
            <Plus className="w-4 h-4" />
            Add Student
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="card-surface p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, roll number, PRN, or email..."
            className="input-field pl-10"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field w-auto min-w-[160px]"
          aria-label="Filter by verification status"
        >
          <option value="all">All Statuses</option>
          <option value="verified">Verified</option>
          <option value="pending">Pending Verification</option>
          <option value="rejected">Rejected</option>
        </select>
        {selectedIds.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setBulkTarget({ semester_id: semesters[0]?.id ?? '', division_id: divisions[0]?.id ?? '', action: 'promote' });
              setBulkOpen(true);
            }}
            className="btn-primary text-xs"
          >
            <Users className="w-4 h-4" /> Bulk Manage ({selectedIds.length})
          </button>
        )}
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filteredStudents.length === 0 ? (
        <EmptyState
          title="No students found"
          description="Add a student manually or import a CSV roster to begin managing enrollments."
        />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all students"
                      checked={selectedIds.length > 0 && selectedIds.length === filteredStudents.length}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? filteredStudents.map((s) => s.id) : [])
                      }
                    />
                  </th>
                  <th className="px-5 py-3">Roll / PRN</th>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Class</th>
                  <th className="px-5 py-3">Verification</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {filteredStudents.map((st) => (
                  <tr key={st.id} className={!st.is_active ? 'opacity-60' : ''}>
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${st.full_name}`}
                        checked={selectedIds.includes(st.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, st.id] : prev.filter((id) => id !== st.id)
                          )
                        }
                      />
                    </td>
                    <td className="px-5 py-3">
                      <p className="font-mono font-semibold text-xs">{st.roll_number}</p>
                      <p className="text-[11px] text-[#64748B]">{st.prn_number}</p>
                    </td>
                    <td className="px-5 py-3">
                      <p className="font-medium">{st.full_name}</p>
                      <p className="text-xs text-[#64748B]">{st.email}</p>
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {st.course?.code} &middot; {st.semester?.name} &middot; {st.division?.name}
                      {st.batch?.name ? ` (${st.batch.name})` : ''}
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={st.verification_status} />
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={st.is_active ? 'active' : 'inactive'} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {st.verification_status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleVerify(st, 'verified')}
                              title="Verify student"
                              className="p-1.5 rounded-lg text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleVerify(st, 'rejected')}
                              title="Reject student"
                              className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(st)}
                          title="Edit student"
                          className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResetPasswordEmail(st)}
                          title={import.meta.env.VITE_AMPLIFY === 'true' ? 'Copy password recovery link' : 'Send password reset link'}
                          className="p-1.5 rounded-lg text-[#4F46E5] hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeactivate(st)}
                          title={st.is_active ? 'Deactivate student' : 'Reactivate student'}
                          className="p-1.5 rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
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

      {/* Add / Edit Student Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Student Record' : 'Add Student'}
      >
        <form onSubmit={handleSaveStudent} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Full Name</label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Email</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className="input-field"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Roll Number</label>
              <input
                type="text"
                required
                value={form.roll_number}
                onChange={(e) => setForm((f) => ({ ...f, roll_number: e.target.value }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">PRN Number</label>
              <input
                type="text"
                required
                value={form.prn_number}
                onChange={(e) => setForm((f) => ({ ...f, prn_number: e.target.value }))}
                className="input-field"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Course</label>
              <select
                required
                value={form.course_id}
                onChange={(e) => setForm((f) => ({ ...f, course_id: e.target.value, semester_id: '', division_id: '' }))}
                className="input-field"
              >
                <option value="">Select Course</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Academic Year</label>
              <select
                required
                value={form.academic_year_id}
                onChange={(e) => setForm((f) => ({ ...f, academic_year_id: e.target.value, semester_id: '', division_id: '' }))}
                className="input-field"
              >
                <option value="">Select Year</option>
                {academicYears.map((ay) => (
                  <option key={ay.id} value={ay.id}>
                    {ay.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Semester</label>
              <select
                required
                value={form.semester_id}
                onChange={(e) => setForm((f) => ({ ...f, semester_id: e.target.value, division_id: '' }))}
                className="input-field"
              >
                <option value="">Select Semester</option>
                {formSemesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Division</label>
              <select
                required
                value={form.division_id}
                onChange={(e) => setForm((f) => ({ ...f, division_id: e.target.value }))}
                className="input-field"
              >
                <option value="">Select Division</option>
                {formDivisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Practical Batch (Optional)</label>
              <select
                value={form.batch_id}
                onChange={(e) => setForm((f) => ({ ...f, batch_id: e.target.value }))}
                className="input-field"
              >
                <option value="">No Specific Batch</option>
                {batches
                  .filter((b) => !form.division_id || b.division_id === form.division_id)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Verification Status</label>
              <select
                value={form.verification_status}
                onChange={(e) =>
                  setForm((f) => ({ ...f, verification_status: e.target.value as 'pending' | 'verified' | 'rejected' }))
                }
                className="input-field"
              >
                <option value="verified">Verified</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'Saving...' : 'Save Student'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk Promote / Transfer / Archive Modal */}
      <Modal
        isOpen={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title={`Bulk Manage ${selectedIds.length} Student(s)`}
      >
        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <select
            value={bulkTarget.action}
            onChange={(e) => setBulkTarget((b) => ({ ...b, action: e.target.value as 'promote' | 'archive' }))}
            className="input-field"
          >
            <option value="promote">Promote Semester / Transfer Division</option>
            <option value="archive">Archive Graduated Students</option>
          </select>
          {bulkTarget.action === 'promote' && (
            <div className="grid grid-cols-2 gap-3">
              <select
                value={bulkTarget.semester_id}
                onChange={(e) => setBulkTarget((b) => ({ ...b, semester_id: e.target.value, division_id: '' }))}
                className="input-field"
              >
                <option value="">Target Semester</option>
                {semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={bulkTarget.division_id}
                onChange={(e) => setBulkTarget((b) => ({ ...b, division_id: e.target.value }))}
                className="input-field"
              >
                <option value="">Target Division</option>
                {divisions
                  .filter((d) => !bulkTarget.semester_id || d.semester_id === bulkTarget.semester_id)
                  .map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBulkOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Apply Changes</button>
          </div>
        </form>
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        isOpen={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        title="CSV Student Import"
        subtitle="Required CSV columns: full_name, email, roll_number, prn_number"
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={csvScope.course_id}
              onChange={(e) => setCsvScope((s) => ({ ...s, course_id: e.target.value, semester_id: '', division_id: '' }))}
              className="input-field"
            >
              <option value="">Target Course</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={csvScope.academic_year_id}
              onChange={(e) => setCsvScope((s) => ({ ...s, academic_year_id: e.target.value, semester_id: '', division_id: '' }))}
              className="input-field"
            >
              <option value="">Target Academic Year</option>
              {academicYears.map((ay) => (
                <option key={ay.id} value={ay.id}>
                  {ay.label}
                </option>
              ))}
            </select>
            <select
              value={csvScope.semester_id}
              onChange={(e) => setCsvScope((s) => ({ ...s, semester_id: e.target.value, division_id: '' }))}
              className="input-field"
            >
              <option value="">Target Semester</option>
              {csvSemesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={csvScope.division_id}
              onChange={(e) => setCsvScope((s) => ({ ...s, division_id: e.target.value }))}
              className="input-field"
            >
              <option value="">Target Division</option>
              {csvDivisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#E2E8F0] dark:border-slate-700 rounded-xl p-6 cursor-pointer hover:border-[#4F46E5] transition-colors">
            <FileSpreadsheet className="w-8 h-8 text-[#4F46E5] mb-2" />
            <span className="text-sm font-medium">Choose a CSV file to validate and preview</span>
            <input type="file" accept=".csv" onChange={(e) => void handleCsvFile(e)} className="hidden" />
          </label>

          {csvPreview && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-3 text-xs font-semibold">
                <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700">
                  Valid Rows: {csvPreview.validRows.length}
                </span>
                <span className="px-3 py-1 rounded-full bg-amber-50 text-amber-700">
                  Duplicates Skipped: {csvPreview.duplicates.length}
                </span>
                <span className="px-3 py-1 rounded-full bg-red-50 text-red-700">
                  Errors: {csvPreview.errors.length}
                </span>
              </div>

              {(csvPreview.errors.length > 0 || csvPreview.duplicates.length > 0) && (
                <div className="max-h-32 overflow-y-auto rounded-lg border border-red-200 bg-red-50/70 dark:bg-red-950/30 p-3 text-xs space-y-1">
                  {csvPreview.errors.map((err) => (
                    <p key={`err-${err.rowNumber}`} className="text-red-700 dark:text-red-300">
                      Row {err.rowNumber}: {err.message}
                    </p>
                  ))}
                  {csvPreview.duplicates.map((dup) => (
                    <p key={`dup-${dup.rowNumber}`} className="text-amber-700 dark:text-amber-300">
                      Row {dup.rowNumber}: {dup.reason}
                    </p>
                  ))}
                </div>
              )}

              {csvPreview.validRows.length > 0 && (
                <div className="max-h-44 overflow-y-auto border border-[#E2E8F0] dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800">
                      <tr>
                        <th className="p-2">Roll</th>
                        <th className="p-2">PRN</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Email</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                      {csvPreview.validRows.slice(0, 20).map((r) => (
                        <tr key={r.prn_number}>
                          <td className="p-2 font-mono">{r.roll_number}</td>
                          <td className="p-2 font-mono">{r.prn_number}</td>
                          <td className="p-2">{r.full_name}</td>
                          <td className="p-2">{r.email}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCsvModalOpen(false)} className="btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importing || csvPreview.validRows.length === 0}
                  onClick={() => void handleConfirmImport()}
                  className="btn-primary"
                >
                  {importing ? 'Importing...' : `Confirm Import (${csvPreview.validRows.length})`}
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Deactivate Confirmation */}
      <Modal
        isOpen={Boolean(confirmDeactivate)}
        onClose={() => setConfirmDeactivate(null)}
        title={confirmDeactivate?.is_active ? 'Deactivate Student' : 'Reactivate Student'}
        footer={
          <>
            <button type="button" onClick={() => setConfirmDeactivate(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => confirmDeactivate && void handleToggleActive(confirmDeactivate)}
              className="btn-primary bg-[#EF4444] hover:bg-red-700"
            >
              Confirm
            </button>
          </>
        }
      >
        <p className="text-sm text-[#64748B]">
          Are you sure you want to {confirmDeactivate?.is_active ? 'deactivate' : 'reactivate'}{' '}
          <span className="font-semibold text-[#0F172A] dark:text-white">{confirmDeactivate?.full_name}</span>?
          Historical attendance records remain preserved for audit integrity.
        </p>
      </Modal>
    </div>
  );
}
