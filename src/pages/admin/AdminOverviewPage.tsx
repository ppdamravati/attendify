import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  ClipboardCheck,
  GitPullRequest,
  GraduationCap,
  Settings,
  UserCheck,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { CardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { getTodayInKolkata } from '../../utils/attendance';
import type { ActivityLog } from '../../types/database';

interface AdminStats {
  totalStudents: number;
  pendingStudents: number;
  totalTeachers: number;
  pendingTeachers: number;
  departments: number;
  subjects: number;
  todaySessions: number;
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
        deptRes,
        subRes,
        sessRes,
        corrRes,
        logsRes,
      ] = await Promise.all([
        supabase.from('students').select('id', { count: 'exact', head: true }),
        supabase.from('students').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending'),
        supabase.from('teachers').select('id', { count: 'exact', head: true }),
        supabase.from('teachers').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
        supabase.from('departments').select('id', { count: 'exact', head: true }),
        supabase.from('subjects').select('id', { count: 'exact', head: true }),
        supabase.from('attendance_sessions').select('id', { count: 'exact', head: true }).eq('session_date', today),
        supabase.from('attendance_corrections').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
        supabase
          .from('activity_logs')
          .select('*, actor:profiles(full_name, email)')
          .order('created_at', { ascending: false })
          .limit(8),
      ]);

      setStats({
        totalStudents: stAll.count ?? 0,
        pendingStudents: stPend.count ?? 0,
        totalTeachers: tAll.count ?? 0,
        pendingTeachers: tPend.count ?? 0,
        departments: deptRes.count ?? 0,
        subjects: subRes.count ?? 0,
        todaySessions: sessRes.count ?? 0,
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
          <h1 className="text-2xl font-bold text-[#0F172A] dark:text-white">Institution Overview</h1>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Centralized administration, approvals, academic setup, and attendance compliance.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link to="/admin/reports" className="btn-secondary">
            View Reports
          </Link>
          <Link to="/admin/settings" className="btn-primary">
            <Settings className="w-4 h-4" />
            Institution Settings
          </Link>
        </div>
      </div>

      {/* Action Alerts */}
      {(stats.pendingTeachers > 0 || stats.pendingStudents > 0 || stats.pendingCorrections > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {stats.pendingTeachers > 0 && (
            <Link
              to="/admin/teachers"
              className="card-surface p-4 border-l-4 border-l-[#F59E0B] flex items-center justify-between hover:shadow-card transition-shadow"
            >
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-[#F59E0B]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingTeachers} Pending Teacher(s)</p>
                  <p className="text-xs text-[#64748B]">Review and approve faculty accounts</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
          {stats.pendingStudents > 0 && (
            <Link
              to="/admin/students"
              className="card-surface p-4 border-l-4 border-l-[#4F46E5] flex items-center justify-between hover:shadow-card transition-shadow"
            >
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
            <Link
              to="/admin/corrections"
              className="card-surface p-4 border-l-4 border-l-[#EF4444] flex items-center justify-between hover:shadow-card transition-shadow"
            >
              <div className="flex items-center gap-3">
                <GitPullRequest className="w-5 h-5 text-[#EF4444]" />
                <div>
                  <p className="text-sm font-semibold">{stats.pendingCorrections} Correction Request(s)</p>
                  <p className="text-xs text-[#64748B]">Approve or reject changes</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B]" />
            </Link>
          )}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-[#64748B] text-xs font-semibold uppercase">
            <span>Total Students</span>
            <GraduationCap className="w-4 h-4 text-[#4F46E5]" />
          </div>
          <p className="mt-2 text-3xl font-bold">{stats.totalStudents}</p>
          <p className="mt-1 text-xs text-[#64748B]">{stats.pendingStudents} awaiting verification</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-[#64748B] text-xs font-semibold uppercase">
            <span>Total Teachers</span>
            <UserCheck className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 text-3xl font-bold">{stats.totalTeachers}</p>
          <p className="mt-1 text-xs text-[#64748B]">{stats.pendingTeachers} pending approval</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-[#64748B] text-xs font-semibold uppercase">
            <span>Departments &amp; Subjects</span>
            <Building2 className="w-4 h-4 text-[#6366F1]" />
          </div>
          <p className="mt-2 text-3xl font-bold">{stats.subjects}</p>
          <p className="mt-1 text-xs text-[#64748B]">Across {stats.departments} department(s)</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-[#64748B] text-xs font-semibold uppercase">
            <span>Sessions Today</span>
            <ClipboardCheck className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <p className="mt-2 text-3xl font-bold">{stats.todaySessions}</p>
          <p className="mt-1 text-xs text-[#64748B]">Recorded on {getTodayInKolkata()}</p>
        </div>
      </div>

      {/* Recent Activity Logs */}
      <div className="card-surface overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent Institutional Activity</h2>
          <Link to="/admin/logs" className="text-xs font-semibold text-[#4F46E5] hover:underline">
            View All Logs
          </Link>
        </div>
        {logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#64748B]">No activity logs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-6 py-3">Action</th>
                  <th className="px-6 py-3">Actor</th>
                  <th className="px-6 py-3">Role</th>
                  <th className="px-6 py-3">Entity</th>
                  <th className="px-6 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-6 py-3 font-medium">{log.action}</td>
                    <td className="px-6 py-3 text-[#64748B]">{log.actor?.full_name ?? 'System'}</td>
                    <td className="px-6 py-3">
                      <StatusBadge status={log.actor_role} />
                    </td>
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
