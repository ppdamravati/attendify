import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, ArrowRight, Command, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import type { UserRole } from '../../types/database';

interface PaletteItem {
  id: string;
  label: string;
  subtitle: string;
  to: string;
  category: string;
}

const ROLE_PAGES: Record<UserRole, PaletteItem[]> = {
  student: [
    { id: 's-dash', label: 'Dashboard Overview', subtitle: 'Overall attendance & next lecture', to: '/student/dashboard', category: 'Pages' },
    { id: 's-sub', label: 'Subject-wise Attendance', subtitle: 'Subject cards & thresholds', to: '/student/subjects', category: 'Pages' },
    { id: 's-hist', label: 'Attendance History & Calendar', subtitle: 'Daily heatmap & corrections', to: '/student/history', category: 'Pages' },
    { id: 's-tt', label: 'Smart Timetable', subtitle: 'Today, weekly & upcoming lectures', to: '/student/timetable', category: 'Pages' },
    { id: 's-calc', label: 'Attendance Predictor', subtitle: 'Simulate future lectures', to: '/student/calculator', category: 'Pages' },
    { id: 's-rec', label: 'Recovery Planner', subtitle: 'Plan consecutive recovery lectures', to: '/student/recovery', category: 'Pages' },
    { id: 's-elig', label: 'Exam Eligibility Checker', subtitle: 'Check theory, practical & overall rules', to: '/student/eligibility', category: 'Intelligence' },
    { id: 's-fine', label: 'Fine Calculator & Dues', subtitle: 'Estimated & official shortage fines', to: '/student/fines', category: 'Finance' },
    { id: 's-leave', label: 'Leave Applications', subtitle: 'Medical, personal & event leaves', to: '/student/leaves', category: 'Pages' },
    { id: 's-qr', label: 'QR Attendance Check-In', subtitle: 'Scan or enter active lecture PIN', to: '/student/qr-checkin', category: 'Actions' },
    { id: 's-corr', label: 'Correction Requests', subtitle: 'Track submitted requests', to: '/student/corrections', category: 'Pages' },
    { id: 's-notif', label: 'Notifications', subtitle: 'Alerts & updates', to: '/student/notifications', category: 'Pages' },
    { id: 's-prof', label: 'Profile & Settings', subtitle: 'Theme & password preferences', to: '/student/profile', category: 'Settings' },
  ],
  teacher: [
    { id: 't-dash', label: 'Teacher Dashboard', subtitle: 'Today’s schedule & quick attendance', to: '/teacher/dashboard', category: 'Pages' },
    { id: 't-take', label: 'Take Attendance', subtitle: 'Mark class attendance or resume draft', to: '/teacher/take-attendance', category: 'Actions' },
    { id: 't-qr', label: 'QR Attendance Generator', subtitle: 'Generate expiring lecture QR/PIN', to: '/teacher/qr-attendance', category: 'Actions' },
    { id: 't-ana', label: 'Smart Class Analytics', subtitle: 'Consecutive absences & defaulters', to: '/teacher/analytics', category: 'Intelligence' },
    { id: 't-leave', label: 'Leave Review', subtitle: 'Approve or reject student leaves', to: '/teacher/leaves', category: 'Pages' },
    { id: 't-sub', label: 'My Subjects', subtitle: 'Assigned courses & subjects', to: '/teacher/subjects', category: 'Pages' },
    { id: 't-cls', label: 'My Classes', subtitle: 'Assigned divisions', to: '/teacher/classes', category: 'Pages' },
    { id: 't-tt', label: 'Weekly Schedule', subtitle: 'Smart timetable', to: '/teacher/timetable', category: 'Pages' },
    { id: 't-hist', label: 'Attendance History', subtitle: 'Past lecture sessions', to: '/teacher/history', category: 'Pages' },
    { id: 't-rep', label: 'Reports & Export', subtitle: 'CSV, PDF & shortage reports', to: '/teacher/reports', category: 'Reports' },
    { id: 't-corr', label: 'Correction Review', subtitle: 'Review student requests', to: '/teacher/corrections', category: 'Pages' },
    { id: 't-prof', label: 'Profile & Settings', subtitle: 'Theme & preferences', to: '/teacher/profile', category: 'Settings' },
  ],
  admin: [
    { id: 'a-dash', label: 'Admin Control Center', subtitle: 'Institutional overview', to: '/admin/dashboard', category: 'Pages' },
    { id: 'a-sec', label: 'Security Center', subtitle: 'Audit logs, MFA & Brevo health', to: '/admin/security-center', category: 'Security' },
    { id: 'a-mail', label: 'Brevo Email Studio & Quota', subtitle: 'Template previews & daily send limits', to: '/admin/email-center', category: 'Security' },
    { id: 'a-reg', label: 'Pending Student Registrations', subtitle: 'Verify email & PRN approvals', to: '/admin/registrations', category: 'Admin' },
    { id: 'a-st', label: 'Manage Students', subtitle: 'Verify accounts & CSV import', to: '/admin/students', category: 'Admin' },
    { id: 'a-t', label: 'Manage Teachers & Invitations', subtitle: 'Invite & approve faculty', to: '/admin/teachers', category: 'Admin' },
    { id: 'a-sub', label: 'Manage Subjects', subtitle: 'Subject codes & planned lectures', to: '/admin/subjects', category: 'Admin' },
    { id: 'a-alloc', label: 'Subject Allocation', subtitle: 'Faculty & student enrollments', to: '/admin/allocations', category: 'Admin' },
    { id: 'a-cal', label: 'Academic Calendar', subtitle: 'Holidays & exam dates', to: '/admin/calendar', category: 'Admin' },
    { id: 'a-tt', label: 'Timetable Management', subtitle: 'Edit weekly slots', to: '/admin/timetable', category: 'Admin' },
    { id: 'a-rep', label: 'Institutional Reports', subtitle: 'Exports & analytics', to: '/admin/reports', category: 'Reports' },
    { id: 'a-set', label: 'Institution Settings', subtitle: 'Thresholds, policies & branding', to: '/admin/settings', category: 'Settings' },
    { id: 'a-fine', label: 'Fine Management', subtitle: 'Policies, waivers & manual payments', to: '/admin/fines', category: 'Admin' },
    { id: 'a-ann', label: 'Announcements', subtitle: 'Targeted notices & schedules', to: '/admin/announcements', category: 'Admin' },
    { id: 'a-bkp', label: 'Backups & Data Management', subtitle: 'JSON backups & academic archiving', to: '/admin/backups', category: 'Admin' },
    { id: 'a-prt', label: 'HOD & Parent Portals', subtitle: 'Department coordinators & guardians', to: '/admin/portals', category: 'Admin' },
  ],
  hod: [
    { id: 'h-dash', label: 'Department Overview', subtitle: 'Department attendance & defaulters', to: '/hod/dashboard', category: 'Pages' },
    { id: 'h-rev', label: 'Corrections & Leaves', subtitle: 'Review department requests', to: '/hod/reviews', category: 'Pages' },
    { id: 'h-rep', label: 'Department Reports', subtitle: 'Export departmental summaries', to: '/hod/reports', category: 'Reports' },
    { id: 'h-ann', label: 'Department Announcements', subtitle: 'Publish department notices', to: '/hod/announcements', category: 'Pages' },
  ],
  parent: [
    { id: 'p-dash', label: 'Student Attendance Summary', subtitle: 'Ward attendance & warnings', to: '/parent/dashboard', category: 'Pages' },
    { id: 'p-fl', label: 'Fines & Approved Leaves', subtitle: 'Financial dues & leave records', to: '/parent/fines-leaves', category: 'Pages' },
  ],
};

