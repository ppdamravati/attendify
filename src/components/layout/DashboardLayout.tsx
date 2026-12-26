import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Award,
  Bell,
  BookOpen,
  Building2,
  Calculator,
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CreditCard,
  DatabaseBackup,
  Download,
  FileBarChart2,
  FileCheck2,
  GitPullRequest,
  GraduationCap,
  History,
  Home,
  Layers,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  QrCode,
  Radio,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Sun,
  TrendingUp,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { prefetchRouteChunk } from '../../lib/prefetch';
import { triggerNativeHaptic } from '../../lib/native';
import { apiRequest } from '../../utils/apiClient';
import { BrandLogo } from '../ui/BrandLogo';
import { ConnectivityBanner, usePwaInstall } from '../ui/ConnectivityBanner';
import { CommandPalette } from '../shared/CommandPalette';
import type { UserRole } from '../../types/database';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
}

const TEACHER_NAV: NavItem[] = [
  { label: 'Overview', to: '/teacher/dashboard', icon: LayoutDashboard, end: true },
  { label: 'Take Attendance', to: '/teacher/take-attendance', icon: ClipboardCheck },
  { label: 'QR Attendance', to: '/teacher/qr-attendance', icon: QrCode },
  { label: 'Class Analytics', to: '/teacher/analytics', icon: Activity },
  { label: 'My Subjects', to: '/teacher/subjects', icon: BookOpen },
  { label: 'My Classes', to: '/teacher/classes', icon: Users },
  { label: 'Schedule', to: '/teacher/timetable', icon: CalendarDays },
  { label: 'History', to: '/teacher/history', icon: History },
  { label: 'Leave Requests', to: '/teacher/leaves', icon: FileCheck2 },
  { label: 'Corrections', to: '/teacher/corrections', icon: GitPullRequest },
  { label: 'Reports', to: '/teacher/reports', icon: FileBarChart2 },
  { label: 'Notifications', to: '/teacher/notifications', icon: Bell },
  { label: 'Profile', to: '/teacher/profile', icon: User },
  { label: 'Settings', to: '/teacher/settings', icon: Settings },
];

const STUDENT_NAV: NavItem[] = [
  { label: 'Overview', to: '/student/dashboard', icon: LayoutDashboard, end: true },
  { label: 'Subjects', to: '/student/subjects', icon: BookOpen },
  { label: 'History', to: '/student/history', icon: History },
  { label: 'Timetable', to: '/student/timetable', icon: CalendarDays },
  { label: 'Calculator', to: '/student/calculator', icon: Calculator },
  { label: 'Recovery Plan', to: '/student/recovery', icon: TrendingUp },
  { label: 'Exam Eligibility', to: '/student/eligibility', icon: Award },
  { label: 'Fines & Dues', to: '/student/fines', icon: CreditCard },
  { label: 'Leave Requests', to: '/student/leaves', icon: FileCheck2 },
  { label: 'QR Check-In', to: '/student/qr-checkin', icon: QrCode },
  { label: 'Corrections', to: '/student/corrections', icon: GitPullRequest },
  { label: 'Notifications', to: '/student/notifications', icon: Bell },
  { label: 'Profile', to: '/student/profile', icon: User },
  { label: 'Settings', to: '/student/settings', icon: Settings },
];

