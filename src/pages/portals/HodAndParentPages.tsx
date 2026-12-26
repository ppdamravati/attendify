import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  IndianRupee,
  Megaphone,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { LeaveWorkflowCardDetails } from '../../components/shared/LeaveWorkflowCard';
import {
  calculateAttendancePercentage,
  formatDateDisplay,
  getCurrentDayOfWeekInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import { assessAttendanceRisk } from '../../utils/intelligence';
import { exportToCsv, exportToExcel, exportToPdf } from '../../utils/export';
import type {
  Announcement,
  AttendanceCorrection,
  AttendanceRecord,
  FineAssessment,
  LeaveApplication,
  StudentSubjectStat,
  Teacher,
} from '../../types/database';

/* ============================================================================
 * 1. HOD & DEPARTMENT COORDINATOR PORTAL
 * ============================================================================ */

export function HodDashboardPage() {
  const { hodDepartments, settings } = useAuth();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [studentCount, setStudentCount] = useState(0);
  const [defaulters, setDefaulters] = useState<Array<{ name: string; roll: string; pct: number }>>([]);
  const [pendingSubmissions, setPendingSubmissions] = useState(0);
  const [overallDeptPct, setOverallDeptPct] = useState(0);
  const [facultyStats, setFacultyStats] = useState<Array<{ name: string; sessions: number }>>([]);
  const [loading, setLoading] = useState(true);

  const deptIds = useMemo(() => hodDepartments.map((d) => d.department_id), [hodDepartments]);
  const minThreshold = settings?.min_attendance_percentage ?? 75;

  const load = useCallback(async () => {
    if (deptIds.length === 0) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const today = getTodayInKolkata();
    const dow = getCurrentDayOfWeekInKolkata();

    const [tRes, cRes, ttRes, sessTodayRes, recRes] = await Promise.all([
      supabase
        .from('teachers')
        .select('*, profile:profiles!teachers_profile_id_fkey(full_name, email), department:departments(name)')
        .in('department_id', deptIds),
      supabase.from('courses').select('id').in('department_id', deptIds),
      supabase
        .from('timetable_entries')
        .select('id, subject:subjects!inner(department_id)')
        .eq('day_of_week', dow)
        .neq('status', 'cancelled')
        .in('subject.department_id', deptIds),
      supabase
        .from('attendance_sessions')
        .select('id, teacher_id, subject:subjects!inner(department_id)')
        .eq('session_date', today)
        .in('subject.department_id', deptIds),
      supabase
        .from('attendance_records')
        .select(
          'status, student_id, student:students(full_name, roll_number), session:attendance_sessions!inner(teacher_id, subject:subjects!inner(department_id))'
        )
        .in('session.subject.department_id', deptIds)
        .limit(1000),
    ]);

    const tList = (tRes.data as Teacher[] | null) ?? [];
    setTeachers(tList);

    const courseIds = ((cRes.data as Array<{ id: string }> | null) ?? []).map((c) => c.id);
    if (courseIds.length > 0) {
      const { count } = await supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .in('course_id', courseIds)
        .eq('is_active', true);
      setStudentCount(count ?? 0);
    }

    const scheduledCount = (ttRes.data ?? []).length;
    const todayConducted = (sessTodayRes.data ?? []).length;
    setPendingSubmissions(Math.max(0, scheduledCount - todayConducted));

    const recs = (recRes.data as unknown as Array<{
      status: string;
      student_id: string;
      student: { full_name: string; roll_number: string } | null;
      session: { teacher_id: string } | null;
    }> | null) ?? [];

    let attTotal = 0;
    const byStudent = new Map<string, { name: string; roll: string; att: number; total: number }>();
    recs.forEach((r) => {
      const isAtt = r.status === 'present' || r.status === 'late' || r.status === 'approved_leave';
      if (isAtt) attTotal += 1;
      const cur = byStudent.get(r.student_id) ?? {
        name: r.student?.full_name ?? 'Student',
        roll: r.student?.roll_number ?? '--',
        att: 0,
        total: 0,
      };
      cur.total += 1;
      if (isAtt) cur.att += 1;
      byStudent.set(r.student_id, cur);
    });

    setOverallDeptPct(calculateAttendancePercentage(attTotal, recs.length));
    const lowList = [...byStudent.values()]
      .map((s) => ({ name: s.name, roll: s.roll, pct: calculateAttendancePercentage(s.att, s.total) }))
      .filter((s) => s.pct < minThreshold)
      .sort((a, b) => a.pct - b.pct);
    setDefaulters(lowList);

    // Count all sessions per teacher in assigned depts
    const { data: allDeptSess } = await supabase
      .from('attendance_sessions')
      .select('teacher_id, subject:subjects!inner(department_id)')
      .in('subject.department_id', deptIds);
    const sessCounts = new Map<string, number>();
    ((allDeptSess as Array<{ teacher_id: string }> | null) ?? []).forEach((s) => {
      sessCounts.set(s.teacher_id, (sessCounts.get(s.teacher_id) ?? 0) + 1);
    });
    setFacultyStats(
      tList.map((t) => ({
        name: t.profile?.full_name?.split(' ')[0] ?? t.faculty_id,
        sessions: sessCounts.get(t.id) ?? 0,
      }))
    );

    setLoading(false);
  }, [deptIds, minThreshold]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Department Coordinator (HOD) Dashboard</h1>
        <p className="text-sm text-[#64748B]">
          Scoped strictly to:{' '}
          <strong>{hodDepartments.map((d) => d.department?.name).filter(Boolean).join(', ') || 'Assigned Department'}</strong>
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-metrics">
        <div className="hero-card-surface p-4">
          <p className="text-xs font-semibold text-[#64748B]">Department Attendance</p>
          <p className="text-2xl font-extrabold mt-1 text-[#4F46E5]">{overallDeptPct}%</p>
        </div>
        <div className="interactive-card p-4">
          <p className="text-xs font-semibold text-[#64748B]">Department Students</p>
          <p className="text-2xl font-extrabold mt-1">{studentCount}</p>
        </div>
        <div className="interactive-card p-4">
          <p className="text-xs font-semibold text-[#64748B]">Assigned Faculty</p>
          <p className="text-2xl font-extrabold mt-1">{teachers.length}</p>
        </div>
        <div className="interactive-card p-4">
          <p className="text-xs font-semibold text-[#64748B]">Pending Today / Defaulters</p>
          <p className="text-2xl font-extrabold mt-1 text-[#DC2626]">
            {pendingSubmissions} / {defaulters.length}
          </p>
        </div>
      </div>

      {facultyStats.length > 0 && (
        <div className="card-surface p-5">
          <h2 className="font-semibold text-sm mb-3 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#4F46E5]" /> Faculty Conducted Lecture Sessions
          </h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={facultyStats}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="sessions" fill="#4F46E5" radius={[6, 6, 0, 0]} name="Sessions" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="card-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#DC2626]" /> Departmental Defaulters (&lt; {minThreshold}%)
          </h2>
          <span className="text-xs text-[#64748B]">{defaulters.length} student(s)</span>
        </div>
        {defaulters.length === 0 ? (
          <EmptyState title="No departmental defaulters" description="All recorded department students meet the threshold." />
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {defaulters.map((d) => (
              <div key={d.roll} className="px-5 py-3 flex items-center justify-between text-sm">
                <div>
                  <p className="font-medium">{d.name}</p>
                  <p className="text-xs font-mono text-[#64748B]">Roll: {d.roll}</p>
                </div>
                <span className="font-bold text-[#DC2626] tabular-metrics">{d.pct}%</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function HodReviewsPage() {
  const { showToast } = useToast();
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [leaves, setLeaves] = useState<LeaveApplication[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [cRes, lRes] = await Promise.all([
      supabase
        .from('attendance_corrections')
        .select('*, student:students(full_name, roll_number), session:attendance_sessions(session_date, subject:subjects(code, name))')
        .order('created_at', { ascending: false }),
      supabase
        .from('leave_applications')
        .select(
          `*, student:students(full_name, roll_number, division:divisions(name), course:courses(code)),
           assigned_teacher:teachers(id, faculty_id, profile:profiles!teachers_profile_id_fkey(full_name)),
           teacher_reviewer:profiles!leave_applications_teacher_reviewed_by_fkey(full_name),
           hod_reviewer:profiles!leave_applications_hod_reviewed_by_fkey(full_name)`
        )
        .order('created_at', { ascending: false }),
    ]);
    if (cRes.data) setCorrections(cRes.data as AttendanceCorrection[]);
    if (lRes.data) setLeaves(lRes.data as LeaveApplication[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCorrection = async (id: string, decision: 'approved' | 'rejected') => {
    const { error } = await supabase.rpc('review_attendance_correction', {
      p_correction_id: id,
      p_decision: decision,
      p_review_notes: notes[id]?.trim() || `Reviewed by HOD`,
    });
    if (error) {
      showToast('Review failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Correction ${decision}`, { variant: 'success' });
    void load();
  };

  const handleLeave = async (id: string, decision: 'approved' | 'rejected') => {
    const { error } = await supabase.rpc('review_leave_application', {
      p_leave_id: id,
      p_decision: decision,
      p_remarks: notes[id]?.trim() || `Reviewed by HOD`,
    });
    if (error) {
      showToast('Leave review failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Leave ${decision}`, {
      message:
        decision === 'approved'
          ? 'Final leave granted and recorded lectures on those dates were automatically set to Approved Leave.'
          : undefined,
      variant: decision === 'rejected' ? 'warning' : 'success',
    });
    void load();
  };

  if (loading) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Department Corrections &amp; Leave Oversight</h1>
        <p className="text-sm text-[#64748B]">Review correction requests and student leave applications within your department.</p>
      </div>

      <div className="space-y-3">
        <h2 className="font-semibold text-base">Correction Requests ({corrections.length})</h2>
        {corrections.length === 0 ? (
          <EmptyState title="No department correction requests" description="Requests from department students appear here." />
        ) : (
          corrections.map((c) => (
            <div key={c.id} className="card-surface p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  {c.student?.full_name} ({c.student?.roll_number}) &middot; {c.session?.subject?.code}
                </p>
                <StatusBadge status={c.approval_status} />
              </div>
              <p className="text-xs text-[#64748B]">{c.original_status} &rarr; {c.updated_status}: {c.reason}</p>
              {(c.approval_status === 'pending' || c.approval_status === 'under_review') && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="HOD remarks..."
                    value={notes[c.id] ?? ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [c.id]: e.target.value }))}
                    className="input-field flex-1"
                  />
                  <button type="button" onClick={() => void handleCorrection(c.id, 'approved')} className="btn-primary bg-[#059669] text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button type="button" onClick={() => void handleCorrection(c.id, 'rejected')} className="btn-primary bg-[#DC2626] text-xs">
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className="space-y-3">
        <h2 className="font-semibold text-base">
          Leave Applications ({leaves.length} &middot; {leaves.filter((l) => l.status === 'awaiting_hod' || l.workflow_stage === 'hod_review').length} awaiting HOD final approval)
        </h2>
        {leaves.map((l) => {
          const awaitingHod = l.status === 'awaiting_hod' || l.workflow_stage === 'hod_review';
          return (
            <div key={l.id} className="card-surface p-5 space-y-3">
              <LeaveWorkflowCardDetails leave={l} />
              {awaitingHod ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Optional HOD final remarks..."
                    value={notes[l.id] ?? ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [l.id]: e.target.value }))}
                    className="input-field flex-1 min-w-[200px]"
                  />
                  <button type="button" onClick={() => void handleLeave(l.id, 'approved')} className="btn-primary bg-[#059669] text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Grant Final HOD Approval
                  </button>
                  <button type="button" onClick={() => void handleLeave(l.id, 'rejected')} className="btn-primary bg-[#DC2626] text-xs">
                    <XCircle className="w-3.5 h-3.5" /> Reject Leave
                  </button>
                </div>
              ) : (l.status === 'pending' || l.status === 'under_review') ? (
                <p className="text-xs font-medium text-[#D97706]">
                  Currently at Step 1 (Class Teacher review). Leaves over 5 days move to HOD automatically after Class Teacher approval.
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HodReportsPage() {
  const { hodDepartments, settings } = useAuth();
  const [rows, setRows] = useState<Array<{ roll: string; name: string; subject: string; pct: number; total: number }>>([]);
  const [loading, setLoading] = useState(true);

  const deptIds = useMemo(() => hodDepartments.map((d) => d.department_id), [hodDepartments]);

  useEffect(() => {
    const load = async () => {
      if (deptIds.length === 0) {
        setLoading(false);
        return;
      }
      setLoading(true);
      const { data } = await supabase
        .from('attendance_records')
        .select(
          'status, student_id, student:students(full_name, roll_number), session:attendance_sessions!inner(subject_id, subject:subjects!inner(code, department_id))'
        )
        .in('session.subject.department_id', deptIds);

      const map = new Map<string, { roll: string; name: string; subject: string; att: number; total: number }>();
      ((data as unknown as Array<{
        status: string;
        student_id: string;
        student: { full_name: string; roll_number: string } | null;
        session: { subject_id: string; subject: { code: string } | null } | null;
      }> | null) ?? []).forEach((r) => {
        const key = `${r.student_id}:${r.session?.subject_id ?? ''}`;
        const cur = map.get(key) ?? {
          roll: r.student?.roll_number ?? '--',
          name: r.student?.full_name ?? 'Student',
          subject: r.session?.subject?.code ?? '--',
          att: 0,
          total: 0,
        };
        cur.total += 1;
        if (r.status === 'present' || r.status === 'late' || r.status === 'approved_leave') cur.att += 1;
        map.set(key, cur);
      });

      setRows(
        [...map.values()].map((r) => ({
          roll: r.roll,
          name: r.name,
          subject: r.subject,
          total: r.total,
          pct: calculateAttendancePercentage(r.att, r.total),
        }))
      );
      setLoading(false);
    };
    void load();
  }, [deptIds]);

  const headers = ['Roll No', 'Student', 'Subject Code', 'Conducted', 'Attendance %'];
  const exportRows = rows.map((r) => [r.roll, r.name, r.subject, r.total, `${r.pct}%`]);

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Departmental Attendance Reports</h1>
          <p className="text-sm text-[#64748B]">Export department-wide attendance performance in CSV, Excel, or PDF.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => exportToCsv('hod-department-report', headers, exportRows)} className="btn-secondary text-xs">
            <FileSpreadsheet className="w-4 h-4" /> CSV
          </button>
          <button type="button" onClick={() => exportToExcel('Dept Report', 'hod-department-report', headers, exportRows)} className="btn-secondary text-xs">
            <FileSpreadsheet className="w-4 h-4 text-[#059669]" /> Excel
          </button>
          <button
            type="button"
            onClick={() =>
              exportToPdf(
                `${settings?.institution_name ?? 'Attendify'} — Department Report`,
                hodDepartments.map((d) => d.department?.name).join(', '),
                'hod-department-report',
                headers,
                exportRows.map((r) => r.map(String))
              )
            }
            className="btn-primary text-xs"
          >
            <Download className="w-4 h-4" /> PDF
          </button>
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState title="No department attendance records yet" description="Reports populate once department faculty record attendance." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-metrics">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Roll</th>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Lectures</th>
                  <th className="px-5 py-3">Percentage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {rows.map((r, i) => (
                  <tr key={`${r.roll}-${r.subject}-${i}`}>
                    <td className="px-5 py-3 font-mono text-xs">{r.roll}</td>
                    <td className="px-5 py-3 font-medium">{r.name}</td>
                    <td className="px-5 py-3 font-mono text-xs">{r.subject}</td>
                    <td className="px-5 py-3">{r.total}</td>
                    <td className="px-5 py-3 font-bold">{r.pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function HodAnnouncementsPage() {
  const { user, hodDepartments } = useAuth();
  const { showToast } = useToast();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [departmentId, setDepartmentId] = useState('');

  useEffect(() => {
    if (!departmentId && hodDepartments[0]) setDepartmentId(hodDepartments[0].department_id);
  }, [departmentId, hodDepartments]);

  const load = useCallback(async () => {
    const { data } = await supabase.from('announcements').select('*').order('publish_at', { ascending: false });
    if (data) setAnnouncements(data as Announcement[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!departmentId) return;
    const { error } = await supabase.from('announcements').insert({
      title: title.trim(),
      body: body.trim(),
      priority: 'high',
      target_scope: 'department',
      target_department_id: departmentId,
      created_by: user?.id ?? null,
    });
    if (error) {
      showToast('Failed to post announcement', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Departmental announcement published', { variant: 'success' });
    setTitle('');
    setBody('');
    void load();
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold">Departmental Announcements</h1>
        <p className="text-sm text-[#64748B]">Publish official notices to your assigned department.</p>
      </div>

      <form onSubmit={handlePublish} className="card-surface p-5 space-y-3">
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="input-field">
          {hodDepartments.map((d) => (
            <option key={d.department_id} value={d.department_id}>
              {d.department?.name}
            </option>
          ))}
        </select>
        <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Notice Headline" className="input-field" />
        <textarea required rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Department message..." className="input-field" />
        <button type="submit" className="btn-primary">
          <Megaphone className="w-4 h-4" /> Publish Notice
        </button>
      </form>

      <div className="space-y-3">
        {announcements.map((a) => (
          <div key={a.id} className="card-surface p-4 space-y-1">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-sm">{a.title}</p>
              <StatusBadge status={a.priority} />
            </div>
            <p className="text-xs text-[#64748B]">{a.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. PARENT / GUARDIAN PORTAL
 * ============================================================================ */

export function ParentDashboardPage() {
  const { parentLinks, settings } = useAuth();
  const verifiedLinks = useMemo(
    () => parentLinks.filter((l) => l.verification_status === 'verified' && l.student),
    [parentLinks]
  );

  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [stats, setStats] = useState<StudentSubjectStat[]>([]);
  const [recentRecords, setRecentRecords] = useState<AttendanceRecord[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!selectedStudentId && verifiedLinks[0]?.student_id) {
      setSelectedStudentId(verifiedLinks[0].student_id);
    }
  }, [selectedStudentId, verifiedLinks]);

  const load = useCallback(async () => {
    if (!selectedStudentId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [statRes, recRes, annRes] = await Promise.all([
      supabase.rpc('get_student_subject_stats', { p_student_id: selectedStudentId }),
      supabase
        .from('attendance_records')
        .select('*, session:attendance_sessions(session_date, lecture_type, subject:subjects(code, name))')
        .eq('student_id', selectedStudentId)
        .order('marked_at', { ascending: false })
        .limit(20),
      supabase.from('announcements').select('*').order('publish_at', { ascending: false }).limit(5),
    ]);

    if (statRes.data) setStats(statRes.data as StudentSubjectStat[]);
    if (recRes.data) setRecentRecords(recRes.data as AttendanceRecord[]);
    if (annRes.data) setAnnouncements(annRes.data as Announcement[]);
    setLoading(false);
  }, [selectedStudentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeLink = verifiedLinks.find((l) => l.student_id === selectedStudentId);
  const totalConducted = stats.reduce((s, r) => s + Number(r.total_conducted), 0);
  const totalEffective = stats.reduce((s, r) => s + Number(r.effective_attended), 0);
  const overallPct = calculateAttendancePercentage(totalEffective, totalConducted);
  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const risk = assessAttendanceRisk(overallPct, minThreshold, totalConducted, 0, totalEffective);

  if (loading) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Guardian Attendance Overview</h1>
          <p className="text-sm text-[#64748B]">
            Verified read-only monitoring for linked student academic attendance and institutional alerts.
          </p>
        </div>
        {verifiedLinks.length > 1 && (
          <select
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="input-field w-full sm:w-64"
          >
            {verifiedLinks.map((l) => (
              <option key={l.id} value={l.student_id}>
                {l.student?.full_name} ({l.student?.roll_number})
              </option>
            ))}
          </select>
        )}
      </div>

      {activeLink?.student && (
        <div className="hero-card-surface p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#6366F1] text-white shadow-sm shadow-indigo-500/25 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-base">{activeLink.student.full_name}</h2>
              <p className="text-xs text-[#64748B]">
                Roll {activeLink.student.roll_number} &middot; PRN {activeLink.student.prn_number} &middot;{' '}
                {activeLink.relationship}
              </p>
            </div>
          </div>
          <div className="text-right tabular-metrics">
            <p className="text-3xl font-extrabold">{overallPct}%</p>
            <StatusBadge status={risk.label} />
          </div>
        </div>
      )}

      {overallPct < minThreshold && totalConducted > 0 && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-[#DC2626] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Attendance Shortage Notice: Current attendance ({overallPct}%) is below the {minThreshold}% institutional minimum.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] font-semibold text-sm">
            Subject-wise Attendance Summary
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {stats.map((s) => (
              <div key={s.subject_id} className="px-5 py-3 flex items-center justify-between text-sm tabular-metrics">
                <div>
                  <p className="font-medium">{s.subject_code} — {s.subject_name}</p>
                  <p className="text-xs text-[#64748B]">{s.effective_attended} / {s.total_conducted} lectures attended</p>
                </div>
                <span className={`font-bold ${Number(s.percentage) >= minThreshold ? 'text-[#059669]' : 'text-[#DC2626]'}`}>
                  {s.percentage}%
                </span>
              </div>
            ))}
            {stats.length === 0 && <p className="p-5 text-xs text-[#64748B]">No subject attendance recorded yet.</p>}
          </div>
        </div>

        <div className="card-surface overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] font-semibold text-sm">
            Recent Classroom Activity
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {recentRecords.slice(0, 8).map((r) => (
              <div key={r.id} className="px-5 py-2.5 flex items-center justify-between text-sm">
                <div>
                  <p className="font-medium">{r.session?.subject?.code} &middot; {r.session?.subject?.name}</p>
                  <p className="text-xs text-[#64748B]">{formatDateDisplay(r.session?.session_date ?? '')}</p>
                </div>
                <StatusBadge status={r.status} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {announcements.length > 0 && (
        <div className="card-surface p-5 space-y-3">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#4F46E5]" /> Institutional Announcements
          </h3>
          {announcements.map((a) => (
            <div key={a.id} className="p-3 rounded-xl elevated-surface text-xs space-y-1">
              <p className="font-semibold text-sm">{a.title}</p>
              <p className="text-[#64748B]">{a.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ParentFinesLeavesPage() {
  const { parentLinks } = useAuth();
  const verifiedLinks = useMemo(
    () => parentLinks.filter((l) => l.verification_status === 'verified' && l.student),
    [parentLinks]
  );

  const [selectedStudentId, setSelectedStudentId] = useState(verifiedLinks[0]?.student_id ?? '');
  const [fines, setFines] = useState<FineAssessment[]>([]);
  const [leaves, setLeaves] = useState<LeaveApplication[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!selectedStudentId && verifiedLinks[0]?.student_id) {
      setSelectedStudentId(verifiedLinks[0].student_id);
    }
  }, [selectedStudentId, verifiedLinks]);

  useEffect(() => {
    const load = async () => {
      if (!selectedStudentId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      const [fRes, lRes] = await Promise.all([
        supabase
          .from('fine_assessments')
          .select('*, subject:subjects(code, name)')
          .eq('student_id', selectedStudentId)
          .neq('status', 'estimated')
          .order('created_at', { ascending: false }),
        supabase
          .from('leave_applications')
          .select('*')
          .eq('student_id', selectedStudentId)
          .order('created_at', { ascending: false }),
      ]);
      if (fRes.data) setFines(fRes.data as FineAssessment[]);
      if (lRes.data) setLeaves(lRes.data as LeaveApplication[]);
      setLoading(false);
    };
    void load();
  }, [selectedStudentId]);

  if (loading) return <TableSkeleton rows={4} />;

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Approved Leaves &amp; Official Fines</h1>
          <p className="text-sm text-[#64748B]">View verified leave application outcomes and officially approved fines.</p>
        </div>
        {verifiedLinks.length > 1 && (
          <select value={selectedStudentId} onChange={(e) => setSelectedStudentId(e.target.value)} className="input-field w-full sm:w-64">
            {verifiedLinks.map((l) => (
              <option key={l.id} value={l.student_id}>
                {l.student?.full_name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5 space-y-3">
          <h2 className="font-semibold text-base flex items-center gap-2">
            <IndianRupee className="w-4 h-4 text-[#059669]" /> Officially Assessed Fines
          </h2>
          {fines.length === 0 ? (
            <EmptyState title="No official fines" description="Only administrator-approved fine assessments appear here." />
          ) : (
            fines.map((f) => {
              const due = Math.max(0, Number(f.assessed_amount) - Number(f.waived_amount) - Number(f.paid_amount));
              return (
                <div key={f.id} className="p-3.5 rounded-xl elevated-surface text-sm flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">Assessed &#8377;{f.assessed_amount} (Paid &#8377;{f.paid_amount})</p>
                    <p className="text-xs text-[#64748B]">Attendance {f.actual_percentage}% / Req {f.required_percentage}%</p>
                  </div>
                  <div className="text-right">
                    <StatusBadge status={f.status} />
                    <p className="text-xs font-bold mt-1">Due: &#8377;{due}</p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="card-surface p-5 space-y-3">
          <h2 className="font-semibold text-base flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#4F46E5]" /> Leave History
          </h2>
          {leaves.length === 0 ? (
            <EmptyState title="No leave records" description="Submitted student leave applications appear here." />
          ) : (
            leaves.map((l) => (
              <div key={l.id} className="p-3.5 rounded-xl elevated-surface text-sm space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold capitalize">{l.leave_type} Leave</span>
                  <StatusBadge status={l.status} />
                </div>
                <p className="text-xs text-[#64748B]">
                  {formatDateDisplay(l.start_date)} to {formatDateDisplay(l.end_date)}
                </p>
                <p className="text-xs">{l.reason}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
