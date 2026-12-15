import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Copy,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import QRCode from 'qrcode';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { EmptyState } from '../../components/ui/EmptyState';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Modal } from '../../components/ui/Modal';
import { LeaveWorkflowCardDetails, computeInclusiveLeaveDays } from '../../components/shared/LeaveWorkflowCard';
import {
  calculateAttendancePercentage,
  formatDateDisplay,
  getTodayInKolkata,
} from '../../utils/attendance';
import { detectConsecutiveAbsences } from '../../utils/intelligence';
import type {
  AttendanceRecord,
  AttendanceSession,
  Batch,
  LeaveApplication,
  QrAttendanceToken,
  QrCheckin,
  Student,
  TeacherSubjectAssignment,
  TimeSlot,
} from '../../types/database';

/* ============================================================================
 * 1. TEACHER SMART CLASS ANALYTICS
 * ============================================================================ */

export function TeacherAnalyticsPage() {
  const { teacher, settings } = useAuth();
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [inspectStudent, setInspectStudent] = useState<{
    id: string;
    name: string;
    roll: string;
    records: AttendanceRecord[];
  } | null>(null);

  const lateCounts = (settings?.late_policy ?? 'count_as_present') !== 'count_as_absent';
  const minThreshold = settings?.min_attendance_percentage ?? 75;

  const loadAnalytics = useCallback(async () => {
    if (!teacher) return;
    setLoading(true);
    const { data: sessData } = await supabase
      .from('attendance_sessions')
      .select('*, subject:subjects(id, code, name), division:divisions(id, name)')
      .eq('teacher_id', teacher.id)
      .order('session_date', { ascending: false });

    const sessList = (sessData as AttendanceSession[] | null) ?? [];
    setSessions(sessList);

    if (sessList.length > 0) {
      const ids = sessList.map((s) => s.id);
      const { data: recData } = await supabase
        .from('attendance_records')
        .select(
          '*, student:students(id, full_name, roll_number, prn_number), session:attendance_sessions(session_date, subject_id, subject:subjects(code, name), division:divisions(name))'
        )
        .in('session_id', ids);
      if (recData) setRecords(recData as AttendanceRecord[]);
    } else {
      setRecords([]);
    }
    setLoading(false);
  }, [teacher]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const filteredRecords = useMemo(() => {
    if (subjectFilter === 'all') return records;
    return records.filter((r) => r.session?.subject_id === subjectFilter);
  }, [records, subjectFilter]);

  const subjectsList = useMemo(() => {
    const map = new Map<string, { id: string; code: string; name: string }>();
    sessions.forEach((s) => {
      if (s.subject) map.set(s.subject.id, s.subject);
    });
    return [...map.values()];
  }, [sessions]);

  const studentSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        roll: string;
        prn: string;
        total: number;
        present: number;
        absent: number;
        late: number;
        recs: AttendanceRecord[];
      }
    >();

    filteredRecords.forEach((r) => {
      if (!r.student) return;
      const entry = map.get(r.student_id) ?? {
        id: r.student_id,
        name: r.student.full_name,
        roll: r.student.roll_number,
        prn: r.student.prn_number,
        total: 0,
        present: 0,
        absent: 0,
        late: 0,
        recs: [],
      };
      entry.total += 1;
      if (r.status === 'present') entry.present += 1;
      else if (r.status === 'absent') entry.absent += 1;
      else if (r.status === 'late') entry.late += 1;
      entry.recs.push(r);
      map.set(r.student_id, entry);
    });

    return [...map.values()]
      .map((s) => ({
        ...s,
        percentage: calculateAttendancePercentage(
          s.present + (lateCounts ? s.late : 0),
          s.total
        ),
      }))
      .sort((a, b) => a.percentage - b.percentage);
  }, [filteredRecords, lateCounts]);

  const defaulters = useMemo(
    () => studentSummary.filter((s) => s.total > 0 && s.percentage < minThreshold),
    [studentSummary, minThreshold]
  );

  const consecutiveAlerts = useMemo(
    () => detectConsecutiveAbsences(filteredRecords, 3),
    [filteredRecords]
  );

  const overallRate = useMemo(() => {
    if (filteredRecords.length === 0) return 0;
    const attended = filteredRecords.filter(
      (r) => r.status === 'present' || (lateCounts && r.status === 'late')
    ).length;
    return calculateAttendancePercentage(attended, filteredRecords.length);
  }, [filteredRecords, lateCounts]);

  const sessionTrendData = useMemo(() => {
    const byDate = new Map<string, { date: string; attended: number; total: number }>();
    filteredRecords.forEach((r) => {
      const d = r.session?.session_date;
      if (!d) return;
      const cur = byDate.get(d) ?? { date: d, attended: 0, total: 0 };
      cur.total += 1;
      if (r.status === 'present' || (lateCounts && r.status === 'late')) cur.attended += 1;
      byDate.set(d, cur);
    });
    return [...byDate.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map((d) => ({
        label: d.date.slice(5),
        rate: calculateAttendancePercentage(d.attended, d.total),
      }));
  }, [filteredRecords, lateCounts]);

  if (loading) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl font-bold">Smart Class Analytics</h1>
        <TableSkeleton rows={5} />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Smart Class Analytics</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Class attendance trends, consecutive absence detection, and defaulter profiles.
          </p>
        </div>
        <select
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
          className="input-field w-full sm:w-64"
        >
          <option value="all">All Assigned Subjects</option>
          {subjectsList.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} — {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-metrics">
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B]">Sessions Conducted</p>
          <p className="text-2xl font-bold mt-1">
            {subjectFilter === 'all'
              ? sessions.length
              : sessions.filter((s) => s.subject_id === subjectFilter).length}
          </p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B]">Overall Class Rate</p>
          <p className="text-2xl font-bold mt-1 text-[#4F46E5]">{overallRate}%</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B]">Below {minThreshold}% Threshold</p>
          <p className="text-2xl font-bold mt-1 text-[#DC2626]">{defaulters.length}</p>
        </div>
        <div className="card-surface p-4">
          <p className="text-xs text-[#64748B]">3+ Consecutive Absences</p>
          <p className="text-2xl font-bold mt-1 text-[#D97706]">{consecutiveAlerts.length}</p>
        </div>
      </div>

      {sessionTrendData.length > 0 && (
        <div className="card-surface p-5">
          <div className="flex items-center gap-2 mb-4">
            <BarChart3 className="w-4 h-4 text-[#4F46E5]" />
            <h2 className="font-semibold text-sm">Recent Daily Attendance Rate (%)</h2>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sessionTrendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="rate" fill="#4F46E5" radius={[6, 6, 0, 0]} name="Attendance %" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {consecutiveAlerts.length > 0 && (
        <div className="card-surface p-5 space-y-3 border-l-4 border-l-[#D97706]">
          <div className="flex items-center gap-2 text-[#D97706]">
            <AlertTriangle className="w-4 h-4" />
            <h2 className="font-semibold text-sm">Consecutive Absence Alerts (3+ Missed in a Row)</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {consecutiveAlerts.map((a) => (
              <div key={a.studentId} className="p-3 rounded-xl elevated-surface text-xs space-y-1">
                <p className="font-semibold text-sm">{a.studentName}</p>
                <p className="font-mono text-[#64748B]">Roll: {a.rollNumber}</p>
                <p className="text-[#DC2626] font-semibold">
                  {a.streak} consecutive absences &middot; Latest: {formatDateDisplay(a.lastDate)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Users className="w-4 h-4 text-[#4F46E5]" /> Student-wise Attendance Standing
          </h2>
          <span className="text-xs text-[#64748B]">{studentSummary.length} students</span>
        </div>
        {studentSummary.length === 0 ? (
          <EmptyState
            title="No attendance data yet"
            description="Conduct lecture sessions to unlock class analytics and defaulter insights."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Roll</th>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Attended / Total</th>
                  <th className="px-5 py-3">Rate</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] tabular-metrics">
                {studentSummary.map((st) => (
                  <tr key={st.id}>
                    <td className="px-5 py-3 font-mono text-xs">{st.roll}</td>
                    <td className="px-5 py-3 font-medium">{st.name}</td>
                    <td className="px-5 py-3">
                      {st.present + (lateCounts ? st.late : 0)} / {st.total}
                    </td>
                    <td className="px-5 py-3 font-bold">{st.percentage}%</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={st.percentage >= minThreshold ? 'Safe' : 'Shortage'} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setInspectStudent({
                            id: st.id,
                            name: st.name,
                            roll: st.roll,
                            records: st.recs,
                          })
                        }
                        className="text-xs font-semibold text-[#4F46E5] hover:underline"
                      >
                        Inspect History
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        isOpen={Boolean(inspectStudent)}
        onClose={() => setInspectStudent(null)}
        title={`${inspectStudent?.name ?? ''} (${inspectStudent?.roll ?? ''})`}
        subtitle="Recent recorded lectures with you"
        maxWidthClass="max-w-xl"
      >
        <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] max-h-96 overflow-y-auto">
          {inspectStudent?.records.map((r) => (
            <div key={r.id} className="py-2.5 flex items-center justify-between text-sm">
              <div>
                <p className="font-medium">
                  {r.session?.subject?.code} &middot; {formatDateDisplay(r.session?.session_date ?? '')}
                </p>
                <p className="text-xs text-[#64748B]">{r.session?.division?.name}</p>
              </div>
              <StatusBadge status={r.status} />
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 2. TEACHER LEAVE REQUEST REVIEW
 * ============================================================================ */

export function TeacherLeavesPage() {
  const { teacher } = useAuth();
  const { showToast } = useToast();
  const [leaves, setLeaves] = useState<LeaveApplication[]>([]);
  const [filter, setFilter] = useState<'all' | 'pending' | 'under_review' | 'awaiting_hod' | 'approved' | 'rejected'>('all');
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!teacher) return;
    setLoading(true);
    const { data } = await supabase
      .from('leave_applications')
      .select(
        `*, student:students(full_name, roll_number, prn_number, division:divisions(name), course:courses(code)),
         assigned_teacher:teachers(id, faculty_id, profile:profiles!teachers_profile_id_fkey(full_name)),
         teacher_reviewer:profiles!leave_applications_teacher_reviewed_by_fkey(full_name),
         hod_reviewer:profiles!leave_applications_hod_reviewed_by_fkey(full_name)`
      )
      .order('created_at', { ascending: false });
    if (data) setLeaves(data as LeaveApplication[]);
    setLoading(false);
  }, [teacher]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecision = async (leave: LeaveApplication, decision: 'approved' | 'rejected' | 'under_review') => {
    const days = leave.duration_days ?? computeInclusiveLeaveDays(leave.start_date, leave.end_date);
    const { error } = await supabase.rpc('review_leave_application', {
      p_leave_id: leave.id,
      p_decision: decision,
      p_remarks: remarks[leave.id]?.trim() || `Reviewed by Class Teacher (${decision.replace('_', ' ')})`,
    });
    if (error) {
      showToast('Review failed', { message: error.message, variant: 'error' });
      return;
    }
    if (decision === 'approved' && days > 5) {
      showToast('Approved by Class Teacher & Forwarded to HOD', {
        message: 'Because this leave exceeds 5 days, it now awaits final HOD approval before attendance is marked Approved Leave.',
        variant: 'info',
      });
    } else {
      showToast(`Leave marked ${decision.replace('_', ' ')}`, {
        message:
          decision === 'approved'
            ? 'All subject attendance records for those leave dates are automatically set to Approved Leave.'
            : undefined,
        variant: decision === 'rejected' ? 'warning' : 'success',
      });
    }
    void load();
  };

  const visible = filter === 'all' ? leaves : leaves.filter((l) => l.status === filter);

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Student Leave Applications</h1>
          <p className="text-sm text-[#64748B]">
            Leaves up to 5 days receive final approval here; leaves over 5 days forward to HOD after your approval.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'pending', 'under_review', 'awaiting_hod', 'approved', 'rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border ${
                filter === st
                  ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                  : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
              }`}
            >
              {st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {teacher && teacher.can_approve_leaves === false && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          Institutional policy restricts final leave approval to administrators for your profile. You can inspect applications or escalate remarks.
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={4} />
      ) : visible.length === 0 ? (
        <EmptyState title="No leave requests match this filter" description="Student leave submissions appear here." />
      ) : (
        <div className="space-y-3">
          {visible.map((l) => {
            const stage = l.workflow_stage ?? (l.status === 'awaiting_hod' ? 'hod_review' : 'teacher_review');
            const days = l.duration_days ?? computeInclusiveLeaveDays(l.start_date, l.end_date);
            const canAct = stage === 'teacher_review' && (l.status === 'pending' || l.status === 'under_review');
            return (
              <div key={l.id} className="card-surface p-5 space-y-3">
                <LeaveWorkflowCardDetails leave={l} />

                {canAct && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2">
                    <input
                      type="text"
                      placeholder="Optional Class Teacher remarks..."
                      value={remarks[l.id] ?? ''}
                      onChange={(e) => setRemarks((p) => ({ ...p, [l.id]: e.target.value }))}
                      className="input-field flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => void handleDecision(l, 'under_review')}
                      className="btn-secondary text-xs min-h-[40px]"
                    >
                      <Clock className="w-3.5 h-3.5" /> Under Review
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecision(l, 'approved')}
                      className="btn-primary bg-[#059669] hover:bg-emerald-700 text-xs min-h-[40px]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {days > 5 ? 'Approve & Forward to HOD' : 'Approve Leave'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDecision(l, 'rejected')}
                      className="btn-primary bg-[#DC2626] hover:bg-red-700 text-xs min-h-[40px]"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                )}

                {l.status === 'awaiting_hod' && (
                  <p className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8]">
                    Forwarded to Department HOD — awaiting final HOD approval (&gt; 5 days).
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 3. TEACHER OPTIONAL QR ATTENDANCE MODULE
 * ============================================================================ */

export function TeacherQrAttendancePage() {
  const { teacher, settings } = useAuth();
  const { showToast } = useToast();

  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [loading, setLoading] = useState(true);

  const [assignmentId, setAssignmentId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [timeSlotId, setTimeSlotId] = useState('');
  const [lectureType, setLectureType] = useState<'Theory' | 'Practical' | 'Tutorial'>('Theory');
  const [expiryMinutes, setExpiryMinutes] = useState(5);

  const [activeToken, setActiveToken] = useState<QrAttendanceToken | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [checkins, setCheckins] = useState<QrCheckin[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [creating, setCreating] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  const loadInit = useCallback(async () => {
    if (!teacher) return;
    setLoading(true);
    const [aRes, bRes, tsRes, tokRes] = await Promise.all([
      supabase
        .from('teacher_subject_assignments')
        .select('*, subject:subjects(*), division:divisions(*), semester:semesters(*), academic_year:academic_years(*)')
        .eq('teacher_id', teacher.id),
      supabase.from('batches').select('*').order('name'),
      supabase.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
      supabase
        .from('qr_attendance_tokens')
        .select('*, subject:subjects(code, name), division:divisions(name)')
        .eq('teacher_id', teacher.id)
        .eq('is_active', true)
        .is('finalized_session_id', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (aRes.data) setAssignments(aRes.data as TeacherSubjectAssignment[]);
    if (bRes.data) setBatches(bRes.data as Batch[]);
    if (tsRes.data) setTimeSlots(tsRes.data as TimeSlot[]);
    if (tokRes.data) setActiveToken(tokRes.data as QrAttendanceToken);
    setLoading(false);
  }, [teacher]);

  useEffect(() => {
    void loadInit();
  }, [loadInit]);

  // Render QR image + poll check-ins reliably over API gateway (Realtime anon lacks cookie auth)
  const loadCheckins = useCallback(async (tokenId: string) => {
    const { data } = await supabase
      .from('qr_checkins')
      .select('*, student:students(id, full_name, roll_number, prn_number)')
      .eq('qr_token_id', tokenId)
      .order('checked_in_at', { ascending: false });
    if (data) setCheckins(data as QrCheckin[]);
  }, []);

  useEffect(() => {
    if (!activeToken) {
      setQrDataUrl('');
      setCheckins([]);
      setSecondsLeft(0);
      return;
    }

    const checkinUrl = `${window.location.origin}/student/qr-checkin?token=${encodeURIComponent(activeToken.token_code)}`;
    void QRCode.toDataURL(checkinUrl, { width: 260, margin: 2 }).then(setQrDataUrl);
    setSecondsLeft(Math.max(0, Math.floor((new Date(activeToken.expires_at).getTime() - Date.now()) / 1000)));
    void loadCheckins(activeToken.id);

    const pollTimer = window.setInterval(() => void loadCheckins(activeToken.id), 3000);
    const timer = window.setInterval(() => {
      const diff = Math.max(0, Math.floor((new Date(activeToken.expires_at).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);
    }, 1000);

    return () => {
      window.clearInterval(pollTimer);
      window.clearInterval(timer);
    };
  }, [activeToken, loadCheckins]);

  if (settings && settings.enable_qr_attendance === false) {
    return (
      <EmptyState
        title="QR Attendance Module Disabled"
        description="Your institution administrator has disabled temporary QR check-ins in System Settings."
      />
    );
  }

  const selectedAssignment = assignments.find((a) => a.id === assignmentId);
  const availableBatches = selectedAssignment
    ? batches.filter((b) => b.division_id === selectedAssignment.division_id)
    : [];

  const handleGenerateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacher || !selectedAssignment || !timeSlotId) {
      showToast('Select class/subject and time slot', { variant: 'warning' });
      return;
    }
    setCreating(true);
    const tokenCode = `${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const shortPin = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000).toISOString();

    const { data, error } = await supabase
      .from('qr_attendance_tokens')
      .insert({
        teacher_id: teacher.id,
        subject_id: selectedAssignment.subject_id,
        division_id: selectedAssignment.division_id,
        batch_id: batchId || null,
        academic_year_id: selectedAssignment.academic_year_id,
        semester_id: selectedAssignment.semester_id,
        session_date: getTodayInKolkata(),
        time_slot_id: timeSlotId,
        lecture_type: lectureType,
        token_code: tokenCode,
        short_pin: shortPin,
        expires_at: expiresAt,
        is_active: true,
      })
      .select('*, subject:subjects(code, name), division:divisions(name)')
      .single();

    setCreating(false);
    if (error || !data) {
      showToast('Failed to generate QR session', { message: error?.message, variant: 'error' });
      return;
    }
    setActiveToken(data as QrAttendanceToken);
    showToast('QR session started', { message: `Share PIN ${shortPin} or project the QR code.`, variant: 'success' });
  };

  const handleCloseToken = async () => {
    if (!activeToken) return;
    await supabase.from('qr_attendance_tokens').update({ is_active: false }).eq('id', activeToken.id);
    setActiveToken(null);
    showToast('QR session cancelled', { variant: 'info' });
  };

  const handleFinalizeSession = async () => {
    if (!activeToken || !teacher) return;
    setFinalizing(true);

    // Fetch eligible division/batch students
    const { data: enrolled } = await supabase
      .from('student_enrollments')
      .select('student:students(*)')
      .eq('division_id', activeToken.division_id)
      .eq('subject_id', activeToken.subject_id)
      .eq('status', 'active');

    let roster: Student[] = [];
    if (enrolled && enrolled.length > 0) {
      roster = enrolled
        .map((r) => (r as unknown as { student: Student | null }).student)
        .filter((s): s is Student => Boolean(s && s.is_active));
    } else {
      const { data: divSt } = await supabase
        .from('students')
        .select('*')
        .eq('division_id', activeToken.division_id)
        .eq('verification_status', 'verified')
        .eq('is_active', true);
      roster = (divSt as Student[] | null) ?? [];
    }

    if (activeToken.batch_id) {
      roster = roster.filter((s) => s.batch_id === activeToken.batch_id);
    }

    const checkedIds = new Set(checkins.map((c) => c.student_id));
    const recordsPayload = roster.map((s) => ({
      student_id: s.id,
      status: checkedIds.has(s.id) ? 'present' : 'absent',
    }));

    if (recordsPayload.length === 0) {
      setFinalizing(false);
      showToast('No enrolled students found for this class', { variant: 'error' });
      return;
    }

    const { data: sessId, error } = await supabase.rpc('submit_attendance_atomic', {
      p_subject_id: activeToken.subject_id,
      p_division_id: activeToken.division_id,
      p_academic_year_id: activeToken.academic_year_id,
      p_semester_id: activeToken.semester_id,
      p_session_date: activeToken.session_date,
      p_time_slot_id: activeToken.time_slot_id,
      p_lecture_type: activeToken.lecture_type,
      p_topic_covered: 'Recorded via QR Check-In',
      p_records: recordsPayload,
      p_batch_id: activeToken.batch_id ?? null,
    });

    if (error) {
      setFinalizing(false);
      showToast('Finalization failed', { message: error.message, variant: 'error' });
      return;
    }

    await supabase
      .from('qr_attendance_tokens')
      .update({ is_active: false, finalized_session_id: sessId as string })
      .eq('id', activeToken.id);

    setFinalizing(false);
    setActiveToken(null);
    showToast('QR attendance finalized atomically', {
      message: `${checkedIds.size} Present, ${roster.length - checkedIds.size} Absent.`,
      variant: 'success',
    });
  };

  if (loading) {
    return <TableSkeleton rows={4} />;
  }

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div>
        <h1 className="font-display text-2xl font-bold">QR Lecture Check-In</h1>
        <p className="text-sm text-[#64748B]">
          Project a temporary expiring QR code + 6-digit PIN. Enrolled students check in from their portal, then you review &amp; finalize.
        </p>
      </div>

      {!activeToken ? (
        <form onSubmit={handleGenerateQr} className="card-surface p-6 space-y-4 max-w-2xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Assigned Subject &amp; Division</label>
              <select
                required
                value={assignmentId}
                onChange={(e) => {
                  setAssignmentId(e.target.value);
                  setBatchId('');
                  const found = assignments.find((a) => a.id === e.target.value);
                  if (found?.subject) setLectureType(found.subject.lecture_type);
                }}
                className="input-field"
              >
                <option value="">Select Subject &amp; Class</option>
                {assignments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.subject?.code} — {a.subject?.name} ({a.division?.name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Time Slot</label>
              <select required value={timeSlotId} onChange={(e) => setTimeSlotId(e.target.value)} className="input-field">
                <option value="">Select Time Slot</option>
                {timeSlots.map((ts) => (
                  <option key={ts.id} value={ts.id}>{ts.label}</option>
                ))}
              </select>
            </div>
            {availableBatches.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1">Practical Batch (Optional)</label>
                <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="input-field">
                  <option value="">Entire Division</option>
                  {availableBatches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">QR Expiry Window</label>
              <select value={expiryMinutes} onChange={(e) => setExpiryMinutes(Number(e.target.value))} className="input-field">
                <option value={2}>2 Minutes</option>
                <option value={5}>5 Minutes</option>
                <option value={10}>10 Minutes</option>
                <option value={15}>15 Minutes</option>
              </select>
            </div>
          </div>

          <button type="submit" disabled={creating} className="btn-primary">
            <QrCode className="w-4 h-4" />
            {creating ? 'Generating...' : 'Generate Temporary QR Code'}
          </button>
        </form>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="card-surface p-6 flex flex-col items-center text-center space-y-4">
            <div>
              <StatusBadge status={secondsLeft > 0 ? 'Active' : 'Expired'} />
              <h2 className="font-display text-lg font-bold mt-2">
                {activeToken.subject?.code} &middot; {activeToken.division?.name}
              </h2>
              <p className="text-xs text-[#64748B]">Date: {formatDateDisplay(activeToken.session_date)}</p>
            </div>

            {qrDataUrl && (
              <div className="p-3 bg-white rounded-2xl border border-[#E2E8F0] shadow-sm">
                <img src={qrDataUrl} alt="Attendance Check-In QR Code" className="w-56 h-56" />
              </div>
            )}

            <div className="space-y-1">
              <p className="text-xs text-[#64748B] uppercase tracking-wider font-semibold">Manual Check-In PIN</p>
              <div className="flex items-center justify-center gap-2">
                <p className="font-mono text-3xl font-bold tracking-widest text-[#4F46E5]">{activeToken.short_pin}</p>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(activeToken.short_pin);
                    showToast('PIN copied to clipboard', { variant: 'info' });
                  }}
                  aria-label="Copy PIN"
                  className="p-2 rounded-lg border border-[#E2E8F0] dark:border-[#3F3F46] hover:bg-slate-50 dark:hover:bg-zinc-800"
                >
                  <Copy className="w-4 h-4 text-[#4F46E5]" />
                </button>
              </div>
            </div>

            <div className="text-xs font-semibold tabular-metrics">
              {secondsLeft > 0 ? (
                <span className="text-[#059669]">
                  Expires in {Math.floor(secondsLeft / 60)}m {secondsLeft % 60}s
                </span>
              ) : (
                <span className="text-[#DC2626]">QR Window Expired — Review &amp; Finalize below</span>
              )}
            </div>

            <div className="flex flex-wrap gap-2 w-full pt-2">
              <button type="button" onClick={() => void handleCloseToken()} className="btn-secondary flex-1">
                Cancel Session
              </button>
              <button
                type="button"
                disabled={finalizing}
                onClick={() => void handleFinalizeSession()}
                className="btn-primary flex-1"
              >
                <CheckCircle2 className="w-4 h-4" />
                {finalizing ? 'Finalizing...' : `Finalize (${checkins.length} Present)`}
              </button>
            </div>
          </div>

          <div className="card-surface p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-[#4F46E5]" /> Live Student Check-Ins ({checkins.length})
              </h3>
              <button
                type="button"
                onClick={() => activeToken && void loadCheckins(activeToken.id)}
                className="btn-secondary text-xs py-1.5 px-2.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>
            {checkins.length === 0 ? (
              <EmptyState
                title="Waiting for check-ins"
                description="As enrolled students enter the PIN or scan the QR link, they appear here automatically."
              />
            ) : (
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] max-h-96 overflow-y-auto">
                {checkins.map((c) => (
                  <div key={c.id} className="py-2.5 flex items-center justify-between text-sm">
                    <div>
                      <p className="font-medium">{c.student?.full_name}</p>
                      <p className="text-xs text-[#64748B] font-mono">{c.student?.roll_number}</p>
                    </div>
                    <StatusBadge status="present" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