const ADMIN_NAV: NavItem[] = [
  { label: 'Overview', to: '/admin/dashboard', icon: LayoutDashboard, end: true },
  { label: 'Live User Activity', to: '/admin/live-activity', icon: Radio },
  { label: 'System Health', to: '/admin/system-health', icon: Activity },
  { label: 'Android Releases', to: '/admin/releases', icon: Smartphone },
  { label: 'Security Center', to: '/admin/security-center', icon: ShieldCheck },
  { label: 'Email Studio & Quota', to: '/admin/email-center', icon: Megaphone },
  { label: 'Pending Registrations', to: '/admin/registrations', icon: UserCheck },
  { label: 'Manage Students', to: '/admin/students', icon: GraduationCap },
  { label: 'Manage Teachers', to: '/admin/teachers', icon: UserCheck },
  { label: 'Departments', to: '/admin/departments', icon: Building2 },
  { label: 'Courses', to: '/admin/courses', icon: BookOpen },
  { label: 'Academic Years', to: '/admin/academic-years', icon: Calendar },
  { label: 'Semesters', to: '/admin/semesters', icon: Layers },
  { label: 'Divisions & Batches', to: '/admin/divisions', icon: Users },
  { label: 'Subjects', to: '/admin/subjects', icon: ClipboardCheck },
  { label: 'Allocations', to: '/admin/allocations', icon: ShieldCheck },
  { label: 'Time Slots', to: '/admin/time-slots', icon: Clock },
  { label: 'Timetable', to: '/admin/timetable', icon: CalendarDays },
  { label: 'Academic Calendar', to: '/admin/calendar', icon: Calendar },
  { label: 'Fine Management', to: '/admin/fines', icon: CreditCard },
  { label: 'Leave Requests', to: '/admin/leaves', icon: FileCheck2 },
  { label: 'Announcements', to: '/admin/announcements', icon: Megaphone },
  { label: 'HOD & Parent Portals', to: '/admin/portals', icon: Users },
  { label: 'Reports', to: '/admin/reports', icon: FileBarChart2 },
  { label: 'Corrections', to: '/admin/corrections', icon: GitPullRequest },
  { label: 'Backups & Data', to: '/admin/backups', icon: DatabaseBackup },
  { label: 'Activity Logs', to: '/admin/logs', icon: ScrollText },
  { label: 'Settings', to: '/admin/settings', icon: Settings },
];

const HOD_NAV: NavItem[] = [
  { label: 'Department Overview', to: '/hod/dashboard', icon: LayoutDashboard, end: true },
  { label: 'Corrections & Leaves', to: '/hod/reviews', icon: GitPullRequest },
  { label: 'Department Reports', to: '/hod/reports', icon: FileBarChart2 },
  { label: 'Announcements', to: '/hod/announcements', icon: Megaphone },
  { label: 'Notifications', to: '/hod/notifications', icon: Bell },
  { label: 'Profile', to: '/hod/profile', icon: User },
  { label: 'Settings', to: '/hod/settings', icon: Settings },
];

const PARENT_NAV: NavItem[] = [
  { label: 'Student Summary', to: '/parent/dashboard', icon: LayoutDashboard, end: true },
  { label: 'Fines & Leaves', to: '/parent/fines-leaves', icon: CreditCard },
  { label: 'Notifications', to: '/parent/notifications', icon: Bell },
  { label: 'Profile', to: '/parent/profile', icon: User },
  { label: 'Settings', to: '/parent/settings', icon: Settings },
];

const STUDENT_BOTTOM_NAV: Array<NavItem & { prominent?: boolean }> = [
  { label: 'Home', to: '/student/dashboard', icon: Home, end: true },
  { label: 'History', to: '/student/history', icon: History },
  { label: 'QR Scan', to: '/student/qr-checkin', icon: QrCode, prominent: true },
  { label: 'Timetable', to: '/student/timetable', icon: CalendarDays },
  { label: 'Profile', to: '/student/profile', icon: User },
];

const TEACHER_BOTTOM_NAV: Array<NavItem & { prominent?: boolean }> = [
  { label: 'Home', to: '/teacher/dashboard', icon: Home, end: true },
  { label: 'Attendance', to: '/teacher/take-attendance', icon: ClipboardCheck, prominent: true },
  { label: 'Schedule', to: '/teacher/timetable', icon: CalendarDays },
  { label: 'Reports', to: '/teacher/reports', icon: FileBarChart2 },
  { label: 'Profile', to: '/teacher/profile', icon: User },
];

const ADMIN_BOTTOM_NAV: NavItem[] = [
  { label: 'Home', to: '/admin/dashboard', icon: Home, end: true },
  { label: 'Students', to: '/admin/students', icon: GraduationCap },
  { label: 'Fines', to: '/admin/fines', icon: CreditCard },
  { label: 'Reports', to: '/admin/reports', icon: FileBarChart2 },
  { label: 'Settings', to: '/admin/settings', icon: Settings },
];

const HOD_BOTTOM_NAV: NavItem[] = [
  { label: 'Home', to: '/hod/dashboard', icon: Home, end: true },
  { label: 'Reviews', to: '/hod/reviews', icon: GitPullRequest },
  { label: 'Reports', to: '/hod/reports', icon: FileBarChart2 },
  { label: 'Notices', to: '/hod/announcements', icon: Megaphone },
  { label: 'Profile', to: '/hod/profile', icon: User },
];

