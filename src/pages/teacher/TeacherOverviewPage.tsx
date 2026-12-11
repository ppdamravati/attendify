import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, CalendarDays, CheckCircle2, ClipboardCheck, Clock, Users } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { CardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { EmptyState } from '../../components/ui/EmptyState';
import {
  formatTime12h,
  getCurrentDayOfWeekInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import type { AttendanceSession, TeacherSubjectAssignment, TimetableEntry } from '../../types/database';

export function TeacherOverviewPage() {
  const { teacher } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [assignments, setAssignments] = useState<TeacherSubjectAssignment[]>([]);
  const [todayLectures, setTodayLectures] = useState<TimetableEntry[]>([]);
  const [todaySessions, setTodaySessions] = useState<AttendanceSession[]>([]);
  const [assignedStudentCount, setAssignedStudentCount] = useState(0);

  useEffect(() => {
    if (!teacher) return;
    const load = async () => {
      setLoading(true);
      const today = getTodayInKolkata();
      const dayOfWeek = getCurrentDayOfWeekInKolkata();

      const [assignRes, ttRes, sessRes] = await Promise.all([
        supabase
          .from('teacher_subject_assignments')
          .select('*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*)))')
          .eq('teacher_id', teacher.id),
        supabase
          .from('timetable_entries')
          .select(
            '*, subject:subjects(*), division:divisions(*, semester:semesters(*, course:courses(*))), time_slot:time_slots(*)'
          )
          .eq('teacher_id', teacher.id)
          .eq('day_of_week', dayOfWeek),
        supabase
          .from('attendance_sessions')
          .select('*')
          .eq('teacher_id', teacher.id)
          .eq('session_date', today),
      ]);

      const assignData = (assignRes.data as TeacherSubjectAssignment[] | null) ?? [];
      setAssignments(assignData);
      if (ttRes.data) {
        const sorted = (ttRes.data as TimetableEntry[]).sort(
          (a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)
        );
        setTodayLectures(sorted);
      }
      if (sessRes.data) setTodaySessions(sessRes.data as AttendanceSession[]);

      const divIds = [...new Set(assignData.map((a) => a.division_id))];
      if (divIds.length > 0) {
        const { count } = await supabase
          .from('students')
          .select('id', { count: 'exact', head: true })
          .in('division_id', divIds)
          .eq('is_active', true);
        setAssignedStudentCount(count ?? 0);
      } else {
        setAssignedStudentCount(0);
      }

      setLoading(false);
    };

    void load();
  }, [teacher]);

  if (loading) {
    return (
      <div className="space-y-6">
        <CardSkeleton count={4} />
        <TableSkeleton rows={4} />
      </div>
    );
  }

  const activeTodayLectures = todayLectures.filter((l) => l.status !== 'cancelled');
  const sessionKeySet = new Set(
    todaySessions.map((s) => `${s.subject_id}:${s.division_id}:${s.time_slot_id}`)
  );
  const completedCount = activeTodayLectures.filter((l) =>
    sessionKeySet.has(`${l.subject_id}:${l.division_id}:${l.time_slot_id}`)
  ).length;
  const pendingCount = Math.max(0, activeTodayLectures.length - completedCount);
  const uniqueSubjects = new Set(assignments.map((a) => a.subject_id)).size;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Teacher Overview</h1>
          <p className="text-sm text-[#64748B]">
            Today’s schedule ({getTodayInKolkata()} IST) and quick attendance actions.
          </p>
        </div>
        <Link to="/teacher/take-attendance" className="btn-primary">
          <ClipboardCheck className="w-4 h-4" />
          Take Attendance
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Today&apos;s Lectures</span>
            <CalendarDays className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{activeTodayLectures.length}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Completed Sessions</span>
            <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#10B981]">{completedCount}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Sessions</span>
            <Clock className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#F59E0B]">{pendingCount}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Assigned Students</span>
            <Users className="w-4 h-4 text-[#6366F1]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{assignedStudentCount}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Assigned Subjects</span>
            <BookOpen className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{uniqueSubjects}</p>
        </div>
      </div>

      {/* Today's Timetable */}
      <div className="card-surface overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold">Today&apos;s Timetable</h2>
          <Link to="/teacher/timetable" className="text-xs font-semibold text-[#4F46E5] hover:underline">
            Full Weekly Schedule
          </Link>
        </div>

        {todayLectures.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No lectures scheduled today"
              description="You have no timetable slots scheduled for today. You can still take ad-hoc attendance for assigned subjects."
              action={
                <Link to="/teacher/take-attendance" className="btn-primary">
                  Open Attendance Sheet
                </Link>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Class &amp; Division</th>
                  <th className="px-5 py-3">Room</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {todayLectures.map((lecture) => {
                  const isSubmitted = sessionKeySet.has(
                    `${lecture.subject_id}:${lecture.division_id}:${lecture.time_slot_id}`
                  );
                  const statusLabel =
                    lecture.status === 'cancelled'
                      ? 'cancelled'
                      : isSubmitted
                      ? 'submitted'
                      : 'pending';

                  return (
                    <tr key={lecture.id}>
                      <td className="px-5 py-3.5 text-xs font-medium whitespace-nowrap">
                        {formatTime12h(lecture.time_slot?.start_time)} – {formatTime12h(lecture.time_slot?.end_time)}
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="font-semibold">{lecture.subject?.name}</p>
                        <p className="text-xs text-[#64748B] font-mono">{lecture.subject?.code} &middot; {lecture.lecture_type}</p>
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        {lecture.division?.semester?.course?.code} &middot; {lecture.division?.semester?.name} &middot;{' '}
                        <span className="font-semibold">{lecture.division?.name}</span>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs">{lecture.room_number}</td>
                      <td className="px-5 py-3.5">
                        <StatusBadge status={statusLabel} />
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {lecture.status !== 'cancelled' && !isSubmitted ? (
                          <button
                            type="button"
                            onClick={() =>
                              navigate('/teacher/take-attendance', {
                                state: {
                                  courseId: lecture.division?.semester?.course_id,
                                  academicYearId: lecture.division?.semester?.academic_year_id,
                                  semesterId: lecture.division?.semester_id,
                                  divisionId: lecture.division_id,
                                  subjectId: lecture.subject_id,
                                  timeSlotId: lecture.time_slot_id,
                                  lectureType: lecture.lecture_type,
                                },
                              })
                            }
                            className="btn-primary px-3 py-1.5 text-xs"
                          >
                            Take Attendance
                          </button>
                        ) : (
                          <span className="text-xs text-[#64748B]">
                            {isSubmitted ? 'Completed' : 'Cancelled'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
