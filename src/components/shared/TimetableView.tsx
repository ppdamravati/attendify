import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, Clock, Download, Edit3, Plus } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/StatusBadge';
import { TableSkeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import {
  exportTimetableToIcs,
  formatTime12h,
  getCurrentDayOfWeekInKolkata,
  getCurrentTimeHHMMInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import { detectTimetableConflicts } from '../../utils/intelligence';
import type {
  AttendanceSession,
  Batch,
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
  const { teacher, student, settings } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [todaySessions, setTodaySessions] = useState<AttendanceSession[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [selectedDivisionId, setSelectedDivisionId] = useState<string>('');
  const [viewTab, setViewTab] = useState<'today' | 'weekly' | 'upcoming'>('weekly');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TimetableEntry | null>(null);
  const [form, setForm] = useState({
    division_id: '',
    batch_id: '',
    subject_id: '',
    teacher_id: '',
    substitute_teacher_id: '',
    time_slot_id: '',
    day_of_week: 1,
    room_number: '',
    lecture_type: 'Theory' as LectureType,
    status: 'scheduled' as TimetableStatus,
    is_extra_lecture: false,
    rescheduled_date: '',
    notes: '',
  });

  const todayDow = getCurrentDayOfWeekInKolkata();
  const currentHHMM = getCurrentTimeHHMMInKolkata();
  const todayDate = getTodayInKolkata();

  const load = useCallback(async () => {
    setLoading(true);
    const [tsRes, sessRes, divRes, batchRes, subRes, tRes] = await Promise.all([
      supabase.from('time_slots').select('*').eq('is_active', true).order('sort_order'),
      supabase.from('attendance_sessions').select('*').eq('session_date', todayDate),
      supabase.from('divisions').select('*, semester:semesters(name, course:courses(code))').order('name'),
      supabase.from('batches').select('*').order('name'),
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
    if (batchRes.data) setBatches(batchRes.data as Batch[]);
    if (subRes.data) setSubjects(subRes.data as Subject[]);
    if (tRes.data) setTeachers(tRes.data as Teacher[]);

    let query = supabase
      .from('timetable_entries')
      .select(
        '*, batch:batches(id, name), subject:subjects(code, name), division:divisions(id, name, semester:semesters(id, course_id, academic_year_id, name, course:courses(code))), teacher:teachers!timetable_entries_teacher_id_fkey(id, profile:profiles!teachers_profile_id_fkey(full_name)), substitute_teacher:teachers!timetable_entries_substitute_teacher_id_fkey(id, profile:profiles!teachers_profile_id_fkey(full_name)), time_slot:time_slots(*)'
      );

    if (role === 'teacher' && teacher) {
      query = query.or(`teacher_id.eq.${teacher.id},substitute_teacher_id.eq.${teacher.id}`);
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
    if (role === 'student' && student?.batch_id) {
      return entries.filter((e) => !e.batch_id || e.batch_id === student.batch_id);
    }
    return entries;
  }, [entries, role, selectedDivisionId, student?.batch_id]);

  const formConflicts = useMemo(() => {
    if (!modalOpen) return [];
    return detectTimetableConflicts(
      {
        id: editing?.id,
        division_id: form.division_id,
        batch_id: form.batch_id || null,
        teacher_id: form.teacher_id,
        time_slot_id: form.time_slot_id,
        day_of_week: form.day_of_week,
        room_number: form.room_number,
        status: form.status,
      },
      entries
    );
  }, [modalOpen, editing?.id, form, entries]);

  const todayLectures = useMemo(
    () =>
      displayedEntries
        .filter((e) => e.day_of_week === todayDow)
        .sort((a, b) => (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)),
    [displayedEntries, todayDow]
  );

  const nextLecture = useMemo(() => {
    const active = todayLectures.filter(
      (l) => l.status !== 'cancelled' && (l.time_slot?.end_time ?? '').slice(0, 5) >= currentHHMM
    );
    return active[0] ?? null;
  }, [todayLectures, currentHHMM]);

  const upcomingLectures = useMemo(
    () =>
      [...displayedEntries]
        .filter((e) => e.status !== 'cancelled' && (e.day_of_week > todayDow || (e.day_of_week === todayDow && (e.time_slot?.end_time ?? '').slice(0, 5) >= currentHHMM)))
        .sort((a, b) => a.day_of_week - b.day_of_week || (a.time_slot?.sort_order ?? 0) - (b.time_slot?.sort_order ?? 0)),
    [displayedEntries, todayDow, currentHHMM]
  );

  const submittedKeys = useMemo(
    () => new Set(todaySessions.map((s) => `${s.subject_id}:${s.division_id}:${s.time_slot_id}`)),
    [todaySessions]
  );

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formConflicts.length > 0) {
      showToast('Scheduling conflict detected', { message: formConflicts[0], variant: 'error' });
      return;
    }
    const payload = {
      division_id: form.division_id,
      batch_id: form.batch_id || null,
      subject_id: form.subject_id,
      teacher_id: form.teacher_id,
      substitute_teacher_id: form.substitute_teacher_id || null,
      time_slot_id: form.time_slot_id,
      day_of_week: form.day_of_week,
      room_number: form.room_number,
      lecture_type: form.lecture_type,
      status: form.status,
      is_extra_lecture: form.is_extra_lecture,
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

    showToast(editing ? 'Timetable updated' : 'Timetable slot added', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-[#4F46E5]" />
            Smart Timetable
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Live Asia/Kolkata schedule highlighting active and upcoming lectures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportTimetableToIcs(displayedEntries, settings?.institution_name)}
            className="btn-secondary text-xs px-3 py-2 min-h-[38px]"
          >
            <Download className="w-3.5 h-3.5" /> Export .ICS
          </button>

          {role === 'admin' && (
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setForm({
                  division_id: selectedDivisionId || divisions[0]?.id || '',
                  batch_id: '',
                  subject_id: subjects[0]?.id ?? '',
                  teacher_id: teachers[0]?.id ?? '',
                  substitute_teacher_id: '',
                  time_slot_id: timeSlots[0]?.id ?? '',
                  day_of_week: 1,
                  room_number: 'CR-301',
                  lecture_type: 'Theory',
                  status: 'scheduled',
                  is_extra_lecture: false,
                  rescheduled_date: '',
                  notes: '',
                });
                setModalOpen(true);
              }}
              className="btn-primary text-xs px-3.5 py-2 min-h-[38px]"
            >
              <Plus className="w-4 h-4" /> Add Slot
            </button>
          )}
        </div>
      </div>

      {/* Next Lecture Card */}
      {nextLecture && (
        <div className="card-surface p-4 sm:p-5 border-l-4 border-l-[#4F46E5] flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="text-xs font-bold uppercase text-[#4F46E5] dark:text-[#818CF8] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" /> Next / Active Lecture Today
            </span>
            <h2 className="text-base sm:text-lg font-bold">
              {nextLecture.subject?.code} — {nextLecture.subject?.name}
            </h2>
            <p className="text-xs text-[#64748B]">
              {formatTime12h(nextLecture.time_slot?.start_time)} – {formatTime12h(nextLecture.time_slot?.end_time)} &middot;
              Room {nextLecture.room_number} &middot; {nextLecture.teacher?.profile?.full_name}
            </p>
          </div>
          {role === 'teacher' && !submittedKeys.has(`${nextLecture.subject_id}:${nextLecture.division_id}:${nextLecture.time_slot_id}`) && (
            <button
              type="button"
              onClick={() =>
                navigate('/teacher/take-attendance', {
                  state: {
                    courseId: nextLecture.division?.semester?.course_id,
                    academicYearId: nextLecture.division?.semester?.academic_year_id,
                    semesterId: nextLecture.division?.semester_id,
                    divisionId: nextLecture.division_id,
                    subjectId: nextLecture.subject_id,
                    timeSlotId: nextLecture.time_slot_id,
                    lectureType: nextLecture.lecture_type,
                  },
                })
              }
              className="btn-primary text-xs"
            >
              Take Attendance
            </button>
          )}
        </div>
      )}

      {/* View Switcher + Admin Division Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg p-1 bg-slate-200/70 dark:bg-[#27272A]">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: 'weekly', label: 'Weekly Grid' },
              { id: 'upcoming', label: 'Upcoming' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setViewTab(t.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold ${
                viewTab === t.id ? 'bg-white dark:bg-[#18181B] text-[#4F46E5] shadow-sm' : 'text-[#64748B]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {role === 'admin' && (
          <select
            value={selectedDivisionId}
            onChange={(e) => setSelectedDivisionId(e.target.value)}
            className="input-field w-auto"
          >
            <option value="">All Divisions</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.semester?.course?.code} &middot; {d.semester?.name} &middot; {d.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : viewTab === 'today' ? (
        todayLectures.length === 0 ? (
          <EmptyState title="No lectures today" description="No timetable slots are scheduled for today." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {todayLectures.map((l) => {
              const isSubmitted = submittedKeys.has(`${l.subject_id}:${l.division_id}:${l.time_slot_id}`);
              return (
                <div key={l.id} className="card-surface p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-[#4F46E5]">{l.subject?.code}</span>
                    <StatusBadge status={l.status === 'cancelled' ? 'cancelled' : isSubmitted ? 'submitted' : 'pending'} />
                  </div>
                  <h3 className="font-bold">{l.subject?.name}</h3>
                  <p className="text-xs text-[#64748B]">
                    {formatTime12h(l.time_slot?.start_time)} – {formatTime12h(l.time_slot?.end_time)} &middot; Room {l.room_number} &middot; {l.lecture_type}
                  </p>
                  <p className="text-xs text-[#64748B]">{l.teacher?.profile?.full_name} &middot; {l.division?.name}</p>
                </div>
              );
            })}
          </div>
        )
      ) : viewTab === 'upcoming' ? (
        upcomingLectures.length === 0 ? (
          <EmptyState title="No upcoming lectures remaining this week" description="Weekly schedule restarts on Monday." />
        ) : (
          <div className="card-surface divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {upcomingLectures.map((l) => (
              <div key={l.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <p className="font-semibold">
                    {DAYS.find((d) => d.num === l.day_of_week)?.name} &middot; {l.subject?.code} {l.subject?.name}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {formatTime12h(l.time_slot?.start_time)} – {formatTime12h(l.time_slot?.end_time)} &middot; Rm {l.room_number}
                  </p>
                </div>
                <StatusBadge status={l.lecture_type} />
              </div>
            ))}
          </div>
        )
      ) : timeSlots.length === 0 ? (
        <EmptyState title="No Time Slots Configured" description="Administrators must configure lecture time slots first." />
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse min-w-[860px]">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#27272A]/60 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
                <th className="p-3 font-semibold text-[#64748B] w-36">Time Slot</th>
                {DAYS.map((day) => (
                  <th
                    key={day.num}
                    className={`p-3 font-semibold ${
                      day.num === todayDow ? 'bg-indigo-50/80 dark:bg-indigo-950/50 text-[#4F46E5]' : 'text-[#64748B]'
                    }`}
                  >
                    {day.name} {day.num === todayDow && '(Today)'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {timeSlots.map((slot) => {
                const startHHMM = slot.start_time.slice(0, 5);
                const endHHMM = slot.end_time.slice(0, 5);
                const isCurrentSlot = currentHHMM >= startHHMM && currentHHMM <= endHHMM;

                return (
                  <tr key={slot.id}>
                    <td className="p-3 align-top text-xs whitespace-nowrap border-r border-[#E2E8F0] dark:border-[#3F3F46]">
                      <p className="font-semibold">{formatTime12h(slot.start_time)}</p>
                      <p className="text-[#64748B]">to {formatTime12h(slot.end_time)}</p>
                      {isCurrentSlot && (
                        <span className="mt-1 inline-block px-1.5 py-0.5 rounded bg-emerald-100 text-[#059669] text-[10px] font-bold">
                          Live
                        </span>
                      )}
                    </td>

                    {DAYS.map((day) => {
                      const cellEntries = displayedEntries.filter((e) => e.day_of_week === day.num && e.time_slot_id === slot.id);
                      const isTodayCol = day.num === todayDow;
                      return (
                        <td
                          key={day.num}
                          className={`p-2 align-top border-r border-[#E2E8F0] dark:border-[#3F3F46] last:border-r-0 ${
                            isTodayCol ? 'bg-indigo-50/30 dark:bg-indigo-950/20' : ''
                          }`}
                        >
                          {cellEntries.length === 0 ? (
                            <span className="text-[11px] text-slate-300 dark:text-slate-700">&mdash;</span>
                          ) : (
                            <div className="space-y-2">
                              {cellEntries.map((entry) => {
                                const isSubmitted =
                                  isTodayCol && submittedKeys.has(`${entry.subject_id}:${entry.division_id}:${entry.time_slot_id}`);
                                return (
                                  <div
                                    key={entry.id}
                                    className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                                      entry.status === 'cancelled'
                                        ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 line-through opacity-75'
                                        : isTodayCol && isCurrentSlot
                                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-[#4F46E5]'
                                        : 'bg-white dark:bg-[#18181B] border-[#E2E8F0] dark:border-[#3F3F46]'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-mono font-bold text-[#4F46E5]">{entry.subject?.code}</span>
                                      <StatusBadge status={entry.status === 'scheduled' ? entry.lecture_type : entry.status} />
                                    </div>
                                    <p className="font-semibold truncate">{entry.subject?.name}</p>
                                    <p className="text-[11px] text-[#64748B]">
                                      {entry.division?.name}
                                      {entry.batch?.name ? ` (${entry.batch.name})` : ''} &middot; Rm {entry.room_number}
                                      {entry.is_extra_lecture ? ' • Extra' : ''}
                                    </p>
                                    {entry.substitute_teacher?.profile?.full_name && (
                                      <p className="text-[10px] text-[#D97706] font-medium">
                                        Sub: {entry.substitute_teacher.profile.full_name}
                                      </p>
                                    )}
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
                                                  batchId: entry.batch_id ?? undefined,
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
                                            batch_id: entry.batch_id ?? '',
                                            subject_id: entry.subject_id,
                                            teacher_id: entry.teacher_id,
                                            substitute_teacher_id: entry.substitute_teacher_id ?? '',
                                            time_slot_id: entry.time_slot_id,
                                            day_of_week: entry.day_of_week,
                                            room_number: entry.room_number,
                                            lecture_type: entry.lecture_type,
                                            status: entry.status,
                                            is_extra_lecture: Boolean(entry.is_extra_lecture),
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

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Timetable Slot' : 'Add Timetable Slot'}>
        <form onSubmit={handleSaveEntry} className="space-y-4">
          {formConflicts.length > 0 && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-[#DC2626] space-y-1">
              <p className="font-semibold">Schedule Conflict Detected:</p>
              {formConflicts.map((c) => (
                <p key={c}>&bull; {c}</p>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <select
              required
              value={form.division_id}
              onChange={(e) => setForm((f) => ({ ...f, division_id: e.target.value, batch_id: '' }))}
              className="input-field"
            >
              <option value="">Division</option>
              {divisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select required value={form.day_of_week} onChange={(e) => setForm((f) => ({ ...f, day_of_week: Number(e.target.value) }))} className="input-field">
              {DAYS.map((d) => <option key={d.num} value={d.num}>{d.name}</option>)}
            </select>
          </div>
          {batches.filter((b) => b.division_id === form.division_id).length > 0 && (
            <select value={form.batch_id} onChange={(e) => setForm((f) => ({ ...f, batch_id: e.target.value }))} className="input-field">
              <option value="">All Batches (Full Division)</option>
              {batches
                .filter((b) => b.division_id === form.division_id)
                .map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <select required value={form.time_slot_id} onChange={(e) => setForm((f) => ({ ...f, time_slot_id: e.target.value }))} className="input-field">
            <option value="">Time Slot</option>
            {timeSlots.map((ts) => <option key={ts.id} value={ts.id}>{ts.label}</option>)}
          </select>
          <select required value={form.subject_id} onChange={(e) => setForm((f) => ({ ...f, subject_id: e.target.value }))} className="input-field">
            <option value="">Subject</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} - {s.name}</option>)}
          </select>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select required value={form.teacher_id} onChange={(e) => setForm((f) => ({ ...f, teacher_id: e.target.value }))} className="input-field">
              <option value="">Primary Teacher</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.profile?.full_name}</option>)}
            </select>
            <select value={form.substitute_teacher_id} onChange={(e) => setForm((f) => ({ ...f, substitute_teacher_id: e.target.value }))} className="input-field">
              <option value="">No Substitute Faculty</option>
              {teachers.filter((t) => t.id !== form.teacher_id).map((t) => <option key={t.id} value={t.id}>{t.profile?.full_name}</option>)}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={form.is_extra_lecture}
              onChange={(e) => setForm((f) => ({ ...f, is_extra_lecture: e.target.checked }))}
            />
            Extra / Compensatory Lecture
          </label>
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
          <input type="text" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} className="input-field" placeholder="Optional note" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Slot</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