export function CommandPalette({
  role,
  isOpen,
  onClose,
}: {
  role: UserRole;
  isOpen: boolean;
  onClose: () => void;
}) {
  const { student, teacher } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [dynamicItems, setDynamicItems] = useState<PaletteItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Fetch authorized subjects / students lazily on palette open
  useEffect(() => {
    if (!isOpen || !isSupabaseConfigured) return;
    let active = true;

    const loadAuthorized = async () => {
      const items: PaletteItem[] = [];
      if (role === 'student' && student) {
        const { data } = await supabase
          .from('student_enrollments')
          .select('subject:subjects(id, code, name)')
          .eq('student_id', student.id)
          .eq('status', 'active');
        (data ?? []).forEach((row) => {
          const s = (row as unknown as { subject: { id: string; code: string; name: string } | null }).subject;
          if (s) {
            items.push({
              id: `sub-${s.id}`,
              label: `${s.code} — ${s.name}`,
              subtitle: 'Open subject detail & recovery plan',
              to: `/student/subjects/${s.id}`,
              category: 'Enrolled Subjects',
            });
          }
        });
      } else if (role === 'teacher' && teacher) {
        const { data: assigns } = await supabase
          .from('teacher_subject_assignments')
          .select('division_id, subject:subjects(id, code, name)')
          .eq('teacher_id', teacher.id);
        const divIds = new Set<string>();
        (assigns ?? []).forEach((a) => {
          const typed = a as unknown as { division_id: string; subject: { id: string; code: string; name: string } | null };
          divIds.add(typed.division_id);
          if (typed.subject) {
            items.push({
              id: `tsub-${typed.subject.id}`,
              label: `${typed.subject.code} — ${typed.subject.name}`,
              subtitle: 'Assigned subject',
              to: '/teacher/subjects',
              category: 'Assigned Subjects',
            });
          }
        });
        if (divIds.size > 0) {
          const { data: studentsData } = await supabase
            .from('students')
            .select('id, full_name, roll_number')
            .in('division_id', [...divIds])
            .limit(25);
          (studentsData ?? []).forEach((st) => {
            items.push({
              id: `tst-${st.id}`,
              label: `${st.full_name} (${st.roll_number})`,
              subtitle: 'View in student reports',
              to: '/teacher/reports',
              category: 'Authorized Students',
            });
          });
        }
      } else if (role === 'admin') {
        const { data: studentsData } = await supabase
          .from('students')
          .select('id, full_name, roll_number')
          .limit(20);
        (studentsData ?? []).forEach((st) => {
          items.push({
            id: `ast-${st.id}`,
            label: `${st.full_name} (${st.roll_number})`,
            subtitle: 'Student directory',
            to: '/admin/students',
            category: 'Students',
          });
        });
      }
      if (active) setDynamicItems(items);
    };

    void loadAuthorized();
    return () => {
      active = false;
    };
  }, [isOpen, role, student, teacher]);

  const filtered = useMemo(() => {
    const all = [...ROLE_PAGES[role], ...dynamicItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 10);
    return all
      .filter((i) => i.label.toLowerCase().includes(q) || i.subtitle.toLowerCase().includes(q) || i.category.toLowerCase().includes(q))
      .slice(0, 12);
  }, [role, dynamicItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[selectedIndex]) {
        e.preventDefault();
        navigate(filtered[selectedIndex].to);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, filtered, selectedIndex, navigate, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] p-4 bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Global search">
      <div className="fixed inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-xl rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B] shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
          <Search className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA] shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages, subjects, timetable, or settings..."
            className="w-full bg-transparent text-sm focus:outline-none text-[#0F172A] dark:text-[#FAFAFA] placeholder-[#64748B]"
          />
          <button type="button" onClick={onClose} aria-label="Close search" className="p-1 rounded text-[#64748B] hover:text-[#0F172A]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B] dark:text-[#A1A1AA]">No matching results found.</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  navigate(item.to);
                  onClose();
                }}
                className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                  idx === selectedIndex ? 'bg-indigo-50 dark:bg-indigo-950/50' : 'hover:bg-slate-50 dark:hover:bg-[#27272A]'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{item.label}</p>
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] truncate">
                    <span className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">{item.category}</span> &middot; {item.subtitle}
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-[#64748B] shrink-0" />
              </button>
            ))
          )}
        </div>
        <div className="px-4 py-2 bg-slate-50 dark:bg-[#09090B] border-t border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
          <span className="inline-flex items-center gap-1"><Command className="w-3 h-3" /> K to toggle</span>
          <span>&uarr;&darr; navigate &middot; Enter to open</span>
        </div>
      </div>
    </div>
  );
}
