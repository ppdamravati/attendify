import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Clock, Edit3, Users, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateDisplay, formatTime12h } from '../../utils/attendance';
import type {
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  TeacherSubjectAssignment,
} from '../../types/database';

export function TeacherSubjectsPage() {
  const { teacher } = useAuth();
  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!teacher) return;
    supabase
      .from('teacher_subject_assignments')
      .select('*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*))), academic_year:academic_years(*)')
      .eq('teacher_id', teacher.id)
      .then(({ data }) => {
        if (data) setAssignments(data as TeacherSubjectAssignment[]);
        setLoading(false);
      });
  }, [teacher]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">My Assigned Subjects</h1>
        <p className="text-sm text-[#64748B]">Subjects and divisions authorized for your faculty account.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={4} />
      ) : assignments.length === 0 ? (
        <EmptyState title="No subjects assigned" description="Contact an administrator to allocate subjects." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {assignments.map((a) => (
            <div key={a.id} className="card-surface p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold px-2.5 py-1 rounded bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#818CF8]">
                  {a.subject?.code}
                </span>
                <StatusBadge status={a.subject?.lecture_type ?? 'Theory'} />
              </div>
              <h3 className="text-base font-semibold flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#4F46E5]" />
                {a.subject?.name}
              </h3>
              <p className="text-xs text-[#64748B]">
                {a.division?.semester?.course?.name} &middot; {a.division?.semester?.name} &middot; <strong>{a.division?.name}</strong>
              </p>
              <p className="text-xs text-[#64748B]">Academic Year: {a.academic_year?.label}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TeacherClassesPage() {
  const { teacher } = useAuth();
  const [divisions, setDivisions] = useState<Array<{ id: string; name: string; course: string; semester: string; studentCount: number }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!teacher) return;
    const load = async () => {
      setLoading(true);
      const { data: assignData } = await supabase
        .from('teacher_subject_assignments')
        .select('division:divisions(id, name, semester:semesters(name, course:courses(name, code)))')
        .eq('teacher_id', teacher.id);

      const divMap = new Map<string, { id: string; name: string; course: string; semester: string }>();
      (assignData ?? []).forEach((row) => {
        const d = (row as unknown as { division: { id: string; name: string; semester?: { name: string; course?: { name: string } } } | null }).division;
        if (d) {
          divMap.set(d.id, { id: d.id, name: d.name, semester: d.semester?.name ?? '', course: d.semester?.course?.name ?? '' });
        }
      });

      const list = [...divMap.values()];
      const enriched = await Promise.all(
        list.map(async (d) => {
          const { count } = await supabase.from('students').select('id', { count: 'exact', head: true }).eq('division_id', d.id).eq('is_active', true);
          return { ...d, studentCount: count ?? 0 };
        })
      );
      setDivisions(enriched);
      setLoading(false);
    };
    void load();
  }, [teacher]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">My Classes</h1>
        <p className="text-sm text-[#64748B]">Class divisions where you teach assigned subjects.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={3} />
      ) : divisions.length === 0 ? (
        <EmptyState title="No classes assigned" description="Your assigned classes will appear here." />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {divisions.map((d) => (
            <div key={d.id} className="card-surface p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold">{d.name}</span>
                <Users className="w-5 h-5 text-[#4F46E5]" />
              </div>
              <p className="text-xs text-[#64748B]">{d.course}</p>
              <p className="text-xs text-[#64748B]">{d.semester}</p>
              <p className="pt-2 text-sm font-semibold text-[#4F46E5]">{d.studentCount} Active Students</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TeacherHistoryPage() {
  const { teacher, settings } = useAuth();
  const { showToast } = useToast();
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSession, setSelectedSession] = useState<AttendanceSession | null>(null);
  const [sessionRecords, setSessionRecords] = useState<AttendanceRecord[]>([]);
  const [correctTarget, setCorrectTarget] = useState<AttendanceRecord | null>(null);
  const [newStatus, setNewStatus] = useState<AttendanceStatus>('present');
  const [reason, setReason] = useState('');
  const [savingCorrection, setSavingCorrection] = useState(false);

  const editWindowMinutes = settings?.attendance_edit_window_minutes ?? 1440;
  const lockHours = settings?.attendance_lock_hours ?? 72;
  const isSelectedSessionInWindow = Boolean(
    selectedSession?.submitted_at &&
      selectedSession.submission_status !== 'locked' &&
      Date.now() - new Date(selectedSession.submitted_at).getTime() <=
        Math.min(editWindowMinutes * 60 * 1000, lockHours * 3600 * 1000)
  );

  const loadSessions = useCallback(async () => {
    if (!teacher) return;
    setLoading(true);
    const { data } = await supabase
      .from('attendance_sessions')
      .select('*, subject:subjects(code, name), division:divisions(name), time_slot:time_slots(label, start_time, end_time)')
      .eq('teacher_id', teacher.id)
      .order('session_date', { ascending: false })
      .order('submitted_at', { ascending: false });
    if (data) setSessions(data as AttendanceSession[]);
    setLoading(false);
  }, [teacher]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const openSessionDetail = async (sess: AttendanceSession) => {
    setSelectedSession(sess);
    const { data } = await supabase
      .from('attendance_records')
      .select('*, student:students(full_name, roll_number, prn_number)')
      .eq('session_id', sess.id);
    if (data) {
      const sorted = (data as AttendanceRecord[]).sort((a, b) =>
        (a.student?.roll_number ?? '').localeCompare(b.student?.roll_number ?? '', undefined, { numeric: true })
      );
      setSessionRecords(sorted);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctTarget || reason.trim().length < 5) {
      showToast('Reason required', { message: 'Enter at least 5 characters.', variant: 'warning' });
      return;
    }
    setSavingCorrection(true);
    if (isSelectedSessionInWindow) {
      const { error } = await supabase.rpc('update_session_attendance_within_window', {
        p_record_id: correctTarget.id,
        p_new_status: newStatus,
        p_reason: reason.trim(),
      });
      setSavingCorrection(false);
      if (error) {
        showToast('Edit failed', { message: error.message, variant: 'error' });
        return;
      }
      showToast('Attendance updated directly (within edit window)', { variant: 'success' });
    } else {
      const { error } = await supabase.rpc('submit_teacher_correction', {
        p_record_id: correctTarget.id,
        p_updated_status: newStatus,
        p_reason: reason.trim(),
      });
      setSavingCorrection(false);
      if (error) {
        showToast('Correction failed', { message: error.message, variant: 'error' });
        return;
      }
      showToast('Correction recorded in audit log', { variant: 'success' });
    }
    setCorrectTarget(null);
    setReason('');
    if (selectedSession) void openSessionDetail(selectedSession);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Attendance Submission History</h1>
        <p className="text-sm text-[#64748B]">Inspect submitted lecture sessions and audit individual marks.</p>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : sessions.length === 0 ? (
        <EmptyState title="No submitted sessions yet" description="Completed attendance sessions appear here." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Division</th>
                  <th className="px-5 py-3">Time Slot</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-5 py-3 font-medium">{formatDateDisplay(s.session_date)}</td>
                    <td className="px-5 py-3"><span className="font-mono text-xs font-semibold mr-1.5">{s.subject?.code}</span>{s.subject?.name}</td>
                    <td className="px-5 py-3">{s.division?.name}</td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{formatTime12h(s.time_slot?.start_time)} – {formatTime12h(s.time_slot?.end_time)}</td>
                    <td className="px-5 py-3"><StatusBadge status={s.lecture_type} /></td>
                    <td className="px-5 py-3 text-right">
                      <button type="button" onClick={() => void openSessionDetail(s)} className="text-xs font-semibold text-[#4F46E5] hover:underline">
                        View Roster
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(selectedSession)}
        onClose={() => setSelectedSession(null)}
        title={`${selectedSession?.subject?.code ?? ''} — ${formatDateDisplay(selectedSession?.session_date ?? '')}`}
        subtitle={`${selectedSession?.division?.name ?? ''} • ${
          isSelectedSessionInWindow
            ? `Direct Edit Window Active (${editWindowMinutes}m)`
            : 'Locked / Past Window — Audited Correction'
        }`}
        maxWidthClass="max-w-2xl"
      >
        <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
          {sessionRecords.map((rec) => (
            <div key={rec.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
              <div>
                <p className="font-medium">{rec.student?.full_name}</p>
                <p className="text-xs text-[#64748B] font-mono">{rec.student?.roll_number}</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={rec.status} />
                <button
                  type="button"
                  onClick={() => {
                    setCorrectTarget(rec);
                    setNewStatus(rec.status === 'present' ? 'absent' : 'present');
                  }}
                  className="p-2 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-[#27272A]"
                  title="Correct attendance"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(correctTarget)}
        onClose={() => setCorrectTarget(null)}
        title={isSelectedSessionInWindow ? 'Direct Edit (Within Window)' : 'Audited Attendance Correction'}
      >
        <form onSubmit={handleSubmitCorrection} className="space-y-4">
          <p className="text-xs text-[#64748B]">
            Changing status for <strong>{correctTarget?.student?.full_name}</strong> (Current: <strong className="uppercase">{correctTarget?.status}</strong>)
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1">Updated Status</label>
            <select value={newStatus} onChange={(e) => setNewStatus(e.target.value as AttendanceStatus)} className="input-field">
              <option value="present">Present</option>
              <option value="absent">Absent</option>
              <option value="late">Late</option>
              <option value="approved_leave">Approved Leave</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Mandatory Reason</label>
            <textarea required minLength={5} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="input-field" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCorrectTarget(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingCorrection} className="btn-primary">
              {savingCorrection ? 'Submitting...' : 'Submit Correction'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function TeacherCorrectionsPage() {
  const { teacher } = useAuth();
  const { showToast } = useToast();
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!teacher) return;
    setLoading(true);
    const { data } = await supabase
      .from('attendance_corrections')
      .select('*, student:students(full_name, roll_number), session:attendance_sessions(session_date, subject:subjects(code, name))')
      .eq('teacher_id', teacher.id)
      .order('created_at', { ascending: false });
    if (data) setCorrections(data as AttendanceCorrection[]);
    setLoading(false);
  }, [teacher]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecision = async (id: string, decision: 'under_review' | 'approved' | 'rejected') => {
    const { error } = await supabase.rpc('review_attendance_correction', {
      p_correction_id: id,
      p_decision: decision,
      p_review_notes: reviewNotes[id]?.trim() || `Marked ${decision.replace('_', ' ')} by faculty`,
    });
    if (error) {
      showToast('Review failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Request marked ${decision.replace('_', ' ')}`, { variant: 'success' });
    void load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Correction Review</h1>
        <p className="text-sm text-[#64748B]">Authorized review and audit trail for your assigned sessions.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={4} />
      ) : corrections.length === 0 ? (
        <EmptyState title="No correction requests" description="Student or faculty correction requests for your classes appear here." />
      ) : (
        <div className="card-surface divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
          {corrections.map((c) => {
            const canReview = c.approval_status === 'pending' || c.approval_status === 'under_review';
            return (
              <div key={c.id} className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm">{c.student?.full_name} ({c.student?.roll_number})</span>
                    <StatusBadge status={c.approval_status} />
                  </div>
                  <p className="text-xs text-[#64748B]">
                    {c.session?.subject?.code} &middot; {c.session?.session_date}
                  </p>
                  <div className="flex items-center gap-1.5 text-xs">
                    <StatusBadge status={c.original_status} />
                    <span>&rarr;</span>
                    <StatusBadge status={c.updated_status} />
                  </div>
                  <p className="text-xs text-[#0F172A] dark:text-[#FAFAFA]">Reason: {c.reason}</p>
                  {c.evidence_url && (
                    <a href={c.evidence_url} target="_blank" rel="noreferrer" className="text-xs text-[#4F46E5] hover:underline">
                      View supporting document &rarr;
                    </a>
                  )}
                </div>

                {canReview && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={reviewNotes[c.id] ?? ''}
                      onChange={(e) => setReviewNotes((n) => ({ ...n, [c.id]: e.target.value }))}
                      placeholder="Review note (optional)"
                      className="input-field py-2 text-xs sm:w-44"
                    />
                    {c.approval_status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => void handleDecision(c.id, 'under_review')}
                        className="btn-secondary text-xs px-3 py-2 min-h-[38px]"
                      >
                        <Clock className="w-3.5 h-3.5" /> Under Review
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDecision(c.id, 'approved')}
                      className="px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold bg-emerald-50 text-[#059669] border border-emerald-200 hover:bg-emerald-100 inline-flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecision(c.id, 'rejected')}
                      className="px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold bg-red-50 text-[#DC2626] border border-red-200 hover:bg-red-100 inline-flex items-center justify-center gap-1"
                    >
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
