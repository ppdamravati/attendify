import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar as CalendarIcon, Table as TableIcon, GitPullRequest } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateDisplay, formatTime12h, getTodayInKolkata } from '../../utils/attendance';
import type { AttendanceCorrection, AttendanceRecord, AttendanceStatus } from '../../types/database';

export function StudentHistoryPage() {
  const { student, user } = useAuth();
  const { showToast } = useToast();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('table');

  // Filters
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [monthFilter, setMonthFilter] = useState(getTodayInKolkata().slice(0, 7));
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Correction modal
  const [corrRecord, setCorrRecord] = useState<AttendanceRecord | null>(null);
  const [requestedStatus, setRequestedStatus] = useState<AttendanceStatus>('present');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!student) return;
    setLoading(true);
    const { data } = await supabase
      .from('attendance_records')
      .select(
        '*, session:attendance_sessions(id, teacher_id, session_date, lecture_type, subject_id, subject:subjects(id, code, name), time_slot:time_slots(start_time, end_time), teacher:teachers(id, profile:profiles!teachers_profile_id_fkey(full_name)))'
      )
      .eq('student_id', student.id)
      .order('marked_at', { ascending: false });
    if (data) setRecords(data as AttendanceRecord[]);
    setLoading(false);
  }, [student]);

  useEffect(() => {
    void load();
  }, [load]);

  const subjectOptions = useMemo(() => {
    const map = new Map<string, { id: string; code: string; name: string }>();
    records.forEach((r) => {
      const sub = r.session?.subject;
      if (sub) map.set(sub.id, { id: sub.id, code: sub.code, name: sub.name });
    });
    return [...map.values()];
  }, [records]);

  const filtered = useMemo(() => {
    return records.filter((r) => {
      const d = r.session?.session_date ?? '';
      if (subjectFilter !== 'all' && r.session?.subject_id !== subjectFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (monthFilter && !dateFrom && !dateTo && !d.startsWith(monthFilter)) return false;
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });
  }, [records, subjectFilter, statusFilter, monthFilter, dateFrom, dateTo]);

  // Build calendar grid for selected monthFilter
  const calendarDays = useMemo(() => {
    const [yStr, mStr] = (monthFilter || getTodayInKolkata().slice(0, 7)).split('-');
    const year = Number(yStr);
    const month = Number(mStr) - 1;
    const firstDay = new Date(year, month, 1);
    const totalDays = new Date(year, month + 1, 0).getDate();
    const startPad = firstDay.getDay(); // 0=Sun

    const byDate = new Map<string, AttendanceRecord[]>();
    filtered.forEach((r) => {
      const d = r.session?.session_date;
      if (d) {
        const arr = byDate.get(d) ?? [];
        arr.push(r);
        byDate.set(d, arr);
      }
    });

    const cells: Array<{ day: number | null; dateStr: string; items: AttendanceRecord[] }> = [];
    for (let i = 0; i < startPad; i += 1) cells.push({ day: null, dateStr: '', items: [] });
    for (let d = 1; d <= totalDays; d += 1) {
      const dateStr = `${yStr}-${mStr}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, dateStr, items: byDate.get(dateStr) ?? [] });
    }
    return cells;
  }, [monthFilter, filtered]);

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrRecord || !student || !user || !corrRecord.session) return;
    if (reason.trim().length < 5) {
      showToast('Reason required', { message: 'Provide at least 5 characters explaining your request.', variant: 'warning' });
      return;
    }

    setSubmitting(true);
    const { error } = await supabase.from('attendance_corrections').insert({
      record_id: corrRecord.id,
      session_id: corrRecord.session_id,
      student_id: student.id,
      teacher_id: corrRecord.session.teacher_id,
      requested_by: user.id,
      original_status: corrRecord.status,
      updated_status: requestedStatus,
      reason: reason.trim(),
      approval_status: 'pending',
    });
    setSubmitting(false);

    if (error) {
      showToast('Request failed', { message: error.message, variant: 'error' });
      return;
    }

    showToast('Correction request submitted', { variant: 'success' });
    setCorrRecord(null);
    setReason('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Attendance History</h1>
          <p className="text-sm text-[#64748B]">Browse lecture-by-lecture records in calendar or table view.</p>
        </div>
        <div className="inline-flex rounded-lg p-1 bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
              viewMode === 'table' ? 'bg-white dark:bg-slate-900 text-[#4F46E5] shadow-sm' : 'text-[#64748B]'
            }`}
          >
            <TableIcon className="w-3.5 h-3.5" /> Table
          </button>
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
              viewMode === 'calendar' ? 'bg-white dark:bg-slate-900 text-[#4F46E5] shadow-sm' : 'text-[#64748B]'
            }`}
          >
            <CalendarIcon className="w-3.5 h-3.5" /> Calendar
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} className="input-field">
          <option value="all">All Subjects</option>
          {subjectOptions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} — {s.name}
            </option>
          ))}
        </select>

        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input-field">
          <option value="all">All Statuses</option>
          <option value="present">Present</option>
          <option value="absent">Absent</option>
          <option value="late">Late</option>
        </select>

        <input
          type="month"
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="input-field"
          aria-label="Filter by month"
        />

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="input-field"
          aria-label="Start date"
        />

        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="input-field"
          aria-label="End date"
        />
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : viewMode === 'calendar' ? (
        <div className="card-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-[#10B981]" /> Present</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-[#EF4444]" /> Absent</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-[#F59E0B]" /> Late</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-slate-300 dark:bg-slate-700" /> No Recorded Lecture</span>
          </div>
          <div className="grid grid-cols-7 gap-2 text-center text-xs font-semibold text-[#64748B]">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-2">
            {calendarDays.map((cell, idx) => {
              if (!cell.day) return <div key={`pad-${idx}`} className="h-20 rounded-lg" />;
              const hasAbsent = cell.items.some((i) => i.status === 'absent');
              const hasLate = cell.items.some((i) => i.status === 'late');
              const hasPresent = cell.items.some((i) => i.status === 'present');
              const cellStyle =
                cell.items.length === 0
                  ? 'bg-slate-100/70 dark:bg-slate-800/40 text-[#64748B]'
                  : hasAbsent
                  ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                  : hasLate
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                  : hasPresent
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : '';

              return (
                <div key={cell.dateStr} className={`min-h-[80px] p-2 rounded-xl border border-[#E2E8F0] dark:border-slate-800 text-xs ${cellStyle}`}>
                  <p className="font-bold">{cell.day}</p>
                  <div className="mt-1 space-y-0.5">
                    {cell.items.slice(0, 2).map((item) => (
                      <p key={item.id} className="truncate text-[10px] font-medium">
                        {item.session?.subject?.code}: {item.status[0].toUpperCase()}
                      </p>
                    ))}
                    {cell.items.length > 2 && <p className="text-[10px]">+{cell.items.length - 2} more</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState title="No matching records" description="Try adjusting the subject, month, or status filters." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Teacher</th>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Correction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {filtered.map((rec) => (
                  <tr key={rec.id}>
                    <td className="px-5 py-3 font-medium">{formatDateDisplay(rec.session?.session_date ?? '')}</td>
                    <td className="px-5 py-3">
                      <span className="font-mono text-xs font-semibold mr-1.5">{rec.session?.subject?.code}</span>
                      {rec.session?.subject?.name}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{rec.session?.teacher?.profile?.full_name}</td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">
                      {formatTime12h(rec.session?.time_slot?.start_time)} – {formatTime12h(rec.session?.time_slot?.end_time)}
                    </td>
                    <td className="px-5 py-3"><StatusBadge status={rec.session?.lecture_type ?? 'Theory'} /></td>
                    <td className="px-5 py-3"><StatusBadge status={rec.status} /></td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setCorrRecord(rec);
                          setRequestedStatus(rec.status === 'present' ? 'late' : 'present');
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline"
                      >
                        <GitPullRequest className="w-3.5 h-3.5" />
                        Request
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={Boolean(corrRecord)} onClose={() => setCorrRecord(null)} title="Request Attendance Correction">
        <form onSubmit={handleSubmitCorrection} className="space-y-4">
          <p className="text-xs text-[#64748B]">
            {corrRecord?.session?.subject?.code} on {formatDateDisplay(corrRecord?.session?.session_date ?? '')} &middot;
            Current status: <strong className="uppercase">{corrRecord?.status}</strong>
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1">Requested Status</label>
            <select
              value={requestedStatus}
              onChange={(e) => setRequestedStatus(e.target.value as AttendanceStatus)}
              className="input-field"
            >
              {(['present', 'late', 'absent'] as const)
                .filter((st) => st !== corrRecord?.status)
                .map((st) => (
                  <option key={st} value={st}>
                    {st.charAt(0).toUpperCase() + st.slice(1)}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Reason for Correction</label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Attended full lecture, marked absent by oversight..."
              className="input-field"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCorrRecord(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={submitting} className="btn-primary">
              {submitting ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function StudentCorrectionsPage() {
  const { student } = useAuth();
  const [list, setList] = useState<AttendanceCorrection[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!student) return;
    supabase
      .from('attendance_corrections')
      .select('*, session:attendance_sessions(session_date, subject:subjects(code, name))')
      .eq('student_id', student.id)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (data) setList(data as AttendanceCorrection[]);
        setLoading(false);
      });
  }, [student]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">My Correction Requests</h1>
        <p className="text-sm text-[#64748B]">Track approval status of attendance correction requests.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={4} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No correction requests"
          description="You can submit a correction request from the Attendance History table if a record needs review."
        />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Subject &amp; Date</th>
                <th className="px-5 py-3">Change</th>
                <th className="px-5 py-3">Reason</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Review Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {list.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-3 text-xs">
                    <strong>{c.session?.subject?.code}</strong> &middot; {c.session?.session_date}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={c.original_status} />
                      <span>&rarr;</span>
                      <StatusBadge status={c.updated_status} />
                    </div>
                  </td>
                  <td className="px-5 py-3 text-xs max-w-xs">{c.reason}</td>
                  <td className="px-5 py-3"><StatusBadge status={c.approval_status} /></td>
                  <td className="px-5 py-3 text-xs text-[#64748B]">{c.review_notes ?? '--'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
