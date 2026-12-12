import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar as CalendarIcon, GitPullRequest, Table as TableIcon } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateDisplay, formatTime12h, getTodayInKolkata } from '../../utils/attendance';
import type { AttendanceCorrection, AttendanceRecord, AttendanceStatus } from '../../types/database';

type DaySummaryKind = 'present' | 'absent' | 'partial' | 'approved_leave' | 'empty';

export function StudentHistoryPage() {
  const { student, user } = useAuth();
  const { showToast } = useToast();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'calendar' | 'table'>('calendar');

  const today = getTodayInKolkata();
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [monthFilter, setMonthFilter] = useState(today.slice(0, 7));
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedDate, setSelectedDate] = useState<string>(today);

  // Correction modal
  const [corrRecord, setCorrRecord] = useState<AttendanceRecord | null>(null);
  const [requestedStatus, setRequestedStatus] = useState<AttendanceStatus>('present');
  const [reason, setReason] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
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

  const calendarDays = useMemo(() => {
    const [yStr, mStr] = (monthFilter || today.slice(0, 7)).split('-');
    const year = Number(yStr);
    const month = Number(mStr) - 1;
    const firstDay = new Date(year, month, 1);
    const totalDays = new Date(year, month + 1, 0).getDate();
    const startPad = firstDay.getDay();

    const byDate = new Map<string, AttendanceRecord[]>();
    filtered.forEach((r) => {
      const d = r.session?.session_date;
      if (d) {
        const arr = byDate.get(d) ?? [];
        arr.push(r);
        byDate.set(d, arr);
      }
    });

    const classifyDay = (items: AttendanceRecord[]): DaySummaryKind => {
      if (items.length === 0) return 'empty';
      const allLeave = items.every((i) => i.status === 'approved_leave');
      if (allLeave) return 'approved_leave';
      const attended = items.filter((i) => i.status === 'present' || i.status === 'late' || i.status === 'approved_leave').length;
      if (attended === items.length) return 'present';
      if (attended === 0) return 'absent';
      return 'partial'; // Mixed day never represented as 100% present!
    };

    const cells: Array<{ day: number | null; dateStr: string; items: AttendanceRecord[]; kind: DaySummaryKind }> = [];
    for (let i = 0; i < startPad; i += 1) cells.push({ day: null, dateStr: '', items: [], kind: 'empty' });
    for (let d = 1; d <= totalDays; d += 1) {
      const dateStr = `${yStr}-${mStr}-${String(d).padStart(2, '0')}`;
      const items = byDate.get(dateStr) ?? [];
      cells.push({ day: d, dateStr, items, kind: classifyDay(items) });
    }
    return cells;
  }, [monthFilter, filtered, today]);

  const selectedDayItems = useMemo(
    () => records.filter((r) => r.session?.session_date === selectedDate),
    [records, selectedDate]
  );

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
      evidence_url: evidenceUrl.trim() || null,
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
    setEvidenceUrl('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Attendance Calendar &amp; History</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Select any date to inspect individual lecture statuses or submit a correction request.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMonthFilter(today.slice(0, 7));
              setSelectedDate(today);
            }}
            className="btn-secondary text-xs px-3 py-2 min-h-[38px]"
          >
            Today
          </button>
          <div className="inline-flex rounded-lg p-1 bg-slate-200/70 dark:bg-[#27272A]">
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
                viewMode === 'calendar' ? 'bg-white dark:bg-[#18181B] text-[#4F46E5] shadow-sm' : 'text-[#64748B]'
              }`}
            >
              <CalendarIcon className="w-3.5 h-3.5" /> Calendar
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
                viewMode === 'table' ? 'bg-white dark:bg-[#18181B] text-[#4F46E5] shadow-sm' : 'text-[#64748B]'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" /> Table
            </button>
          </div>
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
          <option value="approved_leave">Approved Leave</option>
        </select>

        <input type="month" value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} className="input-field" aria-label="Month" />
        <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="input-field" aria-label="From date" />
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="input-field" aria-label="To date" />
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : viewMode === 'calendar' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 card-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-[#059669]" /> Present</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-[#D97706]" /> Partial Attendance</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-[#DC2626]" /> Absent</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-[#4F46E5]" /> Approved Leave</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-slate-300 dark:bg-[#3F3F46]" /> No Lectures</span>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-[#64748B]">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                <div key={d} className="py-1">{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calendarDays.map((cell, idx) => {
                if (!cell.day) return <div key={`pad-${idx}`} className="h-14 sm:h-16" />;
                const isSelected = cell.dateStr === selectedDate;
                const kindStyles: Record<DaySummaryKind, string> = {
                  present: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#059669]',
                  partial: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#D97706]',
                  absent: 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-[#DC2626]',
                  approved_leave: 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-[#4F46E5]',
                  empty: 'bg-slate-50 dark:bg-[#27272A]/40 border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]',
                };
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setSelectedDate(cell.dateStr)}
                    className={`h-14 sm:h-16 p-1.5 rounded-lg border text-left flex flex-col justify-between transition-all ${kindStyles[cell.kind]} ${
                      isSelected ? 'ring-2 ring-[#4F46E5]' : ''
                    }`}
                  >
                    <span className="text-xs font-bold">{cell.day}</span>
                    {cell.items.length > 0 && (
                      <span className="text-[10px] font-semibold truncate">{cell.items.length} lec</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Date Breakdown */}
          <div className="card-surface p-5 space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase text-[#4F46E5]">Day Breakdown</p>
              <h2 className="text-lg font-bold">{formatDateDisplay(selectedDate)}</h2>
            </div>

            {selectedDayItems.length === 0 ? (
              <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
                No recorded lectures on this date.
              </p>
            ) : (
              <div className="space-y-3">
                {selectedDayItems.map((rec) => (
                  <div key={rec.id} className="p-3.5 rounded-xl elevated-surface space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#4F46E5]">{rec.session?.subject?.code}</span>
                      <StatusBadge status={rec.status} />
                    </div>
                    <p className="text-sm font-semibold">{rec.session?.subject?.name}</p>
                    <p className="text-xs text-[#64748B]">
                      {formatTime12h(rec.session?.time_slot?.start_time)} – {formatTime12h(rec.session?.time_slot?.end_time)}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setCorrRecord(rec);
                        setRequestedStatus(rec.status === 'present' ? 'late' : 'present');
                      }}
                      className="text-xs font-semibold text-[#4F46E5] hover:underline inline-flex items-center gap-1"
                    >
                      <GitPullRequest className="w-3.5 h-3.5" /> Request Correction
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState title="No matching records" description="Try adjusting the subject, month, or status filters." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Teacher</th>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Correction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {filtered.map((rec) => (
                  <tr key={rec.id}>
                    <td className="px-5 py-3 font-medium">{formatDateDisplay(rec.session?.session_date ?? '')}</td>
                    <td className="px-5 py-3">
                      <span className="font-mono text-xs font-semibold mr-1.5">{rec.session?.subject?.code}</span>
                      {rec.session?.subject?.name}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{rec.session?.teacher?.profile?.full_name}</td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{formatTime12h(rec.session?.time_slot?.start_time)}</td>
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
                        <GitPullRequest className="w-3.5 h-3.5" /> Request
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
            <select value={requestedStatus} onChange={(e) => setRequestedStatus(e.target.value as AttendanceStatus)} className="input-field">
              {(['present', 'late', 'approved_leave', 'absent'] as const)
                .filter((st) => st !== corrRecord?.status)
                .map((st) => (
                  <option key={st} value={st}>
                    {st.replace('_', ' ')}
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
              placeholder="Explain why this attendance record should be reviewed..."
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Supporting Document Link (Optional)</label>
            <input
              type="url"
              value={evidenceUrl}
              onChange={(e) => setEvidenceUrl(e.target.value)}
              placeholder="https://... (optional medical/event approval link)"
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
        <h1 className="font-display text-2xl font-bold">My Correction Requests</h1>
        <p className="text-sm text-[#64748B]">Track approval status (Pending, Under Review, Approved, Rejected).</p>
      </div>
      {loading ? (
        <TableSkeleton rows={4} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No correction requests"
          description="Submit a correction request from Attendance History whenever an attendance mark needs review."
        />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Subject &amp; Date</th>
                  <th className="px-5 py-3">Change</th>
                  <th className="px-5 py-3">Reason</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Review Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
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
        </div>
      )}
    </div>
  );
}
