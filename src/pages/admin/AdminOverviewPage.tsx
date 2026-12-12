import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  GitPullRequest,
  GraduationCap,
  Layers,
  Settings,
  UserCheck,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { CardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { calculateAttendancePercentage, getTodayInKolkata } from '../../utils/attendance';
import type { ActivityLog } from '../../types/database';

interface AdminStats {
  totalStudents: number;
  pendingStudents: number;
  totalTeachers: number;
  pendingTeachersAndInvites: number;
  activeCourses: number;
  totalSubjects: number;
  todaySessions: number;
  todayAttendancePct: number;
  pendingCorrections: number;
}

export function AdminOverviewPage() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const today = getTodayInKolkata();
      const [
        stAll,
        stPend,
        tAll,
        tPend,
        invPend,
        coursesRes,
        subRes,
        sessRes,
        todayRecRes,
        corrRes,
        logsRes,
      ] = await Promise.all([
        supabase.from('students').select('id', { count: 'exact', head: true }),
        supabase.from('students').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending'),
        supabase.from('teachers').select('id', { count: 'exact', head: true }),
        supabase.from('teachers').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
        supabase.from('teacher_invitations').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase.from('courses').select('id', { count: 'exact', head: true }),
        supabase.from('subjects').select('id', { count: 'exact', head: true }),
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
          .from('activity_logs')
          .select('*, actor:profiles(full_name, email)')
          .order('created_at', { ascending: false })
          .limit(8),
      ]);

      const todayMarks = (todayRecRes.data as Array<{ status: string }> | null) ?? [];
      const attendedToday = todayMarks.filter((r) => r.status === 'present' || r.status === 'late' || r.status === 'approved_leave').length;

      setStats({
        totalStudents: stAll.count ?? 0,
        pendingStudents: stPend.count ?? 0,
        totalTeachers: tAll.count ?? 0,
        pendingTeachersAndInvites: (tPend.count ?? 0) + (invPend.count ?? 0),
        activeCourses: coursesRes.count ?? 0,
        totalSubjects: subRes.count ?? 0,
        todaySessions: (sessRes.data ?? []).length,
        todayAttendancePct: calculateAttendancePercentage(attendedToday, todayMarks.length),
        pendingCorrections: corrRes.count ?? 0,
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
      </div>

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
