import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarClock,
  ClipboardCheck,
  FileCheck2,
  GitPullRequest,
  GraduationCap,
  IndianRupee,
  Layers,
  Settings,
  UserCheck,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { CardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  calculateAttendancePercentage,
  getCurrentDayOfWeekInKolkata,
  getTodayInKolkata,
} from '../../utils/attendance';
import type { ActivityLog } from '../../types/database';

interface AdminStats {
  totalStudents: number;
  pendingStudents: number;
  totalTeachers: number;
  pendingTeachersAndInvites: number;
  activeDepartments: number;
  activeCourses: number;
  activeClasses: number;
  totalSubjects: number;
  todaySessions: number;
  pendingTodaySubmissions: number;
  todayAttendancePct: number;
  pendingCorrections: number;
  pendingLeaves: number;
  totalAssessedFines: number;
}

export function AdminOverviewPage() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [trendData, setTrendData] = useState<Array<{ day: string; rate: number }>>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const today = getTodayInKolkata();
      const dow = getCurrentDayOfWeekInKolkata();
      const [
        stAll,
        stPend,
        tAll,
        tPend,
        invPend,
        deptRes,
        coursesRes,
        divRes,
        subRes,
        ttTodayRes,
        sessRes,
        todayRecRes,
        corrRes,
        leavesRes,
        finesRes,
        recentRecRes,
        logsRes,
      ] = await Promise.all([
        supabase.from('students').select('id', { count: 'exact', head: true }),
        supabase.from('students').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending'),
        supabase.from('teachers').select('id', { count: 'exact', head: true }),
        supabase.from('teachers').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
        supabase.from('teacher_invitations').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase.from('departments').select('id', { count: 'exact', head: true }),
        supabase.from('courses').select('id', { count: 'exact', head: true }),
        supabase.from('divisions').select('id', { count: 'exact', head: true }),
        supabase.from('subjects').select('id', { count: 'exact', head: true }),
        supabase.from('timetable_entries').select('id', { count: 'exact', head: true }).eq('day_of_week', dow).neq('status', 'cancelled'),
        supabase.from('attendance_sessions').select('id').eq('session_date', today),
        supabase
          .from('attendance_records')
          .select('status, session:attendance_sessions!inner(session_date)')
          .eq('session.session_date', today),
        supabase
          .from('attendance_corrections')
          .select('id', { count: 'exact', head: true })
          .in('approval_status', ['pending', 'under_review']),
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .in('status', ['pending', 'under_review']),
        supabase.from('fine_assessments').select('assessed_amount, waived_amount, status'),
        supabase
          .from('attendance_records')
          .select('status, session:attendance_sessions!inner(session_date)')
          .order('marked_at', { ascending: false })
          .limit(300),
        supabase
          .from('activity_logs')
          .select('*, actor:profiles(full_name, email)')
          .order('created_at', { ascending: false })
          .limit(8),
      ]);

      const todayMarks = (todayRecRes.data as Array<{ status: string }> | null) ?? [];
      const attendedToday = todayMarks.filter((r) => r.status === 'present' || r.status === 'late' || r.status === 'approved_leave').length;
      const conductedToday = (sessRes.data ?? []).length;
      const scheduledToday = ttTodayRes.count ?? 0;

      const fineRows = (finesRes.data as Array<{ assessed_amount: number; waived_amount: number; status: string }> | null) ?? [];
      const totalAssessedFines = fineRows
        .filter((f) => f.status !== 'disputed' && f.status !== 'estimated' && f.status !== 'rejected')
        .reduce((sum, f) => sum + Math.max(0, Number(f.assessed_amount) - Number(f.waived_amount)), 0);

      // Compute recent 10-day institutional trend
      const byDay = new Map<string, { attended: number; total: number }>();
      ((recentRecRes.data as Array<{ status: string; session: { session_date: string } | null }> | null) ?? []).forEach((r) => {
        const dt = r.session?.session_date;
        if (!dt) return;
        const cur = byDay.get(dt) ?? { attended: 0, total: 0 };
        cur.total += 1;
        if (r.status === 'present' || r.status === 'late' || r.status === 'approved_leave') cur.attended += 1;
        byDay.set(dt, cur);
      });
      setTrendData(
        [...byDay.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-10)
          .map(([dt, v]) => ({ day: dt.slice(5), rate: calculateAttendancePercentage(v.attended, v.total) }))
      );

      setStats({
        totalStudents: stAll.count ?? 0,
        pendingStudents: stPend.count ?? 0,
        totalTeachers: tAll.count ?? 0,
        pendingTeachersAndInvites: (tPend.count ?? 0) + (invPend.count ?? 0),
        activeDepartments: deptRes.count ?? 0,
        activeCourses: coursesRes.count ?? 0,
        activeClasses: divRes.count ?? 0,
        totalSubjects: subRes.count ?? 0,
        todaySessions: conductedToday,
        pendingTodaySubmissions: Math.max(0, scheduledToday - conductedToday),
        todayAttendancePct: calculateAttendancePercentage(attendedToday, todayMarks.length),
        pendingCorrections: corrRes.count ?? 0,
        pendingLeaves: leavesRes.count ?? 0,
        totalAssessedFines,
      });

      if (logsRes.data) setLogs(logsRes.data as ActivityLog[]);
      setLoading(false);
    };

    void load();
  }, []);

  if (loading || !stats) {
    return (
      <div className="space-y-6">
        <CardSkeleton count={4} />
        <TableSkeleton rows={5} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">Institution Control Center</h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Governance, faculty invitations, enrollment verification, and compliance telemetry.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link to="/admin/reports" className="btn-secondary">Reports</Link>
          <Link to="/admin/settings" className="btn-primary">
            <Settings className="w-4 h-4" /> Institution Settings
          </Link>
        </div>
      </div>

      {/* Action Alerts */}
      {(stats.pendingTeachersAndInvites > 0 || stats.pendingStudents > 0 || stats.pendingCorrections > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {stats.pendingTeachersAndInvites > 0 && (
            <Link to="/admin/teachers" className="card-surface p-4 border-l-4 border-l-[#D97706] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-[#D97706]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingTeachersAndInvites} Teacher Approval/Invite(s)</p>
                  <p className="text-xs text-[#64748B]">Review pending faculty onboarding</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
          {stats.pendingStudents > 0 && (
            <Link to="/admin/students" className="card-surface p-4 border-l-4 border-l-[#4F46E5] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <GraduationCap className="w-5 h-5 text-[#4F46E5]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingStudents} Unverified Student(s)</p>
                  <p className="text-xs text-[#64748B]">Verify enrollment records</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
          {stats.pendingCorrections > 0 && (
            <Link to="/admin/corrections" className="card-surface p-4 border-l-4 border-l-[#DC2626] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <GitPullRequest className="w-5 h-5 text-[#DC2626]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingCorrections} Correction Request(s)</p>
                  <p className="text-xs text-[#64748B]">Review audited attendance requests</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
        </div>
      )}

      {/* 8 Institutional KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-metrics">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Total Students</span>
            <GraduationCap className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.totalStudents}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Total Teachers</span>
            <UserCheck className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.totalTeachers}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Active Courses</span>
            <Layers className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.activeCourses}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Total Subjects</span>
            <BookOpen className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.totalSubjects}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Conducted Today</span>
            <ClipboardCheck className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.todaySessions}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Today&apos;s Attendance</span>
            <Activity className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#059669]">
            {stats.todaySessions > 0 ? `${stats.todayAttendancePct}%` : '--'}
          </p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Invites/Approvals</span>
            <AlertTriangle className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#D97706]">{stats.pendingTeachersAndInvites}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Corrections</span>
            <GitPullRequest className="w-4 h-4 text-[#DC2626]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#DC2626]">{stats.pendingCorrections}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Active Departments</span>
            <Building2 className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.activeDepartments}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Active Classes</span>
            <Layers className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-2xl font-bold">{stats.activeClasses}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Submissions</span>
            <CalendarClock className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#D97706]">{stats.pendingTodaySubmissions}</p>
        </div>

        <Link to="/admin/leaves" className="card-surface p-5 hover:border-[#4F46E5] transition-colors">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Pending Leaves</span>
            <FileCheck2 className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#D97706]">{stats.pendingLeaves}</p>
        </Link>

        <Link to="/admin/fines" className="card-surface p-5 hover:border-[#4F46E5] transition-colors sm:col-span-2 lg:col-span-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-[#64748B]">
            <span>Officially Assessed Net Fines</span>
            <IndianRupee className="w-4 h-4 text-[#059669]" />
          </div>
          <p className="mt-1 text-2xl font-bold">&#8377;{stats.totalAssessedFines.toFixed(0)}</p>
        </Link>
      </div>

      {trendData.length > 0 && (
        <div className="card-surface p-5">
          <h2 className="font-semibold text-sm mb-3">Institutional Attendance Performance Trend (%)</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="rate" fill="#4F46E5" radius={[6, 6, 0, 0]} name="Daily Rate %" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Recent Activity */}
      <div className="card-surface overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent Institutional Activity</h2>
          <Link to="/admin/logs" className="text-xs font-semibold text-[#4F46E5] hover:underline">View All Logs</Link>
        </div>
        {logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#64748B]">No activity logs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-6 py-3">Action</th>
                  <th className="px-6 py-3">Actor</th>
                  <th className="px-6 py-3">Role</th>
                  <th className="px-6 py-3">Entity</th>
                  <th className="px-6 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-6 py-3 font-medium font-mono text-xs">{log.action}</td>
                    <td className="px-6 py-3 text-[#64748B]">{log.actor?.full_name ?? 'System'}</td>
                    <td className="px-6 py-3"><StatusBadge status={log.actor_role} /></td>
                    <td className="px-6 py-3 text-[#64748B]">{log.entity_type}</td>
                    <td className="px-6 py-3 text-xs text-[#64748B]">
                      {new Date(log.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