const PARENT_BOTTOM_NAV: NavItem[] = [
  { label: 'Summary', to: '/parent/dashboard', icon: Home, end: true },
  { label: 'Fines/Leave', to: '/parent/fines-leaves', icon: CreditCard },
  { label: 'Alerts', to: '/parent/notifications', icon: Bell },
  { label: 'Profile', to: '/parent/profile', icon: User },
  { label: 'Settings', to: '/parent/settings', icon: Settings },
];

export function DashboardLayout({ role, children }: { role: UserRole; children: React.ReactNode }) {
  const { profile, user, signOut } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { canInstall, triggerInstall } = usePwaInstall();
  const navigate = useNavigate();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [recentNotifs, setRecentNotifs] = useState<Array<{
    id: string;
    title: string;
    message?: string | null;
    created_at: string;
    is_read?: boolean;
  }>>([]);

  const navItems =
    role === 'teacher'
      ? TEACHER_NAV
      : role === 'student'
      ? STUDENT_NAV
      : role === 'hod'
      ? HOD_NAV
      : role === 'parent'
      ? PARENT_NAV
      : ADMIN_NAV;

  const bottomNavItems =
    role === 'teacher'
      ? TEACHER_BOTTOM_NAV
      : role === 'student'
      ? STUDENT_BOTTOM_NAV
      : role === 'hod'
      ? HOD_BOTTOM_NAV
      : role === 'parent'
      ? PARENT_BOTTOM_NAV
      : ADMIN_BOTTOM_NAV;

  const notificationRoute =
    role === 'teacher'
      ? '/teacher/notifications'
      : role === 'student'
      ? '/student/notifications'
      : role === 'hod'
      ? '/hod/notifications'
      : role === 'parent'
      ? '/parent/notifications'
      : '/admin/corrections';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let active = true;

    const loadUnread = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const res = await apiRequest<{
        count?: number;
        items?: Array<{ id: string; title: string; message?: string | null; created_at: string; is_read?: boolean }>;
      }>('/api/dashboard/notifications/unread', { method: 'GET' });
      if (active && res.ok && res.data) {
        if (typeof res.data.count === 'number') setUnreadCount(res.data.count);
        if (Array.isArray(res.data.items)) setRecentNotifs(res.data.items);
      }
    };
    void loadUnread();

    const pollTimer = window.setInterval(() => void loadUnread(), 45_000);

    // Idle role-aware route prefetching for instant primary tab transitions without blocking initial paint
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetchTopRoutes = () => {
      if (role === 'student') {
        prefetchRouteChunk('/student/subjects');
        prefetchRouteChunk('/student/history');
      } else if (role === 'teacher') {
        prefetchRouteChunk('/teacher/take-attendance');
        prefetchRouteChunk('/teacher/analytics');
      } else if (role === 'admin') {
        prefetchRouteChunk('/admin/registrations');
        prefetchRouteChunk('/admin/students');
      }
    };
    const idleId =
      typeof w.requestIdleCallback === 'function'
        ? w.requestIdleCallback(prefetchTopRoutes, { timeout: 2500 })
        : window.setTimeout(prefetchTopRoutes, 1200);

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      if (typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    };
  }, [userId, role]);

  const handleLogout = async (forgetDevice = false) => {
    await signOut({ forgetDevice });
    navigate('/');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#09090B]">
      <ConnectivityBanner />
      <CommandPalette role={role} isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} />

      <div className="flex-1 flex">
        <aside
          className={`no-print hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B] z-30 transition-all duration-200 ${
            collapsed ? 'lg:w-20' : 'lg:w-64'
          }`}
        >
          <div className="h-16 px-4 flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#3F3F46]">
            <Link to={`/${role}/dashboard`} aria-label="Attendify Dashboard">
              <BrandLogo compact={collapsed} />
            </Link>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 dark:hover:bg-[#27272A]"
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Sidebar navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isNotif = item.label === 'Notifications';
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onMouseEnter={() => prefetchRouteChunk(item.to)}
                  onFocus={() => prefetchRouteChunk(item.to)}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    `flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#818CF8]'
                        : 'text-[#64748B] dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#27272A] hover:text-[#0F172A] dark:hover:text-[#FAFAFA]'
                    }`
                  }
                >
                  <span className={`flex items-center gap-3 min-w-0 ${collapsed ? 'mx-auto' : ''}`}>
                    <Icon className="w-4 h-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && isNotif && unreadCount > 0 && (
                    <span className="ml-2 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-[#4F46E5] text-white">
                      {unreadCount}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>

          <div className="p-3 border-t border-[#E2E8F0] dark:border-[#3F3F46] space-y-2">
            {canInstall && !collapsed && (
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100"
              >
                <Download className="w-4 h-4" />
                Install Web PWA
              </button>
            )}
            {!collapsed && (
              <div className="px-3 py-2 rounded-lg elevated-surface">
                <p className="text-xs font-semibold truncate">{profile?.full_name ?? 'Account'}</p>
                <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] uppercase truncate">{role} Portal</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleLogout(false)}
              title={collapsed ? 'Sign out' : undefined}
              className="w-full flex items-center justify-center lg:justify-start gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-[#DC2626] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Sign out</span>}
            </button>
            {!collapsed && role === 'student' && (
              <button
                type="button"
                onClick={() => void handleLogout(true)}
                className="w-full text-left px-3 py-1 rounded-lg text-[11px] font-medium text-[#64748B] dark:text-[#A1A1AA] hover:text-[#DC2626] hover:bg-red-50/70 dark:hover:bg-red-950/30"
              >
                Sign out &amp; forget this device
              </button>
            )}
          </div>
        </aside>

        {sidebarOpen && (
          <div className="no-print fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-950/60" onClick={() => setSidebarOpen(false)} />
            <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-[#18181B] h-full flex flex-col shadow-2xl">
              <div className="h-16 px-5 flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#3F3F46]">
                <BrandLogo />
                <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Close menu" className="p-2 rounded-lg text-[#64748B]">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setSidebarOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium ${
                          isActive
                            ? 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#818CF8]'
                            : 'text-[#64748B] dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#27272A]'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>
              <div className="p-3 border-t border-[#E2E8F0] dark:border-[#3F3F46] space-y-1">
                <button type="button" onClick={() => void handleLogout(false)} className="w-full flex items-center gap-2.5 px-3 py-3 rounded-lg text-sm font-medium text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30">
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
                {role === 'student' && (
                  <button type="button" onClick={() => void handleLogout(true)} className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-medium text-[#64748B] hover:text-[#DC2626] hover:bg-red-50/70">
                    Sign out &amp; forget this device
                  </button>
                )}
              </div>
            </aside>
          </div>
        )}

        <div className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${collapsed ? 'lg:pl-20' : 'lg:pl-64'}`}>
          <header className="no-print pt-safe sticky top-0 z-20 min-h-[4rem] bg-white/90 dark:bg-[#18181B]/90 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#3F3F46] px-4 sm:px-6 flex items-center justify-between gap-3 relative">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#4F46E5] via-[#6366F1] to-[#10B981]" />
            <div className="flex items-center gap-2.5 min-w-0">
              <button type="button" onClick={() => setSidebarOpen(true)} aria-label="Open menu" className="lg:hidden p-2 rounded-xl text-[#0F172A] dark:text-[#FAFAFA] hover:bg-slate-100 dark:hover:bg-[#27272A] transition-colors">
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] bg-[#F8FAFC] dark:bg-[#09090B] text-xs text-[#64748B] dark:text-[#A1A1AA] hover:border-[#818CF8] transition-colors"
              >
                <Search className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Search pages, subjects...</span>
                <span className="sm:hidden">Search</span>
                <kbd className="hidden md:inline-block ml-4 px-1.5 py-0.5 text-[10px] rounded bg-white dark:bg-[#27272A] border border-[#E2E8F0] dark:border-[#3F3F46]">
                  Ctrl K
                </kbd>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button type="button" onClick={toggleTheme} aria-label="Toggle theme" className="p-2.5 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B] dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#27272A] transition-colors">
                {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifPopoverOpen((o) => !o)}
                  aria-label="Notifications"
                  aria-expanded={notifPopoverOpen}
                  className="relative p-2.5 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B] dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#27272A] transition-colors"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#18181B]">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>
                {notifPopoverOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setNotifPopoverOpen(false)} />
                    <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] z-40 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B] shadow-xl p-3 space-y-2 animate-fadeIn">
                      <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#3F3F46] pb-2">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                          Notifications ({unreadCount} unread)
                        </p>
                        <Link
                          to={notificationRoute}
                          onClick={() => setNotifPopoverOpen(false)}
                          className="text-xs font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline"
                        >
                          View all
                        </Link>
                      </div>
                      {recentNotifs.length === 0 ? (
                        <p className="text-xs text-[#64748B] py-3 text-center">No recent notifications.</p>
                      ) : (
                        <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] max-h-60 overflow-y-auto">
                          {recentNotifs.map((n) => (
                            <Link
                              key={n.id}
                              to={notificationRoute}
                              onClick={() => setNotifPopoverOpen(false)}
                              className="block py-2 hover:bg-slate-50 dark:hover:bg-zinc-900 rounded px-1.5"
                            >
                              <p className="text-xs font-semibold truncate">{n.title}</p>
                              {n.message && (
                                <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] line-clamp-2">{n.message}</p>
                              )}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
              <Link
                to={`/${role}/profile`}
                aria-label="Account profile"
                className="sm:hidden w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-100 to-indigo-50 dark:from-indigo-950/80 dark:to-indigo-900/50 border border-indigo-200/70 dark:border-indigo-800/60 text-[#4F46E5] dark:text-[#818CF8] font-bold text-xs flex items-center justify-center"
              >
                {(profile?.full_name ?? 'U').slice(0, 2).toUpperCase()}
              </Link>
              <Link to={`/${role}/profile`} className="hidden sm:flex items-center gap-2.5 pl-2 border-l border-[#E2E8F0] dark:border-[#3F3F46]">
                <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-950/70 text-[#4F46E5] dark:text-[#818CF8] font-bold text-xs flex items-center justify-center">
                  {(profile?.full_name ?? 'U').slice(0, 2).toUpperCase()}
                </div>
                <div className="leading-tight">
                  <p className="text-xs font-semibold">{profile?.full_name ?? 'Account'}</p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] uppercase">{role}</p>
                </div>
              </Link>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-8 max-w-7xl w-full mx-auto min-w-0">
            <div key={location.pathname} className="animate-pageEnter">
              {children}
            </div>
          </main>

          <nav aria-label="Mobile navigation" className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 rounded-t-2xl bg-white/95 dark:bg-[#18181B]/95 backdrop-blur-lg border-t border-[#E2E8F0]/90 dark:border-[#3F3F46]/90 shadow-[0_-8px_32px_rgba(15,23,42,0.09)] dark:shadow-[0_-8px_32px_rgba(0,0,0,0.5)] grid grid-cols-5 px-2 pt-1.5 pb-safe">
            {bottomNavItems.map((item) => {
              const Icon = item.icon;
              const isProminent = 'prominent' in item && item.prominent;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => void triggerNativeHaptic('light')}
                  className={({ isActive }) =>
                    `relative flex flex-col items-center justify-center py-1.5 rounded-2xl text-[11px] font-semibold min-h-[48px] transition-all duration-150 active:scale-95 ${
                      isProminent
                        ? isActive
                          ? '-mt-2 py-2 text-white bg-gradient-to-br from-[#4F46E5] to-[#6366F1] mx-1 shadow-lg shadow-indigo-500/35 ring-2 ring-white dark:ring-[#18181B]'
                          : '-mt-1.5 py-2 text-white bg-gradient-to-br from-[#4F46E5]/95 to-[#6366F1]/95 mx-1 shadow-md shadow-indigo-500/25 ring-2 ring-white/80 dark:ring-[#18181B]'
                        : isActive
                        ? 'text-[#4F46E5] dark:text-[#818CF8] bg-indigo-50/80 dark:bg-indigo-950/45'
                        : 'text-[#64748B] dark:text-[#A1A1AA]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {!isProminent && isActive && (
                        <span className="absolute top-0 w-6 h-0.5 rounded-full bg-[#4F46E5] dark:bg-[#818CF8]" />
                      )}
                      <Icon className="w-5 h-5 mb-0.5" />
                      <span className="truncate max-w-[64px]">{item.label}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}
