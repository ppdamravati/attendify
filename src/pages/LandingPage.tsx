import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Calculator,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  GraduationCap,
  Lock,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  UserCheck,
  Users,
} from 'lucide-react';
import { BrandLogo } from '../components/ui/BrandLogo';
import { ConnectivityBanner } from '../components/ui/ConnectivityBanner';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getDashboardPathForRole } from '../components/routes/ProtectedRoute';

const FAQS = [
  {
    q: 'How does teacher approval work?',
    a: 'Teachers register using their faculty ID, department, and institutional email. New teacher accounts stay pending until an institution administrator approves them, preventing unauthorized attendance marking.',
  },
  {
    q: 'How are duplicate attendance sessions prevented?',
    a: 'Attendify enforces a PostgreSQL unique constraint on subject, division, date, and time slot—plus a unique constraint on student and session—so network retries or double clicks never create duplicate records.',
  },
  {
    q: 'Can students modify their own attendance?',
    a: 'No. Row Level Security policies restrict students to read-only access for their own records. If a student notices a discrepancy, they can submit a formal correction request with a mandatory reason for review.',
  },
  {
    q: 'Does Attendify work on smartphones in the classroom?',
    a: 'Yes. Attendify is a mobile-first Progressive Web App with large tap targets, Mark All controls, and installability on Android, iOS, and desktop browsers.',
  },
  {
    q: 'How does the Smart Attendance Calculator work?',
    a: 'It uses your real subject-wise conducted and attended counts, institutional late policies, and target percentage to compute the exact minimum consecutive lectures needed or maximum lectures you can safely miss.',
  },
];

