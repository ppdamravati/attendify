import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, Plus, Edit3 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/StatusBadge';
import { TableSkeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import {
  formatTime12h,
  getCurrentDayOfWeekInKolkata,
  getCurrentTimeHHMMInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import type {
  AttendanceSession,
  Division,
  LectureType,
  Subject,
  Teacher,
  TimeSlot,
  TimetableEntry,
  TimetableStatus,
  UserRole,
} from '../../types/database';

const DAYS = [
  { num: 1, name: 'Monday' },
  { num: 2, name: 'Tuesday' },
  { num: 3, name: 'Wednesday' },
  { num: 4, name: 'Thursday' },
  { num: 5, name: 'Friday' },
  { num: 6, name: 'Saturday' },
];

export function TimetableView({ role }: { role: UserRole }) {
  const { teacher, student } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [todaySessions, setTodaySessions] = useState<AttendanceSession[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [selectedDivisionId, setSelectedDivisionId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  // Admin modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TimetableEntry | null>(null);
  const [form, setForm] = useState({
    division_id: '',
    subject_id: '',
    teacher_id: '',
    time_slot_id: '',
    day_of_week: 1,
    room_number: '',
    lecture_type: 'Theory' as LectureType,
    status: 'scheduled' as TimetableStatus,
    rescheduled_date: '',
    notes: '',
  });

  const todayDow = getCurrentDayOfWeekInKolkata();
  const currentHHMM = getCurrentTimeHHMMInKolkata();
  const todayDate = getTodayInKolkata();

  const load = useCallback(async () => {
    setLoading(true);
    const [tsRes, sessRes, divRes, subRes, tRes] = await Promise.all([
      supabase.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
      supabase.from('attendance_sessions').select('*').eq('session_date', todayDate),
      supabase.from('divisions').select('*, semester:semesters(name, course:courses(code))').order('name'),
      supabase.from('subjects').select('*').order('code'),
      supabase.from('teachers').select('*, profile:profiles!teachers_profile_id_fkey(full_name)').eq('approval_status', 'approved'),
    ]);

    if (tsRes.data) setTimeSlots(tsRes.data as TimeSlot[]);
    if (sessRes.data) setTodaySessions(sessRes.data as AttendanceSession[]);
    if (divRes.data) {
      const divs = divRes.data as Division[];
      setDivisions(divs);
      if (role === 'admin' && !selectedDivisionId && divs[0]) {
        setSelectedDivisionId(divs[0].id);
      }
    }
    if (subRes.data) setSubjects(subRes.data as Subject[]);
    if (tRes.data) setTeachers(tRes.data as Teacher[]);

    let query = supabase
      .from('timetable_entries')
      .select(
        '*, subject:subjects(code, name), division:divisions(id, name, semester:semesters(id, course_id, academic_year_id, name, course:courses(code))), teacher:teachers(id, profile:profiles!teachers_profile_id_fkey(full_name)), time_slot:time_slots(*)'
      );

    if (role === 'teacher' && teacher) {
      query = query.eq('teacher_id', teacher.id);
    } else if (role === 'student' && student) {
      query = query.eq('division_id', student.division_id);
    }

    const { data } = await query;
    if (data) setEntries(data as TimetableEntry[]);
    setLoading(false);
  }, [role, teacher, student, todayDate, selectedDivisionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const displayedEntries = useMemo(() => {
    if (role === 'admin' && selectedDivisionId) {
      return entries.filter((e) => e.division_id === selectedDivisionId);
    }
    return entries;
  }, [entries, role, selectedDivisionId]);

  const submittedKeys = useMemo(
    () => new Set(todaySessions.map((s) => `${s.subject_id}:${s.division_id}:${s.time_slot_id}`)),
    [todaySessions]
  );

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      ...form,
      rescheduled_date: form.status === 'rescheduled' && form.rescheduled_date ? form.rescheduled_date : null,
      notes: form.notes.trim() || null,
    };

    const { error } = editing
      ? await supabase.from('timetable_entries').update(payload).eq('id', editing.id)
      : await supabase.from('timetable_entries').insert(payload);

    if (error) {
      showToast('Failed to save timetable slot', { message: error.message, variant: 'error' });
      return;
    }

    // Notify division students if cancelled or rescheduled
    if (payload.status === 'cancelled' || payload.status === 'rescheduled') {
      const { data: divStudents } = await supabase
        .from('students')
        .select('profile_id')
        .eq('division_id', payload.division_id)
        .not('profile_id', 'is', null);

      const notifRows = (divStudents ?? []).map((st) => ({
        user_id: (st as { profile_id: string }).profile_id,
        title: `Lecture ${payload.status === 'cancelled' ? 'Cancelled' : 'Rescheduled'}`,
        message: `Timetable update in Room ${payload.room_number}${payload.notes ? `: ${payload.notes}` : '.'}`,
        category: 'timetable',
        link: '/student/timetable',
      }));
      if (notifRows.length > 0) {
        await supabase.from('notifications').insert(notifRows);
      }
    }

    showToast(editing ? 'Timetable updated' : 'Timetable slot added', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-[#4F46E5]" />
            Weekly Timetable (Mon – Sat)
          </h1>
          <p className="text-sm text-[#64748B]">
            Today&apos;s column is highlighted. Cancelled lectures do not count toward attendance totals.
          </p>
        </div>

        {role === 'admin' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedDivisionId}
              onChange={(e) => setSelectedDivisionId(e.target.value)}
              className="input-field w-auto"
              aria-label="Filter timetable by division"
            >
              <option value="">All Divisions</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.semester?.course?.code} &middot; {d.semester?.name} &middot; {d.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setForm({
                  division_id: selectedDivisionId || divisions[0]?.id || '',
                  subject_id: subjects[0]?.id ?? '',
                  teacher_id: teachers[0]?.id ?? '',
                  time_slot_id: timeSlots[0]?.id ?? '',
                  day_of_week: 1,
                  room_number: 'CR-301',
                  lecture_type: 'Theory',
                  status: 'scheduled',
                  rescheduled_date: '',
                  notes: '',
                });
                setModalOpen(true);
              }}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" />
              Add Timetable Slot
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : timeSlots.length === 0 ? (
        <EmptyState title="No Time Slots Configured" description="Administrators must configure lecture time slots first." />
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse min-w-[900px]">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-[#E2E8F0] dark:border-slate-800">
                <th className="p-3 font-semibold text-[#64748B] w-40">Time Slot</th>
                {DAYS.map((day) => (
                  <th
                    key={day.num}
                    className={`p-3 font-semibold ${
                      day.num === todayDow
                        ? 'bg-indigo-50/80 dark:bg-indigo-950/50 text-[#4F46E5] dark:text-indigo-300'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {day.name} {day.num === todayDow && '(Today)'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {timeSlots.map((slot) => {
                const startHHMM = slot.start_time.slice(0, 5);
                const endHHMM = slot.end_time.slice(0, 5);
                const isCurrentSlot = currentHHMM >= startHHMM && currentHHMM <= endHHMM;

                return (
                  <tr key={slot.id}>
                    <td className="p-3 align-top font-medium text-xs whitespace-nowrap border-r border-[#E2E8F0] dark:border-slate-800">
                      <p className="font-semibold">{formatTime12h(slot.start_time)}</p>
                      <p className="text-[#64748B]">to {formatTime12h(slot.end_time)}</p>
                      {isCurrentSlot && (
                        <span className="mt-1 inline-block px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                          Current Slot
                        </span>
                      )}
                    </td>

                    {DAYS.map((day) => {
                      const cellEntries = displayedEntries.filter(
                        (e) => e.day_of_week === day.num && e.time_slot_id === slot.id
                      );
                      const isTodayCol = day.num === todayDow;
                      return (
                        <td
                          key={day.num}
                          className={`p-2 align-top border-r border-[#E2E8F0] dark:border-slate-800 last:border-r-0 ${
                            isTodayCol ? 'bg-indigo-50/30 dark:bg-indigo-950/20' : ''
                          }`}
                        >
                          {cellEntries.length === 0 ? (
                            <span className="text-[11px] text-slate-300 dark:text-slate-700">&mdash;</span>
                          ) : (
                            <div className="space-y-2">
                              {cellEntries.map((entry) => {
                                const isSubmitted =
                                  isTodayCol &&
                                  submittedKeys.has(`${entry.subject_id}:${entry.division_id}:${entry.time_slot_id}`);
                                return (
                                  <div
                                    key={entry.id}
                                    className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                                      entry.status === 'cancelled'
                                        ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-800 line-through opacity-80'
                                        : isTodayCol && isCurrentSlot
                                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-[#4F46E5]'
                                        : 'bg-white dark:bg-slate-900 border-[#E2E8F0] dark:border-slate-700'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-mono font-bold text-[#4F46E5]">{entry.subject?.code}</span>
                                      <StatusBadge status={entry.status === 'scheduled' ? entry.lecture_type : entry.status} />
                                    </div>
                                    <p className="font-semibold truncate">{entry.subject?.name}</p>
                                    <p className="text-[11px] text-[#64748B]">
                                      {entry.division?.name} &middot; Rm {entry.room_number}
                                    </p>
                                    <p className="text-[11px] text-[#64748B] truncate">
                                      {entry.teacher?.profile?.full_name}
                                    </p>
                                    {isTodayCol && entry.status !== 'cancelled' && (
                                      <div className="pt-1 flex items-center justify-between gap-1">
                                        <StatusBadge status={isSubmitted ? 'submitted' : 'pending'} />
                                        {role === 'teacher' && !isSubmitted && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              navigate('/teacher/take-attendance', {
                                                state: {
                                                  courseId: entry.division?.semester?.course_id,
                                                  academicYearId: entry.division?.semester?.academic_year_id,
                                                  semesterId: entry.division?.semester_id,
                                                  divisionId: entry.division_id,
                                                  subjectId: entry.subject_id,
                                                  timeSlotId: entry.time_slot_id,
                                                  lectureType: entry.lecture_type,
                                                },
                                              })
                                            }
                                            className="text-[11px] font-bold text-[#4F46E5] hover:underline"
                                          >
                                            Take &rarr;
                                          </button>
                                        )}
                                      </div>
                                    )}
                                    {role === 'admin' && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditing(entry);
                                          setForm({
                                            division_id: entry.division_id,
                                            subject_id: entry.subject_id,
                                            teacher_id: entry.teacher_id,
                                            time_slot_id: entry.time_slot_id,
                                            day_of_week: entry.day_of_week,
                                            room_number: entry.room_number,
                                            lecture_type: entry.lecture_type,
                                            status: entry.status,
                                            rescheduled_date: entry.rescheduled_date ?? '',
                                            notes: entry.notes ?? '',
                                          });
                                          setModalOpen(true);
                                        }}
                                        className="inline-flex items-center gap-1 text-[11px] text-[#64748B] hover:text-[#4F46E5]"
                                      >
                                        <Edit3 className="w-3 h-3" /> Edit
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Admin Timetable Modal */}
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Timetable Slot' : 'Add Timetable Slot'}>
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <select required value={form.division_id} onChange={(e) => setForm((f) => ({ ...f, division_id: e.target.value }))} className="input-field">
              <option value="">Division</option>
              {divisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select required value={form.day_of_week} onChange={(e) => setForm((f) => ({ ...f, day_of_week: Number(e.target.value) }))} className="input-field">
              {DAYS.map((d) => <option key={d.num} value={d.num}>{d.name}</option>)}
            </select>
          </div>
          <select required value={form.time_slot_id} onChange={(e) => setForm((f) => ({ ...f, time_slot_id: e.target.value }))} className="input-field">
            <option value="">Time Slot</option>
            {timeSlots.map((ts) => <option key={ts.id} value={ts.id}>{ts.label}</option>)}
          </select>
          <select required value={form.subject_id} onChange={(e) => setForm((f) => ({ ...f, subject_id: e.target.value }))} className="input-field">
            <option value="">Subject</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} - {s.name}</option>)}
          </select>
          <select required value={form.teacher_id} onChange={(e) => setForm((f) => ({ ...f, teacher_id: e.target.value }))} className="input-field">
            <option value="">Teacher</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.profile?.full_name}</option>)}
          </select>
          <div className="grid grid-cols-3 gap-3">
            <input type="text" required value={form.room_number} onChange={(e) => setForm((f) => ({ ...f, room_number: e.target.value }))} className="input-field" placeholder="Room" />
            <select value={form.lecture_type} onChange={(e) => setForm((f) => ({ ...f, lecture_type: e.target.value as LectureType }))} className="input-field">
              <option value="Theory">Theory</option>
              <option value="Practical">Practical</option>
              <option value="Tutorial">Tutorial</option>
            </select>
            <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TimetableStatus }))} className="input-field">
              <option value="scheduled">Scheduled</option>
              <option value="cancelled">Cancelled</option>
              <option value="rescheduled">Rescheduled</option>
            </select>
          </div>
          {form.status === 'rescheduled' && (
            <input type="date" value={form.rescheduled_date} onChange={(e) => setForm((f) => ({ ...f, rescheduled_date: e.target.value }))} className="input-field" />
          )}
          <input type="text" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} className="input-field" placeholder="Optional note (e.g., Holiday or room change)" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Slot</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
