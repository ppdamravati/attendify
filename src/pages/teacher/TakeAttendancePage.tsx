import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpDown,
  CheckCircle2,
  ClipboardCheck,
  RotateCcw,
  Search,
  Users,
  WifiOff,
  XCircle,
  Clock,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useConnectivity } from '../../contexts/ConnectivityContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatTime12h, getTodayInKolkata } from '../../utils/attendance';
import type {
  AttendanceStatus,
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
  subjectId?: string;
  timeSlotId?: string;
  lectureType?: LectureType;
}

export function TakeAttendancePage() {
  const { teacher } = useAuth();
  const { isOnline, verifyConnection } = useConnectivity();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const prefill = (location.state as PrefillState | null) ?? null;

  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);

  // Step 1-3 selectors
  const [courseId, setCourseId] = useState(prefill?.courseId ?? '');
  const [academicYearId, setAcademicYearId] = useState(prefill?.academicYearId ?? '');
  const [semesterId, setSemesterId] = useState(prefill?.semesterId ?? '');
  const [divisionId, setDivisionId] = useState(prefill?.divisionId ?? '');
  const [subjectId, setSubjectId] = useState(prefill?.subjectId ?? '');
  const [sessionDate, setSessionDate] = useState(getTodayInKolkata());
  const [timeSlotId, setTimeSlotId] = useState(prefill?.timeSlotId ?? '');
  const [lectureType, setLectureType] = useState<LectureType>(prefill?.lectureType ?? 'Theory');
  const [topicCovered, setTopicCovered] = useState('');

  // Step 4 student roster
  const [students, setStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus | null>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [sortAsc, setSortAsc] = useState(true);

  // Step 5 confirmation & submission
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!teacher) return;
    const loadInit = async () => {
      setLoadingInit(true);
      const [aRes, tsRes] = await Promise.all([
        supabase
          .from('teacher_subject_assignments')
          .select(
            '*, subject:subjects(*), academic_year:academic_years(*), semester:semesters(*, course:courses(*)), division:divisions(*)'
          )
          .eq('teacher_id', teacher.id),
        supabase.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
      ]);

      if (aRes.data) setAssignments(aRes.data as TeacherSubjectAssignment[]);
      if (tsRes.data) setTimeSlots(tsRes.data as TimeSlot[]);
      setLoadingInit(false);
    };
    void loadInit();
  }, [teacher]);

  // Dependent options derived exclusively from teacher's assignments
  const courseOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; code: string }>();
    assignments.forEach((a) => {
      const c = a.semester?.course;
      if (c) map.set(c.id, { id: c.id, name: c.name, code: c.code });
    });
    return [...map.values()];
  }, [assignments]);

  const yearOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    assignments
      .filter((a) => !courseId || a.semester?.course_id === courseId)
      .forEach((a) => {
        if (a.academic_year) map.set(a.academic_year.id, { id: a.academic_year.id, label: a.academic_year.label });
      });
    return [...map.values()];
  }, [assignments, courseId]);

  const semesterOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    assignments
      .filter(
        (a) =>
          (!courseId || a.semester?.course_id === courseId) &&
          (!academicYearId || a.academic_year_id === academicYearId)
      )
      .forEach((a) => {
        if (a.semester) map.set(a.semester.id, { id: a.semester.id, name: a.semester.name });
      });
    return [...map.values()];
  }, [assignments, courseId, academicYearId]);

  const divisionOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    assignments
      .filter(
        (a) =>
          (!courseId || a.semester?.course_id === courseId) &&
          (!academicYearId || a.academic_year_id === academicYearId) &&
          (!semesterId || a.semester_id === semesterId)
      )
      .forEach((a) => {
        if (a.division) map.set(a.division.id, { id: a.division.id, name: a.division.name });
      });
    return [...map.values()];
  }, [assignments, courseId, academicYearId, semesterId]);

  const subjectOptions = useMemo(() => {
    const map = new Map<string, { id: string; code: string; name: string; lecture_type: LectureType }>();
    assignments
      .filter(
        (a) =>
          (!academicYearId || a.academic_year_id === academicYearId) &&
          (!semesterId || a.semester_id === semesterId) &&
          (!divisionId || a.division_id === divisionId)
      )
      .forEach((a) => {
        if (a.subject) {
          map.set(a.subject.id, {
            id: a.subject.id,
            code: a.subject.code,
            name: a.subject.name,
            lecture_type: a.subject.lecture_type,
          });
        }
      });
    return [...map.values()];
  }, [assignments, academicYearId, semesterId, divisionId]);

  const selectedSlot = timeSlots.find((ts) => ts.id === timeSlotId);
  const selectedSubject = subjectOptions.find((s) => s.id === subjectId);
  const selectedDivision = divisionOptions.find((d) => d.id === divisionId);

  // Load enrolled students whenever division + subject are selected
  const handleLoadStudents = async () => {
    if (!divisionId || !subjectId) {
      showToast('Select class and subject first', { variant: 'warning' });
      return;
    }

    setLoadingStudents(true);
    // Prefer subject enrollments; fall back to verified active division students if no subject-level enrollment filter exists
    const { data: enrolledData } = await supabase
      .from('student_enrollments')
      .select('student:students(*)')
      .eq('division_id', divisionId)
      .eq('subject_id', subjectId)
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
        .eq('division_id', divisionId)
        .eq('is_active', true);
      list = (divStudents as Student[] | null) ?? [];
    }

    list.sort((a, b) => a.roll_number.localeCompare(b.roll_number, undefined, { numeric: true }));
    setStudents(list);

    // Initialize every student with unmarked status (null)
    const initialMarks: Record<string, AttendanceStatus | null> = {};
    list.forEach((st) => {
      initialMarks[st.id] = null;
    });
    setMarks(initialMarks);
    setLoadingStudents(false);
  };

  useEffect(() => {
    if (prefill?.divisionId && prefill?.subjectId && assignments.length > 0 && students.length === 0) {
      void handleLoadStudents();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignments]);

  const counts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let unmarked = 0;
    students.forEach((st) => {
      const m = marks[st.id];
      if (m === 'present') present += 1;
      else if (m === 'absent') absent += 1;
      else if (m === 'late') late += 1;
      else unmarked += 1;
    });
    return { total: students.length, present, absent, late, unmarked };
  }, [students, marks]);

  const displayedStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = students.filter(
      (s) =>
        !q ||
        s.full_name.toLowerCase().includes(q) ||
        s.roll_number.toLowerCase().includes(q) ||
        s.prn_number.toLowerCase().includes(q)
    );
    return [...filtered].sort((a, b) => {
      const cmp = a.roll_number.localeCompare(b.roll_number, undefined, { numeric: true });
      return sortAsc ? cmp : -cmp;
    });
  }, [students, searchQuery, sortAsc]);

  const markAll = (status: AttendanceStatus | null) => {
    const next: Record<string, AttendanceStatus | null> = {};
    students.forEach((s) => {
      next[s.id] = status;
    });
    setMarks(next);
  };

  const handleOpenConfirm = async () => {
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
      showToast('Unmarked students remaining', {
        message: `${counts.unmarked} student(s) still have unmarked status. Mark every student before submitting.`,
        variant: 'warning',
      });
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);

    const dbOk = await verifyConnection();
    if (!dbOk) {
      setSubmitting(false);
      showToast('Database unreachable', {
        message: 'Could not verify database connection. Attendance was NOT submitted.',
        variant: 'error',
      });
      return;
    }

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
    });

    setSubmitting(false);

    if (error) {
      const isDuplicate = error.message.toLowerCase().includes('unique') || error.code === '23505';
      showToast(
        isDuplicate ? 'Duplicate Attendance Session Blocked' : 'Submission Failed',
        {
          message: isDuplicate
            ? 'Attendance for this subject, division, date, and time slot has already been submitted.'
            : error.message,
          variant: 'error',
        }
      );
      return;
    }

    setConfirmOpen(false);
    showToast('Attendance submitted successfully', {
      message: `${counts.present} Present, ${counts.late} Late, ${counts.absent} Absent recorded.`,
      variant: 'success',
    });
    navigate('/teacher/history');
  };

  if (loadingInit) {
    return <div className="p-8 text-sm text-[#64748B]">Loading assigned subjects and time slots...</div>;
  }

  if (assignments.length === 0) {
    return (
      <EmptyState
        title="No Subject Allocations Found"
        description="You currently have no subjects assigned. Ask your institution administrator to allocate subjects and divisions to your faculty profile."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Take Classroom Attendance</h1>
          <p className="text-sm text-[#64748B]">
            Select your assigned class, subject, and lecture slot, then mark every student.
          </p>
        </div>
        {!isOnline && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">
            <WifiOff className="w-4 h-4" />
            Offline — Connection required to submit
          </div>
        )}
      </div>

      {/* Step 1, 2 & 3 Configuration Card */}
      <div className="card-surface p-5 sm:p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">1. Course</label>
            <select
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                setAcademicYearId('');
                setSemesterId('');
                setDivisionId('');
                setSubjectId('');
                setStudents([]);
              }}
              className="input-field"
            >
              <option value="">Select Course</option>
              {courseOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">2. Academic Year</label>
            <select
              value={academicYearId}
              onChange={(e) => {
                setAcademicYearId(e.target.value);
                setSemesterId('');
                setDivisionId('');
                setSubjectId('');
                setStudents([]);
              }}
              className="input-field"
            >
              <option value="">Select Year</option>
              {yearOptions.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">3. Semester</label>
            <select
              value={semesterId}
              onChange={(e) => {
                setSemesterId(e.target.value);
                setDivisionId('');
                setSubjectId('');
                setStudents([]);
              }}
              className="input-field"
            >
              <option value="">Select Semester</option>
              {semesterOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">4. Division</label>
            <select
              value={divisionId}
              onChange={(e) => {
                setDivisionId(e.target.value);
                setSubjectId('');
                setStudents([]);
              }}
              className="input-field"
            >
              <option value="">Select Division</option>
              {divisionOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">5. Assigned Subject</label>
            <select
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                const found = subjectOptions.find((s) => s.id === e.target.value);
                if (found) setLectureType(found.lecture_type);
              }}
              className="input-field"
            >
              <option value="">Select Subject</option>
              {subjectOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">6. Date (Asia/Kolkata)</label>
            <input
              type="date"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">7. Time Slot</label>
            <select
              value={timeSlotId}
              onChange={(e) => setTimeSlotId(e.target.value)}
              className="input-field"
            >
              <option value="">Select Time Slot</option>
              {timeSlots.map((ts) => (
                <option key={ts.id} value={ts.id}>
                  {ts.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">8. Lecture Type</label>
            <select
              value={lectureType}
              onChange={(e) => setLectureType(e.target.value as LectureType)}
              className="input-field"
            >
              <option value="Theory">Theory</option>
              <option value="Practical">Practical</option>
              <option value="Tutorial">Tutorial</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1.5">
              Start / End Time &amp; Topic Covered (Optional)
            </label>
            <div className="flex flex-wrap gap-3">
              <input
                type="text"
                readOnly
                value={
                  selectedSlot
                    ? `${formatTime12h(selectedSlot.start_time)} – ${formatTime12h(selectedSlot.end_time)}`
                    : 'Select a time slot'
                }
                className="input-field w-auto min-w-[180px] bg-slate-50 dark:bg-slate-800"
              />
              <input
                type="text"
                value={topicCovered}
                onChange={(e) => setTopicCovered(e.target.value)}
                placeholder="e.g., B+ Trees & Indexing"
                className="input-field flex-1"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleLoadStudents()}
            disabled={loadingStudents || !divisionId || !subjectId}
            className="btn-primary py-2.5 w-full"
          >
            <Users className="w-4 h-4" />
            {loadingStudents ? 'Loading Roster...' : 'Load Student List'}
          </button>
        </div>
      </div>

      {/* Step 4: Student Attendance Roster */}
      {students.length > 0 && (
        <div className="space-y-4">
          {/* Live Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="card-surface p-3.5 text-center">
              <p className="text-[11px] uppercase font-semibold text-[#64748B]">Total</p>
              <p className="text-xl font-bold">{counts.total}</p>
            </div>
            <div className="card-surface p-3.5 text-center border-b-2 border-b-[#10B981]">
              <p className="text-[11px] uppercase font-semibold text-[#10B981]">Present</p>
              <p className="text-xl font-bold text-[#10B981]">{counts.present}</p>
            </div>
            <div className="card-surface p-3.5 text-center border-b-2 border-b-[#EF4444]">
              <p className="text-[11px] uppercase font-semibold text-[#EF4444]">Absent</p>
              <p className="text-xl font-bold text-[#EF4444]">{counts.absent}</p>
            </div>
            <div className="card-surface p-3.5 text-center border-b-2 border-b-[#F59E0B]">
              <p className="text-[11px] uppercase font-semibold text-[#F59E0B]">Late</p>
              <p className="text-xl font-bold text-[#F59E0B]">{counts.late}</p>
            </div>
            <div className="card-surface p-3.5 text-center col-span-2 sm:col-span-1">
              <p className="text-[11px] uppercase font-semibold text-[#64748B]">Unmarked</p>
              <p className="text-xl font-bold">{counts.unmarked}</p>
            </div>
          </div>

          {/* Bulk Controls & Search */}
          <div className="card-surface p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => markAll('present')}
                className="px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
              >
                Mark All Present
              </button>
              <button
                type="button"
                onClick={() => markAll('absent')}
                className="px-3 py-2 rounded-lg text-xs font-semibold bg-red-50 text-red-700 hover:bg-red-100 border border-red-200"
              >
                Mark All Absent
              </button>
              <button
                type="button"
                onClick={() => markAll(null)}
                className="btn-secondary px-3 py-2 text-xs"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset All
              </button>
            </div>

            <div className="flex items-center gap-2 flex-1 sm:flex-initial">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student..."
                  className="input-field pl-9 py-2"
                />
              </div>
              <button
                type="button"
                onClick={() => setSortAsc((s) => !s)}
                className="btn-secondary px-3 py-2 text-xs"
                title="Sort by Roll Number"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                Roll {sortAsc ? '↑' : '↓'}
              </button>
            </div>
          </div>

          {/* Student List (Mobile Touch-Friendly Controls) */}
          <div className="card-surface divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {displayedStudents.map((st) => {
              const current = marks[st.id];
              return (
                <div
                  key={st.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {st.avatar_url ? (
                      <img src={st.avatar_url} alt={st.full_name} className="w-10 h-10 rounded-full object-cover" />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] font-bold text-xs flex items-center justify-center shrink-0">
                        {st.roll_number.slice(-3)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold text-sm truncate">{st.full_name}</p>
                      <p className="text-xs text-[#64748B] font-mono">
                        Roll: {st.roll_number} &middot; PRN: {st.prn_number}
                      </p>
                    </div>
                  </div>

                  {/* Large accessible touch buttons */}
                  <div className="grid grid-cols-3 gap-2 sm:w-72">
                    <button
                      type="button"
                      onClick={() => setMarks((m) => ({ ...m, [st.id]: 'present' }))}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
                        current === 'present'
                          ? 'bg-[#10B981] text-white border-[#10B981] shadow-sm'
                          : 'border-[#E2E8F0] dark:border-slate-700 text-[#64748B] hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Present
                    </button>
                    <button
                      type="button"
                      onClick={() => setMarks((m) => ({ ...m, [st.id]: 'absent' }))}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
                        current === 'absent'
                          ? 'bg-[#EF4444] text-white border-[#EF4444] shadow-sm'
                          : 'border-[#E2E8F0] dark:border-slate-700 text-[#64748B] hover:bg-red-50 dark:hover:bg-red-950/30'
                      }`}
                    >
                      <XCircle className="w-4 h-4" />
                      Absent
                    </button>
                    <button
                      type="button"
                      onClick={() => setMarks((m) => ({ ...m, [st.id]: 'late' }))}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all ${
                        current === 'late'
                          ? 'bg-[#F59E0B] text-white border-[#F59E0B] shadow-sm'
                          : 'border-[#E2E8F0] dark:border-slate-700 text-[#64748B] hover:bg-amber-50 dark:hover:bg-amber-950/30'
                      }`}
                    >
                      <Clock className="w-4 h-4" />
                      Late
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleOpenConfirm()}
              disabled={submitting || !isOnline}
              className="btn-primary px-6 py-3 text-base"
            >
              <ClipboardCheck className="w-5 h-5" />
              Review &amp; Submit Attendance
            </button>
          </div>
        </div>
      )}

      {/* Step 5 Confirmation Dialog */}
      <Modal
        isOpen={confirmOpen}
        onClose={() => !submitting && setConfirmOpen(false)}
        title="Confirm Attendance Submission"
        subtitle="Please review lecture details and attendance counts before saving permanently."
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
          <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60">
            <div>
              <p className="text-xs text-[#64748B]">Subject</p>
              <p className="font-semibold">
                {selectedSubject?.code} — {selectedSubject?.name}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#64748B]">Class / Division</p>
              <p className="font-semibold">{selectedDivision?.name}</p>
            </div>
            <div>
              <p className="text-xs text-[#64748B]">Date</p>
              <p className="font-semibold">{sessionDate}</p>
            </div>
            <div>
              <p className="text-xs text-[#64748B]">Time Slot</p>
              <p className="font-semibold">{selectedSlot?.label}</p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700">
              <p className="text-xs text-[#64748B]">Total</p>
              <p className="text-lg font-bold">{counts.total}</p>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-[#10B981]">
              <p className="text-xs">Present</p>
              <p className="text-lg font-bold">{counts.present}</p>
            </div>
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 text-[#EF4444]">
              <p className="text-xs">Absent</p>
              <p className="text-lg font-bold">{counts.absent}</p>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-[#F59E0B]">
              <p className="text-xs">Late</p>
              <p className="text-lg font-bold">{counts.late}</p>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
