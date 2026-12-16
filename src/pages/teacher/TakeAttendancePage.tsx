import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, ArrowUpDown, CheckCircle2, ClipboardCheck, Clock, RotateCcw, Save, Search, ShieldCheck, Trash2, Undo2, Users, WifiOff, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { attendifyQueryClient, invalidateAttendanceQueries } from '../../lib/queryClient';
import { useAuth } from '../../contexts/AuthContext';
import { useConnectivity } from '../../contexts/ConnectivityContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatTime12h, getCurrentTimeHHMMInKolkata, getTodayInKolkata } from '../../utils/attendance';
import type {
  AttendanceDraft,
  AttendanceStatus,
  Batch,
  LectureType,
  Student,
  TeacherSubjectAssignment,
  TimeSlot,
} from '../../types/database';

interface PrefillState {
  courseId?: string;
  academicYearId?: string;
  semesterId?: string;
  divisionId?: string;
  batchId?: string;
  subjectId?: string;
  timeSlotId?: string;
  sessionDate?: string;
  lectureType?: LectureType;
}

type FilterMode = 'all' | 'unmarked' | 'present' | 'absent' | 'late';

const StudentMarkRow = memo(function StudentMarkRow({
  student: st,
  rowIdx,
  current,
  isFocused,
  hasApprovedLeave,
  onFocusRow,
  onUpdateMark,
}: {
  student: Student;
  rowIdx: number;
  current: AttendanceStatus | null;
  isFocused: boolean;
  hasApprovedLeave: boolean;
  onFocusRow: (idx: number) => void;
  onUpdateMark: (studentId: string, status: AttendanceStatus) => void;
}) {
  return (
    <div
      onClick={() => onFocusRow(rowIdx)}
      className={`p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
        current === null ? 'bg-indigo-50/20 dark:bg-indigo-950/10' : ''
      } ${isFocused ? 'lg:ring-2 lg:ring-inset lg:ring-[#4F46E5]/40' : ''}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] font-mono font-bold text-xs flex items-center justify-center shrink-0">
          {st.roll_number.slice(-3)}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-semibold text-sm truncate">{st.full_name}</p>
            {hasApprovedLeave && (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#818CF8]">
                Approved Leave
              </span>
            )}
          </div>
          <p className="text-xs text-[#64748B] font-mono">
            Roll: {st.roll_number} &middot; PRN: {st.prn_number}
          </p>
        </div>
      </div>

      {/* >= 44px touch targets */}
      <div className="grid grid-cols-4 gap-2 md:w-[360px]">
        <button
          type="button"
          onClick={() => onUpdateMark(st.id, 'present')}
          className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 border transition-colors ${
            current === 'present'
              ? 'bg-[#059669] text-white border-[#059669]'
              : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Present</span>
        </button>
        <button
          type="button"
          onClick={() => onUpdateMark(st.id, 'absent')}
          className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 border transition-colors ${
            current === 'absent'
              ? 'bg-[#DC2626] text-white border-[#DC2626]'
              : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
          }`}
        >
          <XCircle className="w-4 h-4 shrink-0" />
          <span>Absent</span>
        </button>
        <button
          type="button"
          onClick={() => onUpdateMark(st.id, 'late')}
          className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 border transition-colors ${
            current === 'late'
              ? 'bg-[#D97706] text-white border-[#D97706]'
              : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span>Late</span>
        </button>
        <button
          type="button"
          onClick={() => onUpdateMark(st.id, 'approved_leave')}
          title="Approved Leave"
          className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 border transition-colors ${
            current === 'approved_leave'
              ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
              : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Leave</span>
        </button>
      </div>
    </div>
  );
});

export function TakeAttendancePage() {
  const { teacher } = useAuth();
  const { isOnline } = useConnectivity();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const prefill = (location.state as PrefillState | null) ?? null;

  const cachedTeacherOverview = teacher
    ? (attendifyQueryClient.getQueryData(['dashboard', 'teacher', 'overview', teacher.id]) as
        | { assignments?: TeacherSubjectAssignment[]; drafts?: AttendanceDraft[] }
        | undefined)
    : undefined;

  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>(() => cachedTeacherOverview?.assignments ?? []);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [savedDrafts, setSavedDrafts] = useState<AttendanceDraft[]>(() => cachedTeacherOverview?.drafts ?? []);
  const [loadingInit, setLoadingInit] = useState(() => !(cachedTeacherOverview?.assignments && cachedTeacherOverview.assignments.length > 0));
  const initialSlotPickedRef = useRef(Boolean(prefill?.timeSlotId));

  const [courseId, setCourseId] = useState(prefill?.courseId ?? '');
  const [academicYearId, setAcademicYearId] = useState(prefill?.academicYearId ?? '');
  const [semesterId, setSemesterId] = useState(prefill?.semesterId ?? '');
  const [divisionId, setDivisionId] = useState(prefill?.divisionId ?? '');
  const [batchId, setBatchId] = useState(prefill?.batchId ?? '');
  const [subjectId, setSubjectId] = useState(prefill?.subjectId ?? '');
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [sessionDate, setSessionDate] = useState(prefill?.sessionDate ?? getTodayInKolkata());
  const [timeSlotId, setTimeSlotId] = useState(prefill?.timeSlotId ?? '');
  const [lectureType, setLectureType] = useState<LectureType>(prefill?.lectureType ?? 'Theory');
  const [topicCovered, setTopicCovered] = useState('');

  const [students, setStudents] = useState<Student[]>([]);
  const [approvedLeaveIds, setApprovedLeaveIds] = useState<Set<string>>(new Set());
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus | null>>({});
  const [undoStack, setUndoStack] = useState<Array<Record<string, AttendanceStatus | null>>>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterMode>('all');
  const [sortAsc, setSortAsc] = useState(true);

  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmDiscardDraftOpen, setConfirmDiscardDraftOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const localDraftKey =
    teacher && subjectId && divisionId && timeSlotId && sessionDate
      ? `attendify-draft:${teacher.id}:${subjectId}:${divisionId}:${sessionDate}:${timeSlotId}`
      : null;

  const loadInit = useCallback(async () => {
    if (!teacher) return;
    setLoadingInit(true);
    const [aRes, bRes, tsRes, dRes] = await Promise.all([
      supabase
        .from('teacher_subject_assignments')
        .select(
          '*, subject:subjects(*), academic_year:academic_years(*), semester:semesters(*, course:courses(*)), division:divisions(*)'
        )
        .eq('teacher_id', teacher.id),
      supabase.from('batches').select('*').order('name'),
      supabase.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
      supabase
        .from('attendance_drafts')
        .select('*, subject:subjects(code, name), division:divisions(name), time_slot:time_slots(label)')
        .eq('teacher_id', teacher.id)
        .order('updated_at', { ascending: false }),
    ]);

    if (aRes.data) setAssignments(aRes.data as TeacherSubjectAssignment[]);
    if (bRes.data) setBatches(bRes.data as Batch[]);
    if (tsRes.data) {
      const slots = tsRes.data as TimeSlot[];
      setTimeSlots(slots);
      if (!initialSlotPickedRef.current && slots.length > 0) {
        initialSlotPickedRef.current = true;
        const nowHHMM = getCurrentTimeHHMMInKolkata();
        const activeNow = slots.find(
          (ts) => ts.start_time.slice(0, 5) <= nowHHMM && ts.end_time.slice(0, 5) >= nowHHMM
        );
        setTimeSlotId((activeNow ?? slots[0]).id);
      }
    }
    if (dRes.data) setSavedDrafts(dRes.data as AttendanceDraft[]);
    setLoadingInit(false);
  }, [teacher]);

  useEffect(() => {
    void loadInit();
  }, [loadInit]);

  // Warn before closing tab with unmarked/unsaved session changes
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  // Direct lookup for selected class/subject from teacher's assignments
  const selectedAssignment = useMemo(
    () => assignments.find((a) => a.division_id === divisionId && a.subject_id === subjectId) ?? null,
    [assignments, divisionId, subjectId]
  );

  // Auto-resolve missing parent dropdowns when prefilled from draft/timetable
  useEffect(() => {
    if (assignments.length > 0 && divisionId && subjectId && (!courseId || !academicYearId || !semesterId)) {
      const match = assignments.find((a) => a.division_id === divisionId && a.subject_id === subjectId);
      if (match) {
        setCourseId(match.semester?.course_id ?? '');
        setAcademicYearId(match.academic_year_id);
        setSemesterId(match.semester_id);
      }
    }
  }, [assignments, divisionId, subjectId, courseId, academicYearId, semesterId]);

  const selectedSlot = timeSlots.find((ts) => ts.id === timeSlotId);
  const selectedSubject = selectedAssignment?.subject ?? null;
  const selectedDivision = selectedAssignment?.division ?? null;
  const batchOptions = useMemo(() => batches.filter((b) => b.division_id === divisionId), [batches, divisionId]);

  const activeDraft = savedDrafts.find(
    (d) =>
      d.subject_id === subjectId &&
      d.division_id === divisionId &&
      d.session_date === sessionDate &&
      d.time_slot_id === timeSlotId
  );

  const handleLoadStudents = async (overrideDiv = divisionId, overrideSub = subjectId, overrideBatch = batchId) => {
    if (!overrideDiv || !overrideSub) {
      showToast('Select class and subject first', { variant: 'warning' });
      return;
    }

    setLoadingStudents(true);
    const { data: enrolledData } = await supabase
      .from('student_enrollments')
      .select('student:students(*)')
      .eq('division_id', overrideDiv)
      .eq('subject_id', overrideSub)
      .eq('status', 'active');

    let list: Student[] = [];
    if (enrolledData && enrolledData.length > 0) {
      list = enrolledData
        .map((row) => (row as unknown as { student: Student | null }).student)
        .filter((s): s is Student => Boolean(s && s.is_active));
    } else {
      const { data: divStudents } = await supabase
        .from('students')
        .select('*')
        .eq('division_id', overrideDiv)
        .eq('is_active', true);
      list = (divStudents as Student[] | null) ?? [];
    }

    if (overrideBatch) {
      list = list.filter((s) => s.batch_id === overrideBatch);
    }

    list.sort((a, b) => a.roll_number.localeCompare(b.roll_number, undefined, { numeric: true }));
    setStudents(list);
    setFocusedIdx(0);

    // Query approved leaves covering sessionDate for loaded students
    let approvedSet = new Set<string>();
    if (list.length > 0 && sessionDate) {
      const { data: leavesData } = await supabase
        .from('leave_applications')
        .select('student_id')
        .in(
          'student_id',
          list.map((s) => s.id)
        )
        .eq('status', 'approved')
        .lte('start_date', sessionDate)
        .gte('end_date', sessionDate);
      approvedSet = new Set(((leavesData as Array<{ student_id: string }> | null) ?? []).map((l) => l.student_id));
    }
    setApprovedLeaveIds(approvedSet);

    // Recover from DB draft or localStorage draft if available, while pre-marking approved leaves
    const initialMarks: Record<string, AttendanceStatus | null> = {};
    list.forEach((st) => {
      initialMarks[st.id] = approvedSet.has(st.id) ? 'approved_leave' : null;
    });

    const draftSource = activeDraft?.draft_records;
    const localRaw = localDraftKey ? localStorage.getItem(localDraftKey) : null;
    let recovered: Record<string, AttendanceStatus | null> | null = null;
    if (draftSource && Object.keys(draftSource).length > 0) {
      recovered = draftSource;
      if (activeDraft?.topic_covered) setTopicCovered(activeDraft.topic_covered);
      showToast('Recovered saved server draft', { variant: 'info' });
    } else if (localRaw) {
      try {
        recovered = JSON.parse(localRaw) as Record<string, AttendanceStatus | null>;
        showToast('Recovered unfinished local draft', { variant: 'info' });
      } catch {
        recovered = null;
      }
    }

    if (recovered) {
      list.forEach((st) => {
        if (approvedSet.has(st.id)) {
          initialMarks[st.id] = 'approved_leave';
        } else if (recovered && st.id in recovered) {
          initialMarks[st.id] = recovered[st.id];
        }
      });
    }

    setMarks(initialMarks);
    setUndoStack([]);
    setHasUnsavedChanges(Boolean(recovered));
    setLoadingStudents(false);
  };

  // Re-sync approved leave indicators whenever sessionDate changes on an already-loaded roster
  useEffect(() => {
    if (students.length === 0 || !sessionDate) return;
    let cancelled = false;
    supabase
      .from('leave_applications')
      .select('student_id')
      .in(
        'student_id',
        students.map((s) => s.id)
      )
      .eq('status', 'approved')
      .lte('start_date', sessionDate)
      .gte('end_date', sessionDate)
      .then(({ data }) => {
        if (cancelled) return;
        const nextSet = new Set(((data as Array<{ student_id: string }> | null) ?? []).map((l) => l.student_id));
        setApprovedLeaveIds(nextSet);
        if (nextSet.size > 0) {
          setMarks((prev) => {
            const copy = { ...prev };
            nextSet.forEach((sid) => {
              copy[sid] = 'approved_leave';
            });
            return copy;
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionDate, students]);

  useEffect(() => {
    if (prefill?.divisionId && prefill?.subjectId && assignments.length > 0 && students.length === 0) {
      void handleLoadStudents(prefill.divisionId, prefill.subjectId);
    } else if (assignments.length === 1 && !divisionId && !subjectId) {
      const only = assignments[0];
      setCourseId(only.semester?.course_id ?? '');
      setAcademicYearId(only.academic_year_id);
      setSemesterId(only.semester_id);
      setDivisionId(only.division_id);
      setSubjectId(only.subject_id);
      if (only.subject?.lecture_type) setLectureType(only.subject.lecture_type);
      void handleLoadStudents(only.division_id, only.subject_id, '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignments]);

  // Persist local draft automatically as teacher marks
  useEffect(() => {
    if (localDraftKey && students.length > 0 && hasUnsavedChanges) {
      localStorage.setItem(localDraftKey, JSON.stringify(marks));
    }
  }, [localDraftKey, marks, students.length, hasUnsavedChanges]);

  const updateMark = useCallback((studentId: string, status: AttendanceStatus) => {
    setMarks((prev) => {
      setUndoStack((stack) => [...stack.slice(-19), prev]);
      return { ...prev, [studentId]: status };
    });
    setHasUnsavedChanges(true);
  }, []);

  const markAll = (status: AttendanceStatus | null) => {
    setUndoStack((prev) => [...prev.slice(-19), marks]);
    const next: Record<string, AttendanceStatus | null> = {};
    students.forEach((s) => {
      next[s.id] = status !== null && approvedLeaveIds.has(s.id) ? 'approved_leave' : status;
    });
    setMarks(next);
    setHasUnsavedChanges(status !== null);
    if (status === null && localDraftKey) {
      localStorage.removeItem(localDraftKey);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setMarks(prev);
  };

  const handleSaveDraft = async () => {
    if (!teacher || !courseId || !academicYearId || !semesterId || !divisionId || !subjectId || !timeSlotId) {
      showToast('Select class, subject, date, and time slot to save draft', { variant: 'warning' });
      return;
    }
    setSavingDraft(true);
    const cleaned: Record<string, AttendanceStatus> = {};
    Object.entries(marks).forEach(([k, v]) => {
      if (v) cleaned[k] = v;
    });

    const { error } = await supabase.from('attendance_drafts').upsert(
      {
        teacher_id: teacher.id,
        subject_id: subjectId,
        division_id: divisionId,
        batch_id: batchId || null,
        academic_year_id: academicYearId,
        semester_id: semesterId,
        session_date: sessionDate,
        time_slot_id: timeSlotId,
        lecture_type: lectureType,
        topic_covered: topicCovered.trim() || null,
        draft_records: cleaned,
      },
      { onConflict: 'teacher_id,subject_id,division_id,session_date,time_slot_id' }
    );
    setSavingDraft(false);
    if (error) {
      showToast('Failed to save draft', { message: error.message, variant: 'error' });
      return;
    }
    setHasUnsavedChanges(false);
    showToast('Draft saved safely (does not affect student attendance)', { variant: 'success' });
    void loadInit();
  };

  const handleDiscardDraft = async () => {
    if (localDraftKey) localStorage.removeItem(localDraftKey);
    if (activeDraft) {
      await supabase.from('attendance_drafts').delete().eq('id', activeDraft.id);
      void loadInit();
    }
    markAll(null);
    setConfirmDiscardDraftOpen(false);
    showToast('Draft discarded', { variant: 'info' });
  };

  const counts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;
    let unmarked = 0;
    students.forEach((st) => {
      const m = marks[st.id];
      if (m === 'present') present += 1;
      else if (m === 'absent') absent += 1;
      else if (m === 'late') late += 1;
      else if (m === 'approved_leave') leave += 1;
      else unmarked += 1;
    });
    return { total: students.length, present, absent, late, leave, unmarked };
  }, [students, marks]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const displayedStudents = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const filtered = students.filter((s) => {
      const matchesQ =
        !q ||
        s.full_name.toLowerCase().includes(q) ||
        s.roll_number.toLowerCase().includes(q) ||
        s.prn_number.toLowerCase().includes(q);
      if (!matchesQ) return false;
      const m = marks[s.id];
      if (statusFilter === 'unmarked') return m === null;
      if (statusFilter === 'present') return m === 'present';
      if (statusFilter === 'absent') return m === 'absent';
      if (statusFilter === 'late') return m === 'late';
      return true;
    });
    return [...filtered].sort((a, b) => {
      const cmp = a.roll_number.localeCompare(b.roll_number, undefined, { numeric: true });
      return sortAsc ? cmp : -cmp;
    });
  }, [students, deferredSearchQuery, statusFilter, marks, sortAsc]);

  // Desktop keyboard shortcuts: P/A/L/E to mark focused student & advance, Up/Down to navigate
  useEffect(() => {
    if (displayedStudents.length === 0 || confirmOpen || confirmResetOpen || confirmDiscardDraftOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const idx = Math.min(Math.max(0, focusedIdx), displayedStudents.length - 1);
      const targetStudent = displayedStudents[idx];
      if (!targetStudent) return;

      const k = e.key.toLowerCase();
      if (k === 'arrowdown' || k === 'j') {
        e.preventDefault();
        setFocusedIdx(Math.min(displayedStudents.length - 1, idx + 1));
      } else if (k === 'arrowup' || k === 'k') {
        e.preventDefault();
        setFocusedIdx(Math.max(0, idx - 1));
      } else if (k === 'p' || k === 'a' || k === 'l' || k === 'e') {
        e.preventDefault();
        const status: AttendanceStatus =
          k === 'p' ? 'present' : k === 'a' ? 'absent' : k === 'l' ? 'late' : 'approved_leave';
        updateMark(targetStudent.id, status);
        if (idx < displayedStudents.length - 1) setFocusedIdx(idx + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayedStudents, focusedIdx, confirmOpen, confirmResetOpen, confirmDiscardDraftOpen, marks]);

  const handleOpenConfirm = () => {
    if (!isOnline) {
      showToast('Offline', { message: 'Verified internet connection is required to submit attendance.', variant: 'error' });
      return;
    }
    if (!courseId || !academicYearId || !semesterId || !divisionId || !subjectId || !timeSlotId || !sessionDate) {
      showToast('Incomplete lecture details', { message: 'Select class, subject, date, and time slot.', variant: 'warning' });
      return;
    }
    if (students.length === 0) {
      showToast('No students loaded', { variant: 'warning' });
      return;
    }
    if (counts.unmarked > 0) {
      setStatusFilter('unmarked');
      showToast('Unmarked students remaining', {
        message: `${counts.unmarked} student(s) must be marked before submission. Filtered to Unmarked.`,
        variant: 'warning',
      });
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (submitting) return;
    if (!isOnline) {
      showToast('Offline', {
        message: 'Verified internet connection is required to submit attendance.',
        variant: 'error',
      });
      return;
    }
    setSubmitting(true);

    const recordsPayload = students.map((st) => ({
      student_id: st.id,
      status: marks[st.id],
    }));

    const { error } = await supabase.rpc('submit_attendance_atomic', {
      p_subject_id: subjectId,
      p_division_id: divisionId,
      p_academic_year_id: academicYearId,
      p_semester_id: semesterId,
      p_session_date: sessionDate,
      p_time_slot_id: timeSlotId,
      p_lecture_type: lectureType,
      p_topic_covered: topicCovered,
      p_records: recordsPayload,
      p_batch_id: batchId || null,
    });

    setSubmitting(false);

    if (error) {
      const isDuplicate = error.message.toLowerCase().includes('unique') || error.code === '23505';
      showToast(isDuplicate ? 'Duplicate Session Blocked' : 'Submission Failed', {
        message: isDuplicate
          ? 'Attendance for this subject, division, date, and time slot has already been submitted.'
          : error.message,
        variant: 'error',
      });
      return;
    }

    if (localDraftKey) localStorage.removeItem(localDraftKey);
    setHasUnsavedChanges(false);
    setConfirmOpen(false);
    invalidateAttendanceQueries();
    showToast('Attendance submitted permanently', {
      message: `${counts.present} Present, ${counts.late} Late, ${counts.absent} Absent.`,
      variant: 'success',
    });
    navigate('/teacher/history');
  };

  if (loadingInit) {
    return <div className="p-8 text-sm text-[#64748B]">Loading assigned classes and drafts...</div>;
  }

  if (assignments.length === 0) {
    return (
      <EmptyState
        title="No Subject Allocations Found"
        description="Add or claim your subject in My Subjects, or ask your institution administrator to assign classes to your profile."
        action={
          <button type="button" onClick={() => navigate('/teacher/subjects')} className="btn-primary">
            Add / Claim Subject
          </button>
        }
      />
    );
  }

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Take Attendance</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Select lecture details, mark every student, save drafts, or submit atomically.
          </p>
        </div>
        {!isOnline && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-red-50 text-[#DC2626] text-xs font-semibold">
            <WifiOff className="w-4 h-4" />
            Offline — Connection required to submit
          </div>
        )}
      </div>

      {/* Saved Drafts Quick Selector */}
      {savedDrafts.length > 0 && students.length === 0 && (
        <div className="card-surface p-4 space-y-2">
          <p className="text-xs font-semibold uppercase text-[#D97706]">Resume Unfinished Draft</p>
          <div className="flex flex-wrap gap-2">
            {savedDrafts.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setCourseId(assignments.find((a) => a.division_id === d.division_id)?.semester?.course_id ?? '');
                  setAcademicYearId(d.academic_year_id);
                  setSemesterId(d.semester_id);
                  setDivisionId(d.division_id);
                  setSubjectId(d.subject_id);
                  setSessionDate(d.session_date);
                  setTimeSlotId(d.time_slot_id);
                  setLectureType(d.lecture_type);
                  void handleLoadStudents(d.division_id, d.subject_id);
                }}
                className="btn-secondary text-xs px-3 py-2 min-h-[38px]"
              >
                {d.subject?.code} &middot; {d.division?.name} &middot; {d.session_date}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Step 1: Quick Subject & Class Picker */}
      <div className="card-surface p-5 sm:p-6 space-y-4">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              1. Pick Subject &amp; Class
            </label>
            <button
              type="button"
              onClick={() => navigate('/teacher/subjects')}
              className="text-xs font-semibold text-[#4F46E5] hover:underline"
            >
              + Manage / Add Subjects
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {assignments.map((a) => {
              const isSelected = a.division_id === divisionId && a.subject_id === subjectId;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    setCourseId(a.semester?.course_id ?? '');
                    setAcademicYearId(a.academic_year_id);
                    setSemesterId(a.semester_id);
                    setDivisionId(a.division_id);
                    setBatchId('');
                    setSubjectId(a.subject_id);
                    if (a.subject?.lecture_type) setLectureType(a.subject.lecture_type);
                    void handleLoadStudents(a.division_id, a.subject_id, '');
                  }}
                  className={`text-left p-3.5 rounded-xl border transition-all flex items-start justify-between gap-2 min-h-[64px] ${
                    isSelected
                      ? 'border-[#4F46E5] bg-indigo-50/70 dark:bg-indigo-950/40 ring-2 ring-[#4F46E5]/20'
                      : 'border-[#E2E8F0] dark:border-[#3F3F46] hover:border-[#818CF8]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">
                        {a.subject?.code}
                      </span>
                      <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded elevated-surface">
                        {a.division?.name}
                      </span>
                    </div>
                    <p className="text-sm font-semibold truncate mt-0.5">{a.subject?.name}</p>
                    <p className="text-[11px] text-[#64748B] truncate">
                      {a.semester?.course?.code} &middot; {a.semester?.name}
                    </p>
                  </div>
                  <BookOpen className={`w-4 h-4 shrink-0 mt-0.5 ${isSelected ? 'text-[#4F46E5]' : 'text-[#64748B]'}`} />
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Compact Lecture Date & Time Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
          <div>
            <label className="block text-xs font-semibold mb-1">Date (Asia/Kolkata)</label>
            <input type="date" value={sessionDate} onChange={(e) => setSessionDate(e.target.value)} className="input-field" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Time Slot</label>
            <select value={timeSlotId} onChange={(e) => setTimeSlotId(e.target.value)} className="input-field">
              <option value="">Select Time Slot</option>
              {timeSlots.map((ts) => <option key={ts.id} value={ts.id}>{ts.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Lecture Type</label>
            <select value={lectureType} onChange={(e) => setLectureType(e.target.value as LectureType)} className="input-field">
              <option value="Theory">Theory</option>
              <option value="Practical">Practical</option>
              <option value="Tutorial">Tutorial</option>
            </select>
          </div>
          {batchOptions.length > 0 ? (
            <div>
              <label className="block text-xs font-semibold mb-1">Practical Batch (Optional)</label>
              <select
                value={batchId}
                onChange={(e) => {
                  setBatchId(e.target.value);
                  if (divisionId && subjectId) void handleLoadStudents(divisionId, subjectId, e.target.value);
                }}
                className="input-field"
              >
                <option value="">Entire Division</option>
                {batchOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold mb-1">Topic Covered (Optional)</label>
              <input
                type="text"
                value={topicCovered}
                onChange={(e) => setTopicCovered(e.target.value)}
                placeholder="e.g., Unit 3 Intro"
                className="input-field"
              />
            </div>
          )}
        </div>

        {batchOptions.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-semibold mb-1">Topic Covered (Optional)</label>
              <input
                type="text"
                value={topicCovered}
                onChange={(e) => setTopicCovered(e.target.value)}
                placeholder="e.g., Lab Experiment 4"
                className="input-field"
              />
            </div>
          </div>
        )}

        {loadingStudents && (
          <div className="text-xs font-medium text-[#4F46E5] flex items-center gap-2">
            <Users className="w-4 h-4 animate-pulse" /> Loading enrolled students for selected class...
          </div>
        )}
      </div>

      {/* Step 4 Marking Sheet */}
      {students.length > 0 && (
        <div className="space-y-4">
          {/* Sticky Summary Bar */}
          <div className="sticky top-16 z-10 card-surface p-3 sm:p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tabular-metrics">
                <span className="px-2.5 py-1 rounded-md elevated-surface">Total: {counts.total}</span>
                <span className="px-2.5 py-1 rounded-md bg-emerald-50 text-[#059669] dark:bg-emerald-950/60">P: {counts.present}</span>
                <span className="px-2.5 py-1 rounded-md bg-red-50 text-[#DC2626] dark:bg-red-950/60">A: {counts.absent}</span>
                <span className="px-2.5 py-1 rounded-md bg-amber-50 text-[#D97706] dark:bg-amber-950/60">L: {counts.late}</span>
                <span className={`px-2.5 py-1 rounded-md ${counts.unmarked > 0 ? 'bg-indigo-50 text-[#4F46E5]' : 'elevated-surface'}`}>
                  Unmarked: {counts.unmarked}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={handleUndo} disabled={undoStack.length === 0} className="btn-secondary px-3 py-1.5 min-h-[36px] text-xs">
                  <Undo2 className="w-3.5 h-3.5" /> Undo
                </button>
                <button type="button" onClick={() => void handleSaveDraft()} disabled={savingDraft} className="btn-secondary px-3 py-1.5 min-h-[36px] text-xs">
                  <Save className="w-3.5 h-3.5" /> {savingDraft ? 'Saving...' : 'Save Draft'}
                </button>
                {activeDraft && (
                  <button type="button" onClick={() => setConfirmDiscardDraftOpen(true)} className="btn-secondary px-3 py-1.5 min-h-[36px] text-xs text-[#DC2626]">
                    <Trash2 className="w-3.5 h-3.5" /> Discard Draft
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Bulk Controls & Filter Bar */}
          <div className="card-surface p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => markAll('present')} className="px-3 py-2 min-h-[40px] rounded-lg text-xs font-semibold bg-emerald-50 text-[#059669] border border-emerald-200 hover:bg-emerald-100">
                Mark All Present
              </button>
              <button type="button" onClick={() => markAll('absent')} className="px-3 py-2 min-h-[40px] rounded-lg text-xs font-semibold bg-red-50 text-[#DC2626] border border-red-200 hover:bg-red-100">
                Mark All Absent
              </button>
              <button type="button" onClick={() => setConfirmResetOpen(true)} className="btn-secondary px-3 py-2 min-h-[40px] text-xs">
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'unmarked', 'present', 'absent', 'late'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold capitalize border ${
                    statusFilter === f
                      ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                      : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
                  }`}
                >
                  {f}
                </button>
              ))}
              <div className="relative flex-1 sm:w-44">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-3" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search..."
                  className="input-field pl-9 py-2"
                />
              </div>
              <button type="button" onClick={() => setSortAsc((s) => !s)} className="btn-secondary px-3 py-2 text-xs">
                <ArrowUpDown className="w-3.5 h-3.5" /> {sortAsc ? '↑' : '↓'}
              </button>
            </div>
          </div>

          {/* Student List (Desktop table & Mobile compact cards) */}
          <div className="hidden lg:flex items-center justify-between text-[11px] text-[#64748B] px-1">
            <span>
              Desktop keyboard shortcuts: press <kbd className="px-1.5 py-0.5 rounded border border-[#E2E8F0] dark:border-[#3F3F46] font-mono">P</kbd> Present,{' '}
              <kbd className="px-1.5 py-0.5 rounded border border-[#E2E8F0] dark:border-[#3F3F46] font-mono">A</kbd> Absent,{' '}
              <kbd className="px-1.5 py-0.5 rounded border border-[#E2E8F0] dark:border-[#3F3F46] font-mono">L</kbd> Late,{' '}
              <kbd className="px-1.5 py-0.5 rounded border border-[#E2E8F0] dark:border-[#3F3F46] font-mono">E</kbd> Leave, or{' '}
              <kbd className="px-1.5 py-0.5 rounded border border-[#E2E8F0] dark:border-[#3F3F46] font-mono">↑/↓</kbd> to navigate.
            </span>
          </div>
          <div className="card-surface divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {displayedStudents.map((st, rowIdx) => (
              <StudentMarkRow
                key={st.id}
                student={st}
                rowIdx={rowIdx}
                current={marks[st.id] ?? null}
                isFocused={rowIdx === focusedIdx}
                hasApprovedLeave={approvedLeaveIds.has(st.id)}
                onFocusRow={setFocusedIdx}
                onUpdateMark={updateMark}
              />
            ))}
          </div>

          {/* Sticky Submit Bar */}
          <div className="sticky bottom-16 lg:bottom-4 z-10 flex justify-end">
            <button
              type="button"
              onClick={handleOpenConfirm}
              disabled={submitting || !isOnline}
              className="btn-primary w-full sm:w-auto px-6 py-3 text-base shadow-card"
            >
              <ClipboardCheck className="w-5 h-5" />
              Submit Attendance ({counts.total - counts.unmarked}/{counts.total})
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Modals */}
      <Modal
        isOpen={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="Reset Attendance Marks?"
        footer={
          <>
            <button type="button" onClick={() => setConfirmResetOpen(false)} className="btn-secondary">Cancel</button>
            <button
              type="button"
              onClick={() => {
                markAll(null);
                setConfirmResetOpen(false);
              }}
              className="btn-primary bg-[#DC2626] hover:bg-red-700"
            >
              Reset All
            </button>
          </>
        }
      >
        <p className="text-sm text-[#64748B]">This will clear all marked statuses in this session sheet.</p>
      </Modal>

      <Modal
        isOpen={confirmDiscardDraftOpen}
        onClose={() => setConfirmDiscardDraftOpen(false)}
        title="Discard Saved Draft?"
        footer={
          <>
            <button type="button" onClick={() => setConfirmDiscardDraftOpen(false)} className="btn-secondary">Cancel</button>
            <button type="button" onClick={() => void handleDiscardDraft()} className="btn-primary bg-[#DC2626] hover:bg-red-700">
              Discard Draft
            </button>
          </>
        }
      >
        <p className="text-sm text-[#64748B]">Permanently delete the saved draft for this lecture slot?</p>
      </Modal>

      <Modal
        isOpen={confirmOpen}
        onClose={() => !submitting && setConfirmOpen(false)}
        title="Confirm Attendance Submission"
        subtitle="Verify lecture metadata and counts before committing to the database."
        footer={
          <>
            <button type="button" disabled={submitting} onClick={() => setConfirmOpen(false)} className="btn-secondary">
              Back to Edit
            </button>
            <button type="button" disabled={submitting} onClick={() => void handleConfirmSubmit()} className="btn-primary">
              {submitting ? 'Submitting...' : 'Confirm & Submit'}
            </button>
          </>
        }
      >
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3 p-4 rounded-xl elevated-surface">
            <div><p className="text-xs text-[#64748B]">Subject</p><p className="font-semibold">{selectedSubject?.code} — {selectedSubject?.name}</p></div>
            <div><p className="text-xs text-[#64748B]">Division</p><p className="font-semibold">{selectedDivision?.name}</p></div>
            <div><p className="text-xs text-[#64748B]">Date</p><p className="font-semibold">{sessionDate}</p></div>
            <div><p className="text-xs text-[#64748B]">Time Slot</p><p className="font-semibold">{selectedSlot ? formatTime12h(selectedSlot.start_time) : '--'}</p></div>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center tabular-metrics">
            <div className="p-2.5 rounded-lg elevated-surface"><p className="text-xs text-[#64748B]">Present</p><p className="font-bold text-[#059669]">{counts.present}</p></div>
            <div className="p-2.5 rounded-lg elevated-surface"><p className="text-xs text-[#64748B]">Absent</p><p className="font-bold text-[#DC2626]">{counts.absent}</p></div>
            <div className="p-2.5 rounded-lg elevated-surface"><p className="text-xs text-[#64748B]">Late</p><p className="font-bold text-[#D97706]">{counts.late}</p></div>
            <div className="p-2.5 rounded-lg elevated-surface"><p className="text-xs text-[#64748B]">Leave</p><p className="font-bold text-[#4F46E5]">{counts.leave}</p></div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