export function LandingPage() {
  const { theme, toggleTheme } = useTheme();
  const { user, profile } = useAuth();
  const [previewTab, setPreviewTab] = useState<'teacher' | 'student' | 'admin'>('teacher');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [demoStatuses, setDemoStatuses] = useState<Record<string, 'present' | 'absent' | 'late'>>({
    '101': 'present',
    '102': 'present',
    '103': 'late',
    '104': 'absent',
  });

  return (
    <div id="home" className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-[#0F172A] dark:text-slate-100">
      <ConnectivityBanner />

      {/* Top Navigation */}
      <header className="sticky top-0 z-30 bg-white/85 dark:bg-slate-950/85 backdrop-blur border-b border-[#E2E8F0] dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/">
            <BrandLogo />
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#64748B] dark:text-slate-300">
            <a href="#home" className="hover:text-[#4F46E5] transition-colors">
              Home
            </a>
            <a href="#features" className="hover:text-[#4F46E5] transition-colors">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-[#4F46E5] transition-colors">
              How It Works
            </a>
            <a href="#about" className="hover:text-[#4F46E5] transition-colors">
              About
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              className="p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 text-[#64748B] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {user && profile ? (
              <Link to={getDashboardPathForRole(profile.role)} className="btn-primary">
                Go to Dashboard
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <>
                <Link to="/login/student" className="btn-secondary hidden sm:inline-flex">
                  Login
                </Link>
                <Link to="/register/student" className="btn-primary">
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-16 pb-20 sm:pt-24 sm:pb-28">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-100/70 via-transparent to-transparent dark:from-indigo-950/40" />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800/70 text-[#4F46E5] dark:text-indigo-300 text-xs font-semibold mb-6">
            <ShieldCheck className="w-4 h-4" />
            Centralized Online Attendance &amp; Academic Analytics
          </div>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-[#0F172A] dark:text-white max-w-4xl mx-auto leading-[1.1]">
            Smarter Attendance. <span className="text-[#4F46E5] dark:text-indigo-400">Better Academic Success.</span>
          </h1>

          <p className="mt-6 text-base sm:text-lg text-[#64748B] dark:text-slate-300 max-w-2xl mx-auto leading-relaxed">
            Manage classroom attendance digitally, track academic participation and stay informed through one centralized
            platform.
          </p>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
            <Link to="/login/teacher" className="btn-primary px-6 py-3 text-base">
              <UserCheck className="w-4 h-4" />
              Teacher Login
            </Link>
            <Link to="/login/student" className="btn-secondary px-6 py-3 text-base">
              <GraduationCap className="w-4 h-4" />
              Student Login
            </Link>
            <Link
              to="/register/student"
              className="inline-flex items-center gap-2 rounded-lg px-6 py-3 text-base font-medium border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/50 text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950 transition-colors"
            >
              Create Account
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <p className="mt-4 text-xs text-[#64748B] dark:text-slate-400">
            Institution administrator?{' '}
            <Link to="/login/admin" className="font-semibold text-[#4F46E5] dark:text-indigo-400 hover:underline">
              Sign in to Admin Console
            </Link>
          </p>

          {/* Interactive Dashboard Preview */}
          <div className="mt-14 max-w-5xl mx-auto card-surface overflow-hidden text-left shadow-card">
            <div className="px-4 sm:px-6 py-3.5 bg-slate-50 dark:bg-slate-900/90 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-red-400" />
                <span className="w-3 h-3 rounded-full bg-amber-400" />
                <span className="w-3 h-3 rounded-full bg-emerald-400" />
                <span className="ml-2 text-xs font-medium text-[#64748B] dark:text-slate-400">
                  Interactive UI Preview (Sample Illustrative Data)
                </span>
              </div>
              <div className="inline-flex rounded-lg p-1 bg-slate-200/70 dark:bg-slate-800">
                {(['teacher', 'student', 'admin'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setPreviewTab(tab)}
                    className={`px-3 py-1 rounded-md text-xs font-semibold capitalize transition-all ${
                      previewTab === tab
                        ? 'bg-white dark:bg-slate-900 text-[#4F46E5] dark:text-indigo-300 shadow-sm'
                        : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A]'
                    }`}
                  >
                    {tab} View
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 sm:p-8 bg-white dark:bg-slate-900">
              {previewTab === 'teacher' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">CS501 — Database Management Systems (Div A)</h3>
                      <p className="text-xs text-[#64748B] dark:text-slate-400">
                        Click a student status below to preview mobile-friendly marking controls
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        Present: {Object.values(demoStatuses).filter((s) => s === 'present').length}
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                        Late: {Object.values(demoStatuses).filter((s) => s === 'late').length}
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                        Absent: {Object.values(demoStatuses).filter((s) => s === 'absent').length}
                      </span>
                    </div>
                  </div>

                  <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl">
                    {[
                      { roll: '101', name: 'Aarav Sharma' },
                      { roll: '102', name: 'Diya Patel' },
                      { roll: '103', name: 'Kabir Verma' },
                      { roll: '104', name: 'Meera Nair' },
                    ].map((st) => (
                      <div key={st.roll} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-mono font-semibold px-2 py-1 rounded bg-slate-100 dark:bg-slate-800">
                            {st.roll}
                          </span>
                          <span className="text-sm font-medium">{st.name}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {(['present', 'late', 'absent'] as const).map((status) => {
                            const active = demoStatuses[st.roll] === status;
                            const color =
                              status === 'present'
                                ? 'bg-[#10B981] text-white border-[#10B981]'
                                : status === 'late'
                                ? 'bg-[#F59E0B] text-white border-[#F59E0B]'
                                : 'bg-[#EF4444] text-white border-[#EF4444]';
                            return (
                              <button
                                key={status}
                                type="button"
                                onClick={() => setDemoStatuses((p) => ({ ...p, [st.roll]: status }))}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition-all ${
                                  active
                                    ? color
                                    : 'border-[#E2E8F0] dark:border-slate-700 text-[#64748B] hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                {status}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {previewTab === 'student' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl border border-[#E2E8F0] dark:border-slate-800 space-y-2">
                    <p className="text-xs font-medium text-[#64748B]">Overall Attendance</p>
                    <p className="text-3xl font-bold text-[#10B981]">84.2%</p>
                    <p className="text-xs text-[#64748B]">Safe above 75% requirement</p>
                  </div>
                  <div className="p-4 rounded-xl border border-[#E2E8F0] dark:border-slate-800 space-y-2">
                    <p className="text-xs font-medium text-[#64748B]">CS502 Operating Systems</p>
                    <p className="text-3xl font-bold text-[#F59E0B]">65.0%</p>
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      Attend 8 consecutive lectures to reach 75%
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-[#E2E8F0] dark:border-slate-800 space-y-2">
                    <p className="text-xs font-medium text-[#64748B]">Safe Miss Buffer (DBMS)</p>
                    <p className="text-3xl font-bold text-[#4F46E5]">3 Lectures</p>
                    <p className="text-xs text-[#64748B]">Calculated dynamically from live records</p>
                  </div>
                </div>
              )}

              {previewTab === 'admin' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-[#E2E8F0] dark:border-slate-800">
                    <p className="text-xs text-[#64748B]">Pending Teacher Approvals</p>
                    <p className="mt-1 text-2xl font-bold">Role-Gated Onboarding</p>
                    <p className="mt-1 text-xs text-[#64748B]">Verify Faculty ID &amp; allocate subjects cleanly.</p>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-[#E2E8F0] dark:border-slate-800">
                    <p className="text-xs text-[#64748B]">Bulk CSV Enrollment</p>
                    <p className="mt-1 text-2xl font-bold">Duplicate Detection</p>
                    <p className="mt-1 text-xs text-[#64748B]">Row-level validation preview before database commit.</p>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-[#E2E8F0] dark:border-slate-800">
                    <p className="text-xs text-[#64748B]">Correction Audit Trail</p>
                    <p className="mt-1 text-2xl font-bold">100% Traceable</p>
                    <p className="mt-1 text-xs text-[#64748B]">Every status change logs reason, actor, and timestamp.</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Feature Cards */}
      <section id="features" className="py-20 border-t border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <h2 className="text-3xl font-bold tracking-tight">Built for Every Academic Stakeholder</h2>
            <p className="mt-3 text-[#64748B] dark:text-slate-400">
              One connected PostgreSQL database powering real-time classroom marking, student tracking, and institutional oversight.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              {
                icon: ClipboardCheck,
                title: 'Fast Mobile Attendance Marking',
                desc: 'Dependent class selectors, Mark All actions, search, and atomic submission built for smartphones.',
              },
              {
                icon: Calculator,
                title: 'Smart Attendance Calculator',
                desc: 'Exact recovery projections showing lectures needed to reach 75% or safe-miss buffers.',
              },
              {
                icon: CalendarDays,
                title: 'Live Weekly Timetable',
                desc: 'Monday-to-Saturday slots highlighting active lectures, cancellations, and submission status.',
              },
              {
                icon: Lock,
                title: 'Row-Level Security & Audit Logs',
                desc: 'Strict database-level RBAC prevents unauthorized edits and duplicate attendance sessions.',
              },
              {
                icon: Bell,
                title: 'Realtime Notifications',
                desc: 'Instant alerts for absent marks, attendance shortages, correction approvals, and timetable changes.',
              },
              {
                icon: BarChart3,
                title: 'CSV, PDF & Print Reports',
                desc: 'Generate department, class, subject, and shortage reports directly from live attendance records.',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div key={feat.title} className="card-surface p-6 hover:shadow-card transition-shadow">
                  <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-indigo-400 flex items-center justify-center mb-4">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-semibold">{feat.title}</h3>
                  <p className="mt-2 text-sm text-[#64748B] dark:text-slate-400 leading-relaxed">{feat.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <h2 className="text-3xl font-bold tracking-tight">How Attendify Works</h2>
            <p className="mt-3 text-[#64748B] dark:text-slate-400">
              A structured workflow from institutional setup to real-time student insights.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {[
              {
                step: '01',
                title: 'Configure & Verify Accounts',
                desc: 'Administrators set courses, divisions, subjects, and time slots, then approve faculty and verify student enrollments.',
              },
              {
                step: '02',
                title: 'Mark Attendance in Seconds',
                desc: 'Teachers open today’s timetable or select their assigned class and submit Present, Absent, or Late records atomically.',
              },
              {
                step: '03',
                title: 'Track & Predict Participation',
                desc: 'Students receive instant updates, inspect subject-wise calendars, and plan recovery with the Smart Calculator.',
              },
            ].map((item) => (
              <div key={item.step} className="card-surface p-6 relative">
                <span className="text-xs font-bold tracking-widest text-[#4F46E5] dark:text-indigo-400 uppercase">
                  Step {item.step}
                </span>
                <h3 className="mt-2 text-lg font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm text-[#64748B] dark:text-slate-400 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Teacher & Student Benefits */}
      <section id="about" className="py-20 border-t border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="card-surface p-8">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#4F46E5] dark:text-indigo-400 mb-3">
              <Users className="w-4 h-4" />
              For Teachers
            </div>
            <h3 className="text-2xl font-bold">Eliminate Paper Registers &amp; Manual Tallies</h3>
            <ul className="mt-5 space-y-3 text-sm text-[#64748B] dark:text-slate-300">
              {[
                'Direct jump from today’s timetable to the attendance marking sheet.',
                'Only your assigned subjects and divisions appear—zero clutter.',
                'Database constraints prevent accidental duplicate lecture submissions.',
                'Instant CSV & PDF reports for monthly reviews and shortage lists.',
              ].map((b) => (
                <li key={b} className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="card-surface p-8">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#10B981] mb-3">
              <Smartphone className="w-4 h-4" />
              For Students
            </div>
            <h3 className="text-2xl font-bold">Complete Transparency &amp; Proactive Planning</h3>
            <ul className="mt-5 space-y-3 text-sm text-[#64748B] dark:text-slate-300">
              {[
                'Real-time updates immediately after every lecture is submitted.',
                'Subject-wise Safe, Warning, and Shortage indicators based on institutional policy.',
                'Color-coded calendar history with structured correction request workflows.',
                'Accurate recovery calculator so you never get caught off guard before exams.',
              ].map((b) => (
                <li key={b} className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold text-center mb-10">Frequently Asked Questions</h2>
          <div className="space-y-3">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="card-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 font-semibold text-sm sm:text-base"
                    aria-expanded={isOpen}
                  >
                    <span>{item.q}</span>
                    <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-[#64748B] dark:text-slate-400 leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-950 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo />
            <span className="text-xs text-[#64748B] dark:text-slate-400 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              Asia/Kolkata Ready
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs text-[#64748B] dark:text-slate-400">
            <Link to="/login/teacher" className="hover:text-[#4F46E5]">
              Teacher Portal
            </Link>
            <Link to="/login/student" className="hover:text-[#4F46E5]">
              Student Portal
            </Link>
            <Link to="/login/admin" className="hover:text-[#4F46E5]">
              Admin Console
            </Link>
            <span>&copy; {new Date().getFullYear()} Attendify.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
