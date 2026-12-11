import React, { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  BookOpen,
  Building2,
  Calculator,
  Calendar,
  CalendarDays,
  CheckSquare,
  ClipboardCheck,
  Clock,
  FileBarChart2,
  GitPullRequest,
  GraduationCap,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ScrollText,
  Settings,
  ShieldCheck,
  Sun,
  User,
  UserCheck,
  Users,
  X,
  Download,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { BrandLogo } from '../ui/BrandLogo';
import { ConnectivityBanner, usePwaInstall } from '../ui/ConnectivityBanner';
import type { UserRole } from '../../types/database';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  badge?: number;
}

const TEACHER_NAV: NavItem[] = [
  { label: 'Overview', to: '/teacher', icon: LayoutDashboard, end: true },
  { label: 'Take Attendance', to: '/teacher/take-attendance', icon: ClipboardCheck },
  { label: 'My Subjects', to: '/teacher/subjects', icon: BookOpen },
  { label: 'My Classes', to: '/teacher/classes', icon: Users },
  { label: 'Timetable', to: '/teacher/timetable', icon: CalendarDays },
  { label: 'Attendance History', to: '/teacher/history', icon: History },
  { label: 'Student Reports', to: '/teacher/reports', icon: FileBarChart2 },
  { label: 'Correction Requests', to: '/teacher/corrections', icon: GitPullRequest },
  { label: 'Notifications', to: '/teacher/notifications', icon: Bell },
  { label: 'Profile', to: '/teacher/profile', icon: User },
  { label: 'Settings', to: '/teacher/settings', icon: Settings },
];

const STUDENT_NAV: NavItem[] = [
  { label: 'Overview', to: '/student', icon: LayoutDashboard, end: true },
  { label: 'My Attendance', to: '/student/attendance', icon: CheckSquare },
  { label: 'Subject-wise Attendance', to: '/student/subjects', icon: BookOpen },
  { label: 'Attendance History', to: '/student/history', icon: History },
  { label: 'Timetable', to: '/student/timetable', icon: CalendarDays },
  { label: 'Attendance Calculator', to: '/student/calculator', icon: Calculator },
  { label: 'Correction Requests', to: '/student/corrections', icon: GitPullRequest },
  { label: 'Notifications', to: '/student/notifications', icon: Bell },
  { label: 'Profile', to: '/student/profile', icon: User },
  { label: 'Settings', to: '/student/settings', icon: Settings },
];

const ADMIN_NAV: NavItem[] = [
  { label: 'Overview', to: '/admin', icon: LayoutDashboard, end: true },
  { label: 'Manage Students', to: '/admin/students', icon: GraduationCap },
  { label: 'Manage Teachers', to: '/admin/teachers', icon: UserCheck },
  { label: 'Manage Departments', to: '/admin/departments', icon: Building2 },
  { label: 'Manage Courses', to: '/admin/courses', icon: BookOpen },
  { label: 'Academic Years', to: '/admin/academic-years', icon: Calendar },
  { label: 'Manage Semesters', to: '/admin/semesters', icon: Layers },
  { label: 'Manage Divisions', to: '/admin/divisions', icon: Users },
  { label: 'Manage Subjects', to: '/admin/subjects', icon: ClipboardCheck },
  { label: 'Subject Allocation', to: '/admin/allocations', icon: ShieldCheck },
  { label: 'Time Slots', to: '/admin/time-slots', icon: Clock },
  { label: 'Timetable', to: '/admin/timetable', icon: CalendarDays },
  { label: 'Attendance Reports', to: '/admin/reports', icon: FileBarChart2 },
  { label: 'Correction Requests', to: '/admin/corrections', icon: GitPullRequest },
  { label: 'Activity Logs', to: '/admin/logs', icon: ScrollText },
  { label: 'Institution Settings', to: '/admin/settings', icon: Settings },
];

export function DashboardLayout({ role, children }: { role: UserRole; children: React.ReactNode }) {
  const { profile, user, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { canInstall, triggerInstall } = usePwaInstall();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const navItems = role === 'teacher' ? TEACHER_NAV : role === 'student' ? STUDENT_NAV : ADMIN_NAV;
  const notificationRoute =
    role === 'teacher' ? '/teacher/notifications' : role === 'student' ? '/student/notifications' : '/admin/corrections';

  useEffect(() => {
    if (!isSupabaseConfigured || !user) return;

    const loadUnread = async () => {
      const { count } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('is_read', false);
      setUnreadCount(count ?? 0);
    };

    void loadUnread();

    const channel = supabase
      .channel(`notifications-badge-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => {
          void loadUnread();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user]);

  const handleLogout = async () => {
    await signOut();
    navigate('/');
  };

  const mobileBottomLinks = navItems.slice(0, 4);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-slate-950">
      <ConnectivityBanner />
      <div className="flex-1 flex">
        {/* Desktop Sidebar */}
        <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
          <div className="h-16 px-5 flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800">
            <Link to="/" aria-label="Attendify Home">
              <BrandLogo />
            </Link>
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
                  className={({ isActive }) =>
                    `flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/70 dark:text-indigo-300'
                        : 'text-[#64748B] dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#0F172A] dark:hover:text-slate-100'
                    }`
                  }
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {isNotif && unreadCount > 0 && (
                    <span className="ml-2 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-[#4F46E5] text-white">
                      {unreadCount}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
          <div className="p-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2">
            {canInstall && (
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-[#4F46E5] bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-300 hover:bg-indigo-100 transition-colors"
              >
                <Download className="w-4 h-4" />
                Install Mobile App
              </button>
            )}
            <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                {profile?.full_name ?? 'User'}
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 capitalize truncate">
                {role} Portal
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {sidebarOpen && (
          <div className="no-print fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-950/60" onClick={() => setSidebarOpen(false)} />
            <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col shadow-2xl">
              <div className="h-16 px-5 flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800">
                <BrandLogo />
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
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
                        `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                          isActive
                            ? 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/70 dark:text-indigo-300'
                            : 'text-[#64748B] dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>
              <div className="p-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
          <header className="no-print sticky top-0 z-20 h-16 bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-[#E2E8F0] dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="text-sm font-semibold text-[#0F172A] dark:text-slate-100 capitalize">
                {role} Dashboard
              </span>
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle dark mode"
                className="p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 text-[#64748B] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <Link
                to={notificationRoute}
                aria-label="Notifications"
                className="relative p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 text-[#64748B] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#EF4444] text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Link>

              <div className="hidden sm:flex items-center gap-2.5 pl-2 border-l border-[#E2E8F0] dark:border-slate-800">
                <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-[#4F46E5] dark:text-indigo-300 font-semibold text-xs flex items-center justify-center">
                  {(profile?.full_name ?? 'U').slice(0, 2).toUpperCase()}
                </div>
                <div className="leading-tight">
                  <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                    {profile?.full_name ?? 'Account'}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400">{profile?.email}</p>
                </div>
              </div>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-7xl w-full mx-auto">
            {children}
          </main>

          {/* Mobile Quick Bottom Navigation */}
          <nav
            aria-label="Mobile quick navigation"
            className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-[#E2E8F0] dark:border-slate-800 grid grid-cols-4 px-1 py-1.5"
          >
            {mobileBottomLinks.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `flex flex-col items-center justify-center py-1 rounded-lg text-[11px] font-medium ${
                      isActive ? 'text-[#4F46E5] dark:text-indigo-400' : 'text-[#64748B] dark:text-slate-400'
                    }`
                  }
                >
                  <Icon className="w-5 h-5 mb-0.5" />
                  <span className="truncate max-w-[72px]">{item.label.split(' ')[0]}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}
