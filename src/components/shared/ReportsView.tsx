import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Download, FileSpreadsheet, Printer, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { StatusBadge } from '../ui/StatusBadge';
import { TableSkeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import { calculateAttendancePercentage, calculateEffectiveAttended } from '../../utils/attendance';
import { exportToCsv, exportToExcel, exportToPdf } from '../../utils/export';
import type { AttendanceRecord, Department, Subject } from '../../types/database';

type ReportTab = 'student_summary' | 'subject_summary' | 'shortage' | 'eligibility' | 'session_log';

export function ReportsView({ role }: { role: 'teacher' | 'admin' }) {
  const { teacher, settings } = useAuth();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<ReportTab>('student_summary');
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortCol, setSortCol] = useState<number>(0);
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const minThreshold = settings?.min_attendance_percentage ?? 75;
  const latePolicy = settings?.late_policy ?? 'count_as_present';
  const leavePolicy = settings?.approved_leave_policy ?? 'count_as_present';

  const load = useCallback(async () => {
    setLoading(true);
    const [deptRes, subRes] = await Promise.all([
      supabase.from('departments').select('*').order('name'),
      supabase.from('subjects').select('*').order('code'),
    ]);
    if (deptRes.data) setDepartments(deptRes.data as Department[]);
    if (subRes.data) setSubjects(subRes.data as Subject[]);

    const query = supabase
      .from('attendance_records')
      .select(
        '*, student:students(id, full_name, roll_number, prn_number, division:divisions(name)), session:attendance_sessions(id, session_date, lecture_type, teacher_id, subject_id, subject:subjects(id, code, name, department_id), teacher:teachers(profile:profiles!teachers_profile_id_fkey(full_name)), division:divisions(name))'
      )
      .order('marked_at', { ascending: false });

    const { data } = await query;
    let typed = (data as AttendanceRecord[] | null) ?? [];
    if (role === 'teacher' && teacher) {
      typed = typed.filter((r) => r.session?.teacher_id === teacher.id);
    }
    setRecords(typed);
    setLoading(false);
  }, [role, teacher]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      const d = r.session?.session_date ?? '';
      if (departmentFilter !== 'all' && r.session?.subject?.department_id !== departmentFilter) return false;
      if (subjectFilter !== 'all' && r.session?.subject_id !== subjectFilter) return false;
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      if (q) {
        const hit =
          r.student?.full_name.toLowerCase().includes(q) ||
          r.student?.roll_number.toLowerCase().includes(q) ||
          r.session?.subject?.code.toLowerCase().includes(q) ||
          r.session?.subject?.name.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [records, departmentFilter, subjectFilter, dateFrom, dateTo, search]);

  const studentRows = useMemo(() => {
    const map = new Map<
      string,
      { roll: string; name: string; division: string; present: number; late: number; leave: number; absent: number; total: number }
    >();
    filteredRecords.forEach((r) => {
      if (!r.student) return;
      const cur = map.get(r.student.id) ?? {
        roll: r.student.roll_number,
        name: r.student.full_name,
        division: r.student.division?.name ?? '--',
        present: 0,
        late: 0,
        leave: 0,
        absent: 0,
        total: 0,
      };
      if (r.status === 'approved_leave' && leavePolicy === 'exclude_from_total') {
        cur.leave += 1;
      } else {
        cur.total += 1;
        if (r.status === 'present') cur.present += 1;
        else if (r.status === 'late') cur.late += 1;
        else if (r.status === 'approved_leave') cur.leave += 1;
        else cur.absent += 1;
      }
      map.set(r.student.id, cur);
    });
    return [...map.values()].map((row) => {
      const effective = calculateEffectiveAttended(row.present, row.late, latePolicy, row.leave, leavePolicy);
      const pct = calculateAttendancePercentage(effective, row.total);
      return { ...row, effective, pct };
    });
  }, [filteredRecords, latePolicy, leavePolicy]);

  const subjectRows = useMemo(() => {
    const map = new Map<
      string,
      { code: string; name: string; present: number; late: number; leave: number; absent: number; total: number }
    >();
    filteredRecords.forEach((r) => {
      const sub = r.session?.subject;
      if (!sub) return;
      const cur = map.get(sub.id) ?? { code: sub.code, name: sub.name, present: 0, late: 0, leave: 0, absent: 0, total: 0 };
      if (r.status === 'approved_leave' && leavePolicy === 'exclude_from_total') {
        cur.leave += 1;
      } else {
        cur.total += 1;
        if (r.status === 'present') cur.present += 1;
        else if (r.status === 'late') cur.late += 1;
        else if (r.status === 'approved_leave') cur.leave += 1;
        else cur.absent += 1;
      }
      map.set(sub.id, cur);
    });
    return [...map.values()].map((row) => {
      const effective = calculateEffectiveAttended(row.present, row.late, latePolicy, row.leave, leavePolicy);
      return { ...row, pct: calculateAttendancePercentage(effective, row.total) };
    });
  }, [filteredRecords, latePolicy, leavePolicy]);

  const shortageRows = useMemo(
    () => studentRows.filter((r) => r.total > 0 && r.pct < minThreshold),
    [studentRows, minThreshold]
  );

  const activeData = useMemo(() => {
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    if (activeTab === 'student_summary') {
      headers = ['Roll No', 'Student Name', 'Division', 'Total', 'Present', 'Late', 'Absent', 'Percentage'];
      rows = studentRows.map((r) => [r.roll, r.name, r.division, r.total, r.present, r.late, r.absent, `${r.pct}%`]);
    } else if (activeTab === 'shortage') {
      headers = ['Roll No', 'Student Name', 'Division', 'Attended', 'Total', 'Percentage', 'Deficit'];
      rows = shortageRows.map((r) => [
        r.roll,
        r.name,
        r.division,
        r.effective,
        r.total,
        `${r.pct}%`,
        `${Math.max(0, Math.round((minThreshold - r.pct) * 100) / 100)}%`,
      ]);
    } else if (activeTab === 'eligibility') {
      headers = ['Roll No', 'Student Name', 'Division', 'Attended / Total', 'Overall %', 'Required %', 'Provisional Status'];
      rows = studentRows.map((r) => [
        r.roll,
        r.name,
        r.division,
        `${r.effective} / ${r.total}`,
        `${r.pct}%`,
        `${minThreshold}%`,
        r.total === 0 || r.pct >= minThreshold ? 'PROVISIONALLY ELIGIBLE' : 'BELOW THRESHOLD',
      ]);
    } else if (activeTab === 'subject_summary') {
      headers = ['Subject Code', 'Subject Name', 'Total Marks', 'Present', 'Late', 'Absent', 'Attendance %'];
      rows = subjectRows.map((r) => [r.code, r.name, r.total, r.present, r.late, r.absent, `${r.pct}%`]);
    } else {
      headers = ['Date', 'Subject', 'Teacher', 'Student', 'Roll', 'Status'];
      rows = filteredRecords.map((r) => [
        r.session?.session_date ?? '',
        `${r.session?.subject?.code ?? ''} ${r.session?.subject?.name ?? ''}`,
        r.session?.teacher?.profile?.full_name ?? '',
        r.student?.full_name ?? '',
        r.student?.roll_number ?? '',
        r.status.toUpperCase(),
      ]);
    }

    const sortedRows = [...rows].sort((a, b) => {
      const av = String(a[sortCol] ?? '');
      const bv = String(b[sortCol] ?? '');
      const cmp = av.localeCompare(bv, undefined, { numeric: true });
      return sortAsc ? cmp : -cmp;
    });

    return { headers, rows: sortedRows };
  }, [activeTab, studentRows, shortageRows, subjectRows, filteredRecords, minThreshold, sortCol, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(activeData.rows.length / pageSize));
  const pagedRows = activeData.rows.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">
            {role === 'admin' ? 'Institutional Attendance Reports' : 'Teacher Student Reports'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            {settings?.report_header_text || settings?.institution_name || 'Attendify'} &middot; Threshold {minThreshold}%
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => exportToCsv(`attendify-${activeTab}`, activeData.headers, activeData.rows)}
            className="btn-secondary"
          >
            <FileSpreadsheet className="w-4 h-4" /> CSV
          </button>
          <button
            type="button"
            onClick={() =>
              exportToExcel(
                activeTab.replace('_', ' '),
                `attendify-${activeTab}`,
                activeData.headers,
                activeData.rows
              )
            }
            className="btn-secondary"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#059669]" /> Excel
          </button>
          <button
            type="button"
            onClick={() =>
              exportToPdf(
                `${settings?.report_header_text || settings?.institution_name || 'Attendify'} — ${activeTab.replace('_', ' ').toUpperCase()}`,
                `Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} | Threshold: ${minThreshold}%${settings?.report_footer_text ? ` | ${settings.report_footer_text}` : ''}`,
                `attendify-${activeTab}`,
                activeData.headers,
                activeData.rows.map((r) => r.map((c) => String(c)))
              )
            }
            className="btn-secondary"
          >
            <Download className="w-4 h-4" /> PDF
          </button>
          <button type="button" onClick={() => window.print()} className="btn-primary">
            <Printer className="w-4 h-4" /> Print
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print flex flex-wrap gap-2">
        {(
          [
            { id: 'student_summary', label: 'Student-wise Attendance' },
            { id: 'subject_summary', label: 'Subject-wise Attendance' },
            { id: 'shortage', label: `Below ${minThreshold}% (Defaulters)` },
            { id: 'eligibility', label: 'Exam Eligibility' },
            { id: 'session_log', label: 'Daily / Session Records' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id);
              setSortCol(0);
              setPage(1);
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              activeTab === tab.id
                ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                : 'bg-white dark:bg-[#18181B] border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="no-print card-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-3.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search student or subject..."
            className="input-field pl-9"
          />
        </div>
        {role === 'admin' && (
          <select value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)} className="input-field">
            <option value="all">All Departments</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
        <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} className="input-field">
          <option value="all">All Subjects</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
        </select>
        <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="input-field" aria-label="From date" />
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="input-field" aria-label="To date" />
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : activeData.rows.length === 0 ? (
        <EmptyState title="No report data" description="No attendance records match your active filters." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  {activeData.headers.map((h, colIdx) => (
                    <th key={h} className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (sortCol === colIdx) setSortAsc((s) => !s);
                          else {
                            setSortCol(colIdx);
                            setSortAsc(true);
                          }
                        }}
                        className="inline-flex items-center gap-1 hover:text-[#0F172A] dark:hover:text-white"
                      >
                        {h}
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] tabular-metrics">
                {pagedRows.map((row, idx) => (
                  <tr key={idx}>
                    {row.map((cell, cIdx) => {
                      const str = String(cell);
                      const isStatus = ['PRESENT', 'ABSENT', 'LATE', 'APPROVED_LEAVE'].includes(str);
                      return (
                        <td key={cIdx} className="px-5 py-3 text-xs sm:text-sm">
                          {isStatus ? <StatusBadge status={str} /> : str}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="no-print px-5 py-3 border-t border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between text-xs text-[#64748B]">
            <span>
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, activeData.rows.length)} of {activeData.rows.length}
            </span>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="btn-secondary px-3 py-1 min-h-[34px] text-xs">Previous</button>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="btn-secondary px-3 py-1 min-h-[34px] text-xs">Next</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
