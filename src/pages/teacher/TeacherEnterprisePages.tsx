import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Maximize2,
  Minimize2,
  PlusCircle,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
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
import { apiRequest } from '../../utils/apiClient';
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
 * 3. TEACHER PRESENCEGUARD LIVE & QR ATTENDANCE MODULE
 * ============================================================================ */

interface QrSlotItem {
  token: string;
  slot: number;
  validFromMs: number;
  validUntilMs: number;
}

interface LiveAttemptItem {
  id: string;
  student_id: string;
  verification_outcome: string;
  failure_code: string | null;
  failure_reason: string | null;
  distance_meters: number | null;
  reported_accuracy_meters: number | null;
  created_at: string;
  student?: { full_name?: string; roll_number?: string } | null;
}

interface LiveDeviceReqItem {
  id: string;
  requested_device_label: string | null;
  reason: string;
  status: string;
  student?: { full_name?: string; roll_number?: string } | null;
}

export function TeacherQrAttendancePage() {
  const { teacher, settings } = useAuth();
  const { showToast } = useToast();

  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [loading, setLoading] = useState(true);

  const [assignmentId, setAssignmentId] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('assignment') ?? '';
  });
  const [batchId, setBatchId] = useState('');
  const [timeSlotId, setTimeSlotId] = useState('');
  const [campusLocationId, setCampusLocationId] = useState('');
  const [campusLocations, setCampusLocations] = useState<Array<{ id: string; name: string; radius_meters: number; is_default: boolean }>>([]);
  const [lectureType, setLectureType] = useState<'Theory' | 'Practical' | 'Tutorial'>('Theory');
  const [expiryMinutes, setExpiryMinutes] = useState<number>(() => settings?.live_attendance_session_minutes ?? 2);
  const [teacherNotes, setTeacherNotes] = useState('');

  const [activeToken, setActiveToken] = useState<QrAttendanceToken | null>(null);
  const [qrSlots, setQrSlots] = useState<QrSlotItem[]>([]);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [currentSlotMeta, setCurrentSlotMeta] = useState<{ slot: number; qrSecondsLeft: number; mainSecondsLeft: number }>({
    slot: 0,
    qrSecondsLeft: 5,
    mainSecondsLeft: 0,
  });

  const [checkins, setCheckins] = useState<QrCheckin[]>([]);
  const [roster, setRoster] = useState<Array<{ id: string; full_name: string; roll_number: string; prn_number: string }>>([]);
  const [attempts, setAttempts] = useState<LiveAttemptItem[]>([]);
  const [deviceRequests, setDeviceRequests] = useState<LiveDeviceReqItem[]>([]);
  const [rosterTab, setRosterTab] = useState<'all' | 'verified' | 'pending' | 'rejected'>('all');
  const [rosterSearch, setRosterSearch] = useState('');

  const [projectorMode, setProjectorMode] = useState(false);
  const [creating, setCreating] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [extending, setExtending] = useState(false);

  const [resolveTarget, setResolveTarget] = useState<{ studentId: string; studentName: string; rollNumber: string } | null>(null);
  const [resolveDecision, setResolveDecision] = useState<'assisted_verified' | 'rejected'>('assisted_verified');
  const [resolveReason, setResolveReason] = useState('');
  const [resolving, setResolving] = useState(false);

  const loadInit = useCallback(async () => {
    if (!teacher) return;
    setLoading(true);
    const [aRes, bRes, tsRes, activePg] = await Promise.all([
      supabase
        .from('teacher_subject_assignments')
        .select('*, subject:subjects(*), division:divisions(*), semester:semesters(*), academic_year:academic_years(*)')
        .eq('teacher_id', teacher.id),
      supabase.from('batches').select('*').order('name'),
      supabase.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
      apiRequest<{
        sessions: QrAttendanceToken[];
        campusLocations?: Array<{ id: string; name: string; radius_meters: number; is_default: boolean }>;
        serverNowMs: number;
      }>('/api/presence/teacher/sessions/active', { method: 'GET' }),
    ]);

    if (aRes.data) setAssignments(aRes.data as TeacherSubjectAssignment[]);
    if (bRes.data) setBatches(bRes.data as Batch[]);
    if (tsRes.data) setTimeSlots(tsRes.data as TimeSlot[]);
    if (activePg.ok && activePg.data) {
      if (activePg.data.campusLocations) {
        setCampusLocations(activePg.data.campusLocations);
      }
      if (activePg.data.sessions?.[0]) {
        setServerOffsetMs(activePg.data.serverNowMs - Date.now());
        setActiveToken(activePg.data.sessions[0]);
      }
    }
    setLoading(false);
  }, [teacher]);

  useEffect(() => {
    void loadInit();
  }, [loadInit]);

  const loadLiveRoster = useCallback(async (tokenId: string) => {
    const res = await apiRequest<{
      session: QrAttendanceToken;
      roster: Array<{ id: string; full_name: string; roll_number: string; prn_number: string }>;
      checkins: QrCheckin[];
      attempts: LiveAttemptItem[];
      deviceRequests: LiveDeviceReqItem[];
      serverNowMs: number;
    }>(`/api/presence/teacher/sessions/${tokenId}/live`, { method: 'GET' });
    if (res.ok && res.data) {
      setServerOffsetMs(res.data.serverNowMs - Date.now());
      setActiveToken(res.data.session);
      setRoster(res.data.roster ?? []);
      setCheckins(res.data.checkins ?? []);
      setAttempts(res.data.attempts ?? []);
      setDeviceRequests(res.data.deviceRequests ?? []);
    }
  }, []);

  const fetchQrBatch = useCallback(async (tokenId: string) => {
    const res = await apiRequest<{
      isActive: boolean;
      expired: boolean;
      serverNowMs: number;
      slots: QrSlotItem[];
    }>(`/api/presence/teacher/sessions/${tokenId}/qr`, { method: 'GET' });
    if (res.ok && res.data) {
      setServerOffsetMs(res.data.serverNowMs - Date.now());
      if (!res.data.isActive) {
        setQrSlots([]);
        setQrDataUrl('');
      } else {
        setQrSlots(res.data.slots ?? []);
      }
    }
  }, []);

  const activeTokenId = activeToken?.id ?? null;

  useEffect(() => {
    if (!activeTokenId) {
      setQrSlots([]);
      setQrDataUrl('');
      setCheckins([]);
      setRoster([]);
      setAttempts([]);
      return;
    }

    void Promise.all([loadLiveRoster(activeTokenId), fetchQrBatch(activeTokenId)]);
    const livePoll = window.setInterval(() => void loadLiveRoster(activeTokenId), 4000);
    return () => window.clearInterval(livePoll);
  }, [activeTokenId, fetchQrBatch, loadLiveRoster]);

  // Synchronized 5-second local QR rotation & batch refill without per-tick DB writes
  useEffect(() => {
    if (!activeToken) return;
    let lastRenderedSlot = -1;
    let refetchRequestedForSlot = -1;

    const tick = () => {
      const syncedNow = Date.now() + serverOffsetMs;
      const mainLeft = Math.max(0, Math.ceil((new Date(activeToken.expires_at).getTime() - syncedNow) / 1000));
      const rotSec = activeToken.rotation_seconds ?? 5;
      const activeSlot = qrSlots.find((s) => syncedNow >= s.validFromMs && syncedNow < s.validUntilMs);

      if (activeSlot) {
        const qrLeft = Math.max(1, Math.ceil((activeSlot.validUntilMs - syncedNow) / 1000));
        setCurrentSlotMeta({ slot: activeSlot.slot, qrSecondsLeft: qrLeft, mainSecondsLeft: mainLeft });

        if (activeSlot.slot !== lastRenderedSlot) {
          lastRenderedSlot = activeSlot.slot;
          const qrUrl = `${window.location.origin}/student/qr-checkin?pg=${encodeURIComponent(activeSlot.token)}`;
          void QRCode.toDataURL(qrUrl, { width: projectorMode ? 360 : 260, margin: 2 }).then(setQrDataUrl);
        }

        const futureRemaining = qrSlots.filter((s) => s.validUntilMs > syncedNow).length;
        if (futureRemaining <= 2 && mainLeft > 0 && refetchRequestedForSlot !== activeSlot.slot) {
          refetchRequestedForSlot = activeSlot.slot;
          void fetchQrBatch(activeToken.id);
        }
      } else {
        setCurrentSlotMeta({ slot: 0, qrSecondsLeft: rotSec, mainSecondsLeft: mainLeft });
        if (mainLeft > 0 && activeToken.is_active && refetchRequestedForSlot === -1) {
          refetchRequestedForSlot = 0;
          void fetchQrBatch(activeToken.id);
        } else if (mainLeft <= 0) {
          setQrDataUrl('');
        }
      }
    };

    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [activeToken, fetchQrBatch, projectorMode, qrSlots, serverOffsetMs]);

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

  const handleStartLiveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacher || !selectedAssignment || !timeSlotId) {
      showToast('Select class/subject and time slot', { variant: 'warning' });
      return;
    }
    setCreating(true);
    const res = await apiRequest<{
      session: QrAttendanceToken;
      serverNowMs: number;
      slots: QrSlotItem[];
    }>('/api/presence/teacher/sessions/start', {
      method: 'POST',
      body: {
        subjectId: selectedAssignment.subject_id,
        divisionId: selectedAssignment.division_id,
        academicYearId: selectedAssignment.academic_year_id,
        semesterId: selectedAssignment.semester_id,
        timeSlotId,
        batchId: batchId || null,
        campusLocationId: campusLocationId || null,
        lectureType,
        sessionDate: getTodayInKolkata(),
        durationMinutes: expiryMinutes,
        teacherNotes: teacherNotes.trim() || null,
      },
    });
    setCreating(false);

    if (!res.ok || !res.data?.session) {
      showToast('Failed to start PresenceGuard session', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setServerOffsetMs(res.data.serverNowMs - Date.now());
    setQrSlots(res.data.slots ?? []);
    setActiveToken(res.data.session);
    showToast('PresenceGuard Live session opened', {
      message: 'Project the 5-second rotating QR code for enrolled students.',
      variant: 'success',
    });
  };

  const handleExtendSession = async (minutes: number) => {
    if (!activeToken) return;
    setExtending(true);
    const res = await apiRequest<{ expiresAt: string; serverNowMs: number }>(
      `/api/presence/teacher/sessions/${activeToken.id}/extend`,
      { method: 'POST', body: { minutes } }
    );
    setExtending(false);
    if (!res.ok || !res.data) {
      showToast('Failed to extend session', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setServerOffsetMs(res.data.serverNowMs - Date.now());
    setActiveToken((t) => (t ? { ...t, expires_at: res.data!.expiresAt, is_active: true } : t));
    void fetchQrBatch(activeToken.id);
    showToast(`Session extended by ${minutes} minute(s)`, { variant: 'success' });
  };

  const handleEndSession = async () => {
    if (!activeToken) return;
    const res = await apiRequest(`/api/presence/teacher/sessions/${activeToken.id}/end`, { method: 'POST', body: {} });
    if (!res.ok) {
      showToast('Unable to end session', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setProjectorMode(false);
    setQrSlots([]);
    setQrDataUrl('');
    setActiveToken((t) => (t ? { ...t, is_active: false } : t));
    showToast('QR scanning paused — review roster & finalize below', { variant: 'info' });
  };

  const handleResolveException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeToken || !resolveTarget) return;
    setResolving(true);
    const res = await apiRequest(`/api/presence/teacher/sessions/${activeToken.id}/resolve-exception`, {
      method: 'POST',
      body: {
        studentId: resolveTarget.studentId,
        decision: resolveDecision,
        reason: resolveReason.trim(),
      },
    });
    setResolving(false);
    if (!res.ok) {
      showToast('Resolution failed', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setResolveTarget(null);
    setResolveReason('');
    showToast('Student check-in status updated & audited', { variant: 'success' });
    void loadLiveRoster(activeToken.id);
  };

  const handleReviewDeviceRequest = async (requestId: string, decision: 'approved' | 'rejected') => {
    const res = await apiRequest('/api/presence/teacher/device-requests/review', {
      method: 'POST',
      body: { requestId, decision, notes: `${decision} during live class` },
    });
    if (!res.ok) {
      showToast('Device request action failed', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    showToast(`Attendance device request ${decision}`, { variant: 'success' });
    if (activeToken) void loadLiveRoster(activeToken.id);
  };

  const handleFinalizeSession = async () => {
    if (!activeToken) return;
    setFinalizing(true);
    const res = await apiRequest<{ presentCount: number; absentCount: number }>(
      `/api/presence/teacher/sessions/${activeToken.id}/finalize`,
      { method: 'POST', body: {} }
    );
    setFinalizing(false);

    if (!res.ok || !res.data) {
      showToast('Finalization failed', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    setProjectorMode(false);
    setActiveToken(null);
    setQrSlots([]);
    showToast('Live attendance finalized atomically', {
      message: `${res.data.presentCount} Present, ${res.data.absentCount} Absent.`,
      variant: 'success',
    });
  };

  if (loading) {
    return <TableSkeleton rows={4} />;
  }

  const verifiedCheckins = checkins.filter(
    (c) => !c.verification_status || c.verification_status === 'verified' || c.verification_status === 'assisted_verified'
  );
  const pendingCheckins = checkins.filter((c) => c.verification_status === 'pending_teacher');
  const rejectedCheckins = checkins.filter((c) => c.verification_status === 'rejected');

  const checkinByStudent = new Map(checkins.map((c) => [c.student_id, c]));
  const queryText = rosterSearch.trim().toLowerCase();
  const filteredRoster = roster.filter((stu) => {
    if (queryText) {
      const hay = `${stu.full_name} ${stu.roll_number} ${stu.prn_number}`.toLowerCase();
      if (!hay.includes(queryText)) return false;
    }
    const ch = checkinByStudent.get(stu.id);
    if (rosterTab === 'verified') return ch && (!ch.verification_status || ch.verification_status === 'verified' || ch.verification_status === 'assisted_verified');
    if (rosterTab === 'pending') return ch?.verification_status === 'pending_teacher';
    if (rosterTab === 'rejected') return ch?.verification_status === 'rejected';
    return true;
  });

  const snapshotInfo = (activeToken?.campus_snapshot ?? {}) as {
    campus_name?: string;
    geofencing_enabled?: boolean;
    radius_meters?: number;
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-[#4F46E5]" />
            QR Lecture Check-In &middot; PresenceGuard Live
          </h1>
          <p className="text-sm text-[#64748B]">
            5-second cryptographic rotating classroom QR, campus geofencing enforcement, approved-device checks, and exception resolution.
          </p>
        </div>
        {activeToken && (
          <button
            type="button"
            onClick={() => setProjectorMode((p) => !p)}
            className="btn-secondary text-xs"
          >
            {projectorMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            {projectorMode ? 'Exit Full-Screen Projector' : 'Full-Screen Projector Mode'}
          </button>
        )}
      </div>

      {!activeToken ? (
        <form onSubmit={handleStartLiveSession} className="card-surface p-6 space-y-4 max-w-2xl">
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
              <label className="block text-xs font-semibold mb-1">Session Duration Window</label>
              <select value={expiryMinutes} onChange={(e) => setExpiryMinutes(Number(e.target.value))} className="input-field">
                <option value={2}>2 Minutes (Default)</option>
                <option value={3}>3 Minutes</option>
                <option value={5}>5 Minutes</option>
                <option value={10}>10 Minutes</option>
                <option value={15}>15 Minutes</option>
              </select>
            </div>
            {campusLocations.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1">Campus Geofence Zone</label>
                <select value={campusLocationId} onChange={(e) => setCampusLocationId(e.target.value)} className="input-field">
                  <option value="">Auto (Department / Campus Default)</option>
                  {campusLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.radius_meters}m){loc.is_default ? ' · Default' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Lecture Topic / Notes (Optional)</label>
            <input
              type="text"
              value={teacherNotes}
              onChange={(e) => setTeacherNotes(e.target.value)}
              placeholder="e.g., Unit 3 Normalisation & Transaction ACID"
              className="input-field"
            />
          </div>

          <button type="submit" disabled={creating} className="btn-primary">
            <QrCode className="w-4 h-4" />
            {creating ? 'Starting Live Session...' : 'Start Live Attendance'}
          </button>
        </form>
      ) : (
        <div className={projectorMode ? 'fixed inset-0 z-50 bg-white dark:bg-[#09090B] p-6 sm:p-10 overflow-y-auto flex flex-col justify-between gap-6' : 'space-y-6'}>
          {projectorMode && (
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] pb-4">
              <div>
                <p className="text-xs uppercase font-bold tracking-wider text-[#4F46E5]">PresenceGuard Classroom Projector</p>
                <h2 className="text-2xl font-bold">
                  {activeToken.subject?.code} — {activeToken.subject?.name} &middot; {activeToken.division?.name}
                </h2>
              </div>
              <button type="button" onClick={() => setProjectorMode(false)} className="btn-secondary text-xs">
                <Minimize2 className="w-4 h-4" /> Exit Projector Mode
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Left: Live Rotating QR + 5s Tick + Main Session Controls */}
            <div className="card-surface p-6 flex flex-col items-center text-center space-y-4">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <StatusBadge status={currentSlotMeta.mainSecondsLeft > 0 && activeToken.is_active ? 'Active' : 'Expired'} />
                {snapshotInfo.geofencing_enabled && (
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-[#4F46E5] dark:text-[#818CF8] text-[11px] font-semibold">
                    Geofence: {snapshotInfo.campus_name || 'Campus'} ({snapshotInfo.radius_meters ?? 100}m)
                  </span>
                )}
              </div>

              <div>
                <h2 className="font-display text-lg font-bold">
                  {activeToken.subject?.code} &middot; {activeToken.division?.name}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {formatDateDisplay(activeToken.session_date)} &middot; {activeToken.time_slot?.label ?? activeToken.lecture_type}
                </p>
              </div>

              {qrDataUrl ? (
                <div className="p-4 bg-white rounded-2xl border-2 border-[#4F46E5]/20 shadow-md">
                  <img
                    src={qrDataUrl}
                    alt="PresenceGuard 5-Second Rotating QR Code"
                    className={projectorMode ? 'w-80 h-80' : 'w-60 h-60'}
                  />
                </div>
              ) : (
                <div className="w-60 h-60 rounded-2xl bg-slate-100 dark:bg-zinc-900 flex flex-col items-center justify-center text-xs text-[#64748B] p-4">
                  <Clock className="w-8 h-8 mb-2 text-[#DC2626]" />
                  QR Window Closed — Extend session or review &amp; finalize attendance.
                </div>
              )}

              {/* Dual Live Countdowns: 5-second QR rotation + Main Session Timer */}
              <div className="grid grid-cols-2 gap-3 w-full max-w-sm tabular-metrics">
                <div className="p-3 rounded-xl elevated-surface">
                  <p className="text-[11px] text-[#64748B] font-semibold uppercase">QR Rotates In</p>
                  <p className="text-2xl font-bold text-[#4F46E5]">{currentSlotMeta.qrSecondsLeft}s</p>
                  <div className="mt-1.5 h-1.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-[#4F46E5] transition-all duration-200"
                      style={{ width: `${(currentSlotMeta.qrSecondsLeft / (activeToken.rotation_seconds ?? 5)) * 100}%` }}
                    />
                  </div>
                </div>
                <div className="p-3 rounded-xl elevated-surface">
                  <p className="text-[11px] text-[#64748B] font-semibold uppercase">Session Remaining</p>
                  <p className={`text-2xl font-bold ${currentSlotMeta.mainSecondsLeft <= 15 ? 'text-[#DC2626]' : 'text-[#059669]'}`}>
                    {Math.floor(currentSlotMeta.mainSecondsLeft / 60)}:{String(currentSlotMeta.mainSecondsLeft % 60).padStart(2, '0')}
                  </p>
                  <p className="text-[10px] text-[#64748B] mt-1">
                    Verified: {verifiedCheckins.length} / {roster.length}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 w-full pt-2">
                <button
                  type="button"
                  disabled={extending}
                  onClick={() => void handleExtendSession(2)}
                  className="btn-secondary text-xs flex-1"
                >
                  <PlusCircle className="w-4 h-4" />
                  Extend +2m
                </button>
                <button type="button" onClick={() => void handleEndSession()} className="btn-secondary text-xs text-[#DC2626] flex-1">
                  <XCircle className="w-4 h-4" />
                  End Session
                </button>
                <button
                  type="button"
                  disabled={finalizing}
                  onClick={() => void handleFinalizeSession()}
                  className="btn-primary text-xs w-full sm:w-auto flex-1"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {finalizing ? 'Finalizing...' : `Finalize (${verifiedCheckins.length} Present)`}
                </button>
              </div>
            </div>

            {/* Right: Real-Time Roster, Pending Exceptions, Rejected Reasons & Device Approvals */}
            <div className="space-y-4">
              <div className="card-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Users className="w-4 h-4 text-[#4F46E5]" />
                    <span>Live Roster &amp; Verification Outcomes</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadLiveRoster(activeToken.id)}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh
                  </button>
                </div>

                {/* Live Completion Progress Bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span className="text-[#64748B]">Live Class Check-In Completion</span>
                    <span className="tabular-metrics text-[#059669]">
                      {verifiedCheckins.length} / {roster.length} ({roster.length > 0 ? Math.round((verifiedCheckins.length / roster.length) * 100) : 0}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-[#059669] transition-all duration-500 rounded-full"
                      style={{
                        width: `${roster.length > 0 ? Math.min(100, Math.round((verifiedCheckins.length / roster.length) * 100)) : 0}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Live Search by Student Name, Roll No, or PRN */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="Search live roster by student name, roll no, or PRN..."
                    className="input-field pl-8 py-1.5 text-xs"
                  />
                </div>

                {/* Live KPI Filter Strip */}
                <div className="grid grid-cols-4 gap-2 text-center text-xs tabular-metrics">
                  {[
                    { key: 'all', label: 'Enrolled', count: roster.length, cls: 'text-[#0F172A] dark:text-[#FAFAFA]' },
                    { key: 'verified', label: 'Verified', count: verifiedCheckins.length, cls: 'text-[#059669]' },
                    { key: 'pending', label: 'Pending', count: pendingCheckins.length, cls: 'text-[#D97706]' },
                    { key: 'rejected', label: 'Rejected', count: rejectedCheckins.length, cls: 'text-[#DC2626]' },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setRosterTab(tab.key as typeof rosterTab)}
                      className={`p-2 rounded-xl border text-left transition ${
                        rosterTab === tab.key
                          ? 'border-[#4F46E5] bg-indigo-50/50 dark:bg-indigo-950/30'
                          : 'border-[#E2E8F0] dark:border-[#3F3F46]'
                      }`}
                    >
                      <p className="text-[10px] text-[#64748B] font-semibold uppercase">{tab.label}</p>
                      <p className={`text-lg font-bold ${tab.cls}`}>{tab.count}</p>
                    </button>
                  ))}
                </div>

                <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] max-h-96 overflow-y-auto text-xs">
                  {filteredRoster.length === 0 ? (
                    <p className="py-6 text-center text-[#64748B]">No students match this filter yet.</p>
                  ) : (
                    filteredRoster.map((stu) => {
                      const ch = checkinByStudent.get(stu.id);
                      const status = ch?.verification_status ?? 'awaiting';
                      return (
                        <div key={stu.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm truncate">{stu.full_name}</p>
                            <p className="text-[11px] text-[#64748B] font-mono">
                              {stu.roll_number}
                              {typeof ch?.distance_meters === 'number' && ` · ${ch.distance_meters}m`}
                              {ch?.verification_method === 'teacher_assisted' && ' · Teacher-Assisted'}
                            </p>
                            {ch?.failure_reason && (
                              <p className="text-[11px] text-[#DC2626] dark:text-red-300 mt-0.5">
                                {ch.failure_reason}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <StatusBadge status={status === 'assisted_verified' ? 'present' : status === 'pending_teacher' ? 'pending' : status} />
                            {status !== 'verified' && status !== 'assisted_verified' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setResolveTarget({ studentId: stu.id, studentName: stu.full_name, rollNumber: stu.roll_number });
                                  setResolveDecision('assisted_verified');
                                  setResolveReason('');
                                }}
                                className="btn-secondary text-[11px] px-2 py-1"
                              >
                                Resolve
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Recent Verification Failure Diagnostics */}
              {attempts.filter((a) => a.verification_outcome === 'rejected').length > 0 && (
                <div className="card-surface p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#DC2626] flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4" /> Recent Verification Rejections
                  </h3>
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] max-h-40 overflow-y-auto text-xs">
                    {attempts
                      .filter((a) => a.verification_outcome === 'rejected')
                      .slice(0, 8)
                      .map((a) => (
                        <div key={a.id} className="py-1.5 flex items-start justify-between gap-2">
                          <div>
                            <span className="font-semibold">{a.student?.full_name}</span>{' '}
                            <span className="font-mono text-[11px] text-[#64748B]">({a.student?.roll_number})</span>
                            <p className="text-[11px] text-[#64748B]">{a.failure_reason || a.failure_code}</p>
                          </div>
                          <span className="font-mono text-[10px] text-[#DC2626] shrink-0">{a.failure_code}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Division Student Attendance Device Replacement Requests */}
              {deviceRequests.length > 0 && (
                <div className="card-surface p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#4F46E5] flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4" /> Pending Student Device Approvals ({deviceRequests.length})
                  </h3>
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-xs">
                    {deviceRequests.map((req) => (
                      <div key={req.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold">{req.student?.full_name} ({req.student?.roll_number})</p>
                          <p className="text-[11px] text-[#64748B]">{req.requested_device_label} · {req.reason}</p>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleReviewDeviceRequest(req.id, 'approved')}
                            className="btn-primary text-[11px] px-2.5 py-1"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReviewDeviceRequest(req.id, 'rejected')}
                            className="btn-secondary text-[11px] px-2.5 py-1 text-[#DC2626]"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <Modal
            isOpen={Boolean(resolveTarget)}
            onClose={() => !resolving && setResolveTarget(null)}
            title={`Resolve Exception — ${resolveTarget?.studentName ?? ''}`}
            subtitle={`Roll: ${resolveTarget?.rollNumber ?? ''} · Recorded permanently with audit trail.`}
            footer={
              <>
                <button type="button" disabled={resolving} onClick={() => setResolveTarget(null)} className="btn-secondary">
                  Cancel
                </button>
                <button
                  type="submit"
                  form="resolve-exception-form"
                  disabled={resolving || resolveReason.trim().length < 5}
                  className="btn-primary"
                >
                  {resolving ? 'Saving...' : 'Confirm Resolution'}
                </button>
              </>
            }
          >
            <form id="resolve-exception-form" onSubmit={handleResolveException} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Verification Decision</label>
                <select
                  value={resolveDecision}
                  onChange={(e) => setResolveDecision(e.target.value as 'assisted_verified' | 'rejected')}
                  className="input-field"
                >
                  <option value="assisted_verified">Approve Present (Teacher-Assisted Verification)</option>
                  <option value="rejected">Keep Rejected / Absent</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Mandatory Verification Reason (min 5 chars)</label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={resolveReason}
                  onChange={(e) => setResolveReason(e.target.value)}
                  placeholder="e.g., Physically verified in front row — campus GPS timed out indoors"
                  className="input-field"
                />
              </div>
            </form>
          </Modal>
        </div>
      )}
    </div>
  );
}
