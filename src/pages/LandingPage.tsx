import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bell,
  Building2,
  Calculator,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Database,
  Download,
  GraduationCap,
  Lock,
  Menu,
  Moon,
  Server,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  TrendingUp,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo, BrandedLoader } from '../components/ui/BrandLogo';
import { AnimatedNumber, ScrollReveal } from '../components/ui/MotionPrimitives';
import { AndroidAppDownloadSection } from '../components/shared/AndroidAppDownloadSection';
import { ConnectivityBanner } from '../components/ui/ConnectivityBanner';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { isNativeApp } from '../lib/native';
import { supabase } from '../lib/supabase';
import { getDashboardPathForRole } from '../components/routes/ProtectedRoute';

const FEATURES = [
  {
    icon: ClipboardCheck,
    title: 'Smart Attendance Tracking',
    desc: 'Mark an entire classroom in seconds with one-tap Present, Absent, and Late controls and duplicate-session protection.',
  },
  {
    icon: Activity,
    title: 'Real-Time Updates',
    desc: 'Student dashboards and notifications refresh instantaneously the moment a lecture session is submitted.',
  },
  {
    icon: BarChart3,
    title: 'Subject-Wise Analytics',
    desc: 'Inspect conducted, attended, missed, and late counts per subject against your institutional threshold.',
  },
  {
    icon: TrendingUp,
    title: 'Attendance Shortage Prediction',
    desc: 'Deterministic recovery planning calculates exact consecutive lectures needed or safe-miss buffers.',
  },
  {
    icon: CalendarDays,
    title: 'Digital Timetable',
    desc: 'Monday-to-Saturday schedule highlighting your current lecture, cancellations, and submission status.',
  },
  {
    icon: Bell,
    title: 'Smart Notifications',
    desc: 'Timely alerts for absent marks, shortage warnings, correction approvals, and timetable adjustments.',
  },
  {
    icon: Lock,
    title: 'Secure Academic Records',
    desc: 'PostgreSQL Row-Level Security isolates student data and logs every audited attendance correction.',
  },
  {
    icon: Smartphone,
    title: 'Mobile-First Experience',
    desc: 'Installable Progressive Web App with bottom navigation and thumb-friendly controls on any device.',
  },
  {
    icon: Download,
    title: 'Downloadable Reports',
    desc: 'Export clean CSV spreadsheets, formatted PDF reports, and print-ready institutional summaries.',
  },
];

const FAQS = [
  {
    q: 'How do students, teachers, and administrators sign in?',
    a: 'Attendify uses a single unified Sign In page. Enter your institutional email and password, and Attendify automatically verifies your server-controlled role and routes you to the right workspace.',
  },
  {
    q: 'How are faculty and administrator accounts created?',
    a: 'Public self-registration is restricted to students only. Faculty members join via secure administrator invitations, and institutional administrators are provisioned through protected backend procedures.',
  },
  {
    q: 'How does Attendify prevent duplicate or unauthorized attendance?',
    a: 'PostgreSQL enforces unique constraints per subject, division, date, and time slot alongside Row-Level Security policies that permit attendance submission only for a teacher’s assigned classes.',
  },
  {
    q: 'What happens if an attendance mark needs to be corrected?',
    a: 'Students can submit a formal correction request from their Attendance History with a mandatory reason. Authorized teachers or administrators review and audit every modification.',
  },
  {
    q: 'How accurate is the Smart Attendance Calculator?',
    a: 'It computes projections deterministically using exact conducted and attended lecture counts, your institution’s minimum threshold, and configured late and approved-leave policies.',
  },
];

export function LandingPage() {
  const { resolvedTheme, toggleTheme } = useTheme();
  const { user, profile, loading, restricted = false } = useAuth();
  const { showToast } = useToast();
  const nativeApp = isNativeApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showcaseTab, setShowcaseTab] = useState<'overview' | 'subjects' | 'calculator' | 'recording'>('overview');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [sampleMarks, setSampleMarks] = useState<Record<string, 'present' | 'absent' | 'late'>>({
    '01': 'present',
    '02': 'present',
    '03': 'late',
    '04': 'absent',
  });
  const [demoForm, setDemoForm] = useState({
    full_name: '',
    email: '',
    institution_name: '',
    role_title: 'Department Coordinator / HOD',
    message: '',
  });
  const [sendingDemo, setSendingDemo] = useState(false);
  const [demoSubmitted, setDemoSubmitted] = useState(false);

  const handleDemoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingDemo(true);
    const { error } = await supabase.from('demo_requests').insert({
      full_name: demoForm.full_name.trim(),
      email: demoForm.email.trim().toLowerCase(),
      institution_name: demoForm.institution_name.trim() || null,
      role_title: demoForm.role_title.trim() || null,
      message: demoForm.message.trim(),
    });
    setSendingDemo(false);
    if (error) {
      showToast('Could not submit request', { message: error.message, variant: 'error' });
      return;
    }
    setDemoSubmitted(true);
    setDemoForm({ full_name: '', email: '', institution_name: '', role_title: 'Department Coordinator / HOD', message: '' });
    showToast('Demo inquiry submitted successfully', { variant: 'success' });
  };

  if (nativeApp) {
    if (loading) {
      return <BrandedLoader message="Restoring Attendify session..." />;
    }
    if (user && profile && !restricted) {
      if (profile.status !== 'active') {
        const path = ['suspended', 'inactive', 'disabled', 'rejected'].includes(profile.status)
          ? '/account/restricted'
          : '/account/pending';
        return <Navigate to={path} replace />;
      }
      return <Navigate to={getDashboardPathForRole(profile.role)} replace />;
    }
  }

  return (
    <div id="home" className="min-h-screen bg-[#F8FAFC] dark:bg-[#09090B] text-[#0F172A] dark:text-[#FAFAFA]">
      <ConnectivityBanner />

      {/* Sticky Responsive Header */}
      <header className="pt-safe sticky top-0 z-30 bg-white/90 dark:bg-[#09090B]/90 backdrop-blur border-b border-[#E2E8F0] dark:border-[#3F3F46]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="Attendify Home">
            <BrandLogo showTagline />
          </Link>

          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-[#64748B] dark:text-[#A1A1AA]">
            <a href="#home" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
              Home
            </a>
            <a href="#features" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
              Workflows
            </a>
            <a href="#architecture" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
              Architecture
            </a>
            <a href="#about" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
              Roles
            </a>
            {!nativeApp && (
              <a href="#android-app" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
                Android App
              </a>
            )}
            <a href="#faq" className="hover:text-[#4F46E5] dark:hover:text-[#818CF8] transition-colors">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="p-2.5 rounded-lg border border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B] dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#27272A]"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {user && profile ? (
              <Link to={getDashboardPathForRole(profile.role)} className="btn-primary hidden sm:inline-flex">
                Open Dashboard
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <div className="hidden sm:flex items-center gap-2.5">
                <Link to="/login" className="btn-secondary">
                  Sign In
                </Link>
                <Link to="/register" className="btn-primary">
                  Get Started
                </Link>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden p-2.5 rounded-lg border border-[#E2E8F0] dark:border-[#3F3F46] text-[#0F172A] dark:text-[#FAFAFA]"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Hamburger Menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B] px-4 py-4 space-y-3">
            <nav className="flex flex-col space-y-2 text-sm font-medium">
              {[
                { label: 'Home', href: '#home' },
                { label: 'Features', href: '#features' },
                { label: 'Workflows', href: '#how-it-works' },
                { label: 'Architecture', href: '#architecture' },
                { label: 'Roles', href: '#about' },
                ...(!nativeApp ? [{ label: 'Android App', href: '#android-app' }] : []),
                { label: 'FAQ', href: '#faq' },
              ].map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-3 py-2.5 rounded-lg hover:bg-slate-100 dark:hover:bg-[#27272A]"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46] grid grid-cols-2 gap-2.5">
              {user && profile ? (
                <Link to={getDashboardPathForRole(profile.role)} className="btn-primary col-span-2">
                  Open Dashboard
                </Link>
              ) : (
                <>
                  <Link to="/login" className="btn-secondary w-full">
                    Sign In
                  </Link>
                  <Link to="/register" className="btn-primary w-full">
                    Get Started
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-12 pb-16 sm:pt-20 sm:pb-24 bg-gradient-to-b from-indigo-50/70 via-[#F8FAFC] to-transparent dark:from-indigo-950/25 dark:via-[#09090B]">
        <div className="pointer-events-none absolute -top-28 left-1/4 w-96 h-96 rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl animate-floatSlow" />
        <div className="pointer-events-none absolute top-20 right-1/5 w-80 h-80 rounded-full bg-emerald-500/15 dark:bg-emerald-500/15 blur-3xl animate-floatAlt" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className="animate-staggerCard inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#0B1222] dark:bg-indigo-950/80 text-white border border-indigo-400/30 text-xs font-semibold mb-6 shadow-md shadow-indigo-950/10">
            <span className="inline-block w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
            Smart Attendance. Smarter Education.
          </div>

          <h1
            style={{ animationDelay: '70ms' }}
            className="animate-staggerCard font-display text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight max-w-4xl mx-auto leading-[1.08]"
          >
            Attendance made smarter.{' '}
            <span className="bg-gradient-to-r from-[#4F46E5] via-[#6366F1] to-[#10B981] bg-clip-text text-transparent">
              Education made simpler.
            </span>
          </h1>

          <p
            style={{ animationDelay: '140ms' }}
            className="animate-staggerCard mt-5 text-base sm:text-lg text-[#64748B] dark:text-[#A1A1AA] max-w-2xl mx-auto leading-relaxed"
          >
            Record classroom attendance, review leave and correction workflows, verify PresenceGuard 5s QR check-ins, and plan course eligibility across Web &amp; Android.
          </p>

          <div
            style={{ animationDelay: '200ms' }}
            className="animate-staggerCard mt-8 flex flex-wrap items-center justify-center gap-3.5"
          >
            <Link to={user && profile ? getDashboardPathForRole(profile.role) : '/register'} className="btn-primary px-6 py-3 text-base">
              Get Started
              <ArrowRight className="w-4 h-4" />
            </Link>
            {!nativeApp && (
              <a
                href="#android-app"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#059669] to-[#10B981] hover:from-[#047857] hover:to-[#059669] text-white font-semibold px-6 py-3 min-h-[44px] text-base shadow-sm shadow-emerald-600/25 transition-all active:scale-[0.97] focus:outline-none focus:ring-2 focus:ring-[#059669]/50"
              >
                <Download className="w-4 h-4" />
                Download Android App
              </a>
            )}
            <a href="#architecture" className="btn-secondary px-6 py-3 text-base">
              <Server className="w-4 h-4 text-[#4F46E5] dark:text-[#818CF8]" />
              Platform Architecture
            </a>
          </div>

          {/* Verified Platform Metrics Strip from Project Summary */}
          <div
            style={{ animationDelay: '260ms' }}
            className="animate-staggerCard mt-10 max-w-4xl mx-auto grid grid-cols-2 sm:grid-cols-4 gap-3"
          >
            {[
              { value: 5, suffix: '', label: 'Campus Roles', sub: 'Admin · Faculty · Student · HOD · Guardian' },
              { value: 59, suffix: '', label: 'RLS Protected Tables', sub: 'Strict backend role enforcement' },
              { value: 96, suffix: '+', label: 'Automated Tests', sub: 'Security, OTP, Keystore & E2E' },
              { value: 5, suffix: 's', label: 'Rotating Live QR', sub: 'Cryptographic PresenceGuard check-in' },
            ].map((m) => (
              <div key={m.label} className="glass-surface p-4 text-left hover:border-indigo-300/80 dark:hover:border-indigo-700/80 transition-all">
                <p className="font-display text-2xl sm:text-3xl font-extrabold text-[#4F46E5] dark:text-[#818CF8]">
                  <AnimatedNumber value={m.value} suffix={m.suffix} />
                </p>
                <p className="text-xs font-bold text-[#0F172A] dark:text-[#FAFAFA] mt-0.5">{m.label}</p>
                <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] truncate mt-0.5">{m.sub}</p>
              </div>
            ))}
          </div>

          {/* Interactive Product Showcase */}
          <ScrollReveal delayMs={100}>
            <div id="showcase" className="mt-12 max-w-5xl mx-auto card-surface overflow-hidden text-left shadow-card">
              <div className="px-4 sm:px-6 py-3.5 bg-slate-50/90 dark:bg-[#27272A]/70 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-[#D97706] border border-amber-200 dark:border-amber-800">
                    <Sparkles className="w-3 h-3" />
                    Interactive Preview
                  </span>
                  <span className="text-xs text-[#64748B] dark:text-[#A1A1AA] hidden sm:inline">
                    Attendance, intelligently simplified.
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#09090B]">
                  {(
                    [
                      { id: 'overview', label: 'Overall' },
                      { id: 'subjects', label: 'Subjects' },
                      { id: 'calculator', label: 'Calculator' },
                      { id: 'recording', label: 'Recording' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setShowcaseTab(t.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 ${
                        showcaseTab === t.id
                          ? 'bg-white dark:bg-[#18181B] text-[#4F46E5] dark:text-[#818CF8] shadow-sm scale-[1.02]'
                          : 'text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div key={showcaseTab} className="p-5 sm:p-8 animate-pageEnter">
                {showcaseTab === 'overview' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <div className="p-5 rounded-xl hero-card-surface space-y-2">
                      <p className="text-xs font-semibold uppercase text-[#64748B] dark:text-[#A1A1AA]">
                        Overall Attendance (Sample)
                      </p>
                      <p className="text-4xl font-extrabold text-[#059669] tabular-metrics">84.6%</p>
                      <div className="h-1.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                        <div className="h-full w-[84.6%] rounded-full bg-gradient-to-r from-[#4F46E5] to-[#10B981]" />
                      </div>
                      <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                        99 of 117 conducted lectures attended &middot; Good standing
                      </p>
                    </div>
                    <div className="p-5 rounded-xl elevated-surface space-y-2">
                      <p className="text-xs font-semibold uppercase text-[#64748B] dark:text-[#A1A1AA]">
                        Upcoming Lecture (Sample)
                      </p>
                      <p className="text-lg font-bold">Data Structures &amp; Algorithms</p>
                      <p className="text-xs text-[#4F46E5] dark:text-[#818CF8] font-semibold">
                        Starts in 18 mins &middot; Room CR-204
                      </p>
                    </div>
                    <div className="p-5 rounded-xl elevated-surface space-y-2">
                      <p className="text-xs font-semibold uppercase text-[#64748B] dark:text-[#A1A1AA]">
                        Web, PWA &amp; Android
                      </p>
                      <p className="text-sm font-semibold">Live PresenceGuard + Auto OTA</p>
                      <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                        Installable Android APK &amp; Web PWA sharing verified backend APIs on AWS.
                      </p>
                    </div>
                  </div>
                )}

                {showcaseTab === 'subjects' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {[
                      { code: 'CS301', name: 'Data Structures', pct: 65, status: 'Shortage', color: 'text-[#DC2626]', bar: 'bg-[#DC2626]' },
                      { code: 'CS302', name: 'Operating Systems', pct: 88, status: 'Good', color: 'text-[#059669]', bar: 'bg-gradient-to-r from-[#4F46E5] to-[#10B981]' },
                      { code: 'CS303', name: 'Computer Networks', pct: 92, status: 'Excellent', color: 'text-[#059669]', bar: 'bg-gradient-to-r from-[#4F46E5] to-[#10B981]' },
                    ].map((s) => (
                      <div key={s.code} className="p-4 rounded-xl elevated-surface space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">{s.code}</span>
                          <span className={`font-semibold ${s.color}`}>{s.status}</span>
                        </div>
                        <p className="font-semibold text-sm">{s.name}</p>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-zinc-700 overflow-hidden">
                          <div className={`h-full rounded-full ${s.bar}`} style={{ width: `${s.pct}%` }} />
                        </div>
                        <p className={`text-2xl font-bold tabular-metrics ${s.color}`}>{s.pct}%</p>
                      </div>
                    ))}
                  </div>
                )}

                {showcaseTab === 'calculator' && (
                  <div className="p-5 rounded-xl hero-card-surface flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase text-[#4F46E5] dark:text-[#818CF8]">
                        Sample Recovery Projection
                      </p>
                      <h3 className="text-lg font-bold">Data Structures is currently at 65% (13/20)</h3>
                      <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
                        Attend the next <strong>8 consecutive lectures</strong> to reach the 75% target.
                      </p>
                    </div>
                    <Link to="/register" className="btn-primary shrink-0">
                      <Calculator className="w-4 h-4" />
                      Try With Your Data
                    </Link>
                  </div>
                )}

                {showcaseTab === 'recording' && (
                  <div className="space-y-3">
                    <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">
                      Click buttons below to preview mobile-friendly classroom marking:
                    </p>
                    <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] border border-[#E2E8F0] dark:border-[#3F3F46] rounded-xl overflow-hidden">
                      {[
                        { roll: '01', name: 'Sample Student A' },
                        { roll: '02', name: 'Sample Student B' },
                        { roll: '03', name: 'Sample Student C' },
                        { roll: '04', name: 'Sample Student D' },
                      ].map((st) => (
                        <div key={st.roll} className="p-3 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium">
                            <span className="font-mono text-xs text-[#64748B] mr-2">#{st.roll}</span>
                            {st.name}
                          </span>
                          <div className="flex gap-1.5">
                            {(['present', 'late', 'absent'] as const).map((status) => {
                              const active = sampleMarks[st.roll] === status;
                              return (
                                <button
                                  key={status}
                                  type="button"
                                  onClick={() => setSampleMarks((m) => ({ ...m, [st.roll]: status }))}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition-all active:scale-95 ${
                                    active
                                      ? status === 'present'
                                        ? 'bg-[#059669] text-white border-[#059669] shadow-sm'
                                        : status === 'late'
                                        ? 'bg-[#D97706] text-white border-[#D97706] shadow-sm'
                                        : 'bg-[#DC2626] text-white border-[#DC2626] shadow-sm'
                                      : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B] hover:border-indigo-300'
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
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* Feature Bento Grid */}
      <section id="features" className="py-16 sm:py-20 border-t border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B]/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="max-w-2xl mb-12">
            <p className="text-xs font-bold uppercase tracking-widest text-[#4F46E5] dark:text-[#818CF8]">Capabilities</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight">
              Everything required for modern academic attendance
            </h2>
          </ScrollReveal>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURES.map((feat, idx) => {
              const Icon = feat.icon;
              return (
                <ScrollReveal key={feat.title} delayMs={idx * 55}>
                  <div className="interactive-card p-6 h-full group">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-50 to-emerald-50 dark:from-indigo-950/70 dark:to-emerald-950/40 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold">{feat.title}</h3>
                    <p className="mt-2 text-sm text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">{feat.desc}</p>
                  </div>
                </ScrollReveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Campus Workflows: From Class to Attendance Report */}
      <section id="how-it-works" className="py-16 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="text-center max-w-2xl mx-auto mb-12">
            <p className="text-xs font-bold uppercase tracking-widest text-[#4F46E5] dark:text-[#818CF8]">Campus Workflows</p>
            <h2 className="mt-2 font-display text-3xl font-bold">From class to attendance report</h2>
            <p className="mt-2 text-sm text-[#64748B] dark:text-[#A1A1AA]">
              Each session connects the timetable, faculty, subject, and student roster directly into dashboards, eligibility checks, and review queues.
            </p>
          </ScrollReveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                step: '01',
                title: 'Set up the term',
                desc: 'Administrators define departments, courses, semesters, divisions, and time slots, assign faculty, and verify student registrations.',
              },
              {
                step: '02',
                title: 'Record attendance',
                desc: 'Teachers mark rosters manually or start PresenceGuard with a 5-second rotating live QR, optional campus geofence, and device verification.',
              },
              {
                step: '03',
                title: 'Review exceptions',
                desc: 'Students submit supporting proof for corrections or leave. Leave exceeding 5 days escalates automatically from teacher to department head.',
              },
              {
                step: '04',
                title: 'Track progress',
                desc: 'Students inspect subject standing, compare against course eligibility thresholds, and model class targets with the Recovery Planner.',
              },
            ].map((item, idx) => (
              <ScrollReveal key={item.step} delayMs={idx * 75}>
                <div className="interactive-card p-6 space-y-3 h-full relative">
                  <div className="flex items-center justify-between">
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-[#4F46E5] to-[#6366F1] text-white font-mono text-xs font-bold flex items-center justify-center shadow-sm shadow-indigo-500/30">
                      {item.step}
                    </span>
                    {idx < 3 && (
                      <ArrowRight className="hidden lg:block w-4 h-4 text-indigo-300 dark:text-indigo-700 animate-beamFlow" />
                    )}
                  </div>
                  <h3 className="text-base font-bold">{item.title}</h3>
                  <p className="text-sm text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">{item.desc}</p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* Architecture & Security (Midnight Showcase from Summary PDF) */}
      <section id="architecture" className="py-16 sm:py-20 bg-[#0B1222] text-white border-y border-indigo-500/20 relative overflow-hidden">
        <div className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-indigo-500/15 blur-3xl animate-floatSlow" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 w-96 h-96 rounded-full bg-emerald-500/10 blur-3xl animate-floatAlt" />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <ScrollReveal className="max-w-2xl space-y-2">
            <p className="text-xs font-bold uppercase tracking-widest text-[#818CF8]">Architecture &amp; Security</p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
              Verified end-to-end request pipeline
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              The web platform, PWA, and Capacitor Android app share one authenticated Node.js API backed by AWS Amplify and PostgreSQL Row-Level Security.
            </p>
          </ScrollReveal>

          <ScrollReveal delayMs={90}>
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-4">
              <div className="rounded-2xl border border-indigo-400/25 bg-white/5 backdrop-blur p-5 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#818CF8]">
                  <Smartphone className="w-4 h-4" /> Client Layer
                </span>
                <p className="text-base font-bold">Web &amp; Android</p>
                <p className="text-xs text-slate-300">React, TypeScript, Vite, Tailwind CSS &amp; Capacitor 8 native plugins</p>
              </div>

              <div className="hidden md:flex items-center justify-center px-1">
                <ArrowRight className="w-5 h-5 text-[#10B981] animate-beamFlow" />
              </div>

              <div className="rounded-2xl border border-indigo-400/40 bg-gradient-to-br from-indigo-600/25 to-indigo-900/25 backdrop-blur p-5 space-y-1.5 shadow-lg shadow-indigo-950/40">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#10B981]">
                  <Server className="w-4 h-4" /> Auth &amp; Policy Gate
                </span>
                <p className="text-base font-bold">Amplify Server API</p>
                <p className="text-xs text-slate-300">Next.js + Node.js checks session, CSRF, MFA &amp; role ownership</p>
              </div>

              <div className="hidden md:flex items-center justify-center px-1">
                <ArrowRight className="w-5 h-5 text-[#10B981] animate-beamFlow" />
              </div>

              <div className="rounded-2xl border border-emerald-400/25 bg-white/5 backdrop-blur p-5 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#10B981]">
                  <Database className="w-4 h-4" /> Persistent Store
                </span>
                <p className="text-base font-bold">PostgreSQL &amp; Storage</p>
                <p className="text-xs text-slate-300">59 RLS-enabled tables, encrypted docs, audit logs &amp; Redis caching</p>
              </div>
            </div>
          </ScrollReveal>

          <ScrollReveal delayMs={150}>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#818CF8]">Access Controls</p>
                <p className="text-sm text-slate-200 leading-relaxed">
                  Independent Argon2id password hashing, HttpOnly session cookies, CSRF validation, Brevo email OTP, TOTP MFA, PKCE browser flows, and hardware-backed Android Keystore device keys.
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#10B981]">Why Server Checks Matter</p>
                <p className="text-sm text-slate-200 leading-relaxed">
                  Every API route verifies the caller&apos;s session and resource scope before accessing PostgreSQL, so client credentials alone can never read or modify protected academic records.
                </p>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* Access By 5 Campus Roles Section */}
      <section id="about" className="py-16 sm:py-20 border-b border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B]/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="text-center max-w-2xl mx-auto mb-12">
            <p className="text-xs font-bold uppercase tracking-widest text-[#4F46E5] dark:text-[#818CF8]">Access By Role</p>
            <h2 className="mt-2 font-display text-3xl font-bold">Five purpose-built campus portals</h2>
          </ScrollReveal>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: Building2,
                title: 'Administrator',
                points: [
                  'Academic setup across departments, courses, semesters & slots.',
                  'Account approvals, faculty invitations & institutional policy.',
                  'Campus geofencing, security center & permanent audit logs.',
                ],
              },
              {
                icon: UserCheck,
                title: 'Teacher',
                points: [
                  'One-tap manual marking or PresenceGuard 5s rotating QR.',
                  'Save drafts safely & prevent duplicate session writes.',
                  'Review student leave & attendance correction requests.',
                ],
              },
              {
                icon: GraduationCap,
                title: 'Student',
                points: [
                  'Subject-wise progress bars, history & eligibility tracking.',
                  'Smart Recovery Planner & attendance threshold modeling.',
                  'Leave applications with proof upload & fine tracking.',
                ],
              },
              {
                icon: Users,
                title: 'Department Head (HOD)',
                points: [
                  'Department-wide compliance metrics and faculty session telemetry.',
                  'Multi-tier approval queue for leaves exceeding 5 days.',
                  'Department announcements and scoped CSV/PDF reports.',
                ],
              },
              {
                icon: ShieldCheck,
                title: 'Guardian (Parent)',
                points: [
                  'Verified read-only monitoring for linked student records.',
                  'Live visibility into attendance standing and shortages.',
                  'Approved leave history and fine notices in one view.',
                ],
              },
            ].map((card, idx) => {
              const Icon = card.icon;
              return (
                <ScrollReveal key={card.title} delayMs={idx * 60}>
                  <div className="interactive-card p-6 space-y-4 h-full">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center">
                        <Icon className="w-5 h-5" />
                      </div>
                      <h3 className="text-lg font-bold">{card.title}</h3>
                    </div>
                    <ul className="space-y-2.5 text-sm text-[#64748B] dark:text-[#A1A1AA]">
                      {card.points.map((pt) => (
                        <li key={pt} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </ScrollReveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Android App Download Section */}
      {!nativeApp && <AndroidAppDownloadSection />}

      {/* FAQ Section */}
      <section id="faq" className="py-16 sm:py-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-3xl font-bold text-center mb-10">Frequently Asked Questions</h2>
          <div className="space-y-3">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="card-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 font-semibold text-sm sm:text-base"
                  >
                    <span>{item.q}</span>
                    <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Request Demo & Institutional Contact */}
      <section id="request-demo" className="py-16 sm:py-20 bg-slate-50 dark:bg-[#18181B]/40 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-5 gap-8 items-start">
          <div className="lg:col-span-2 space-y-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[#4F46E5]">Institutional Onboarding</p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold">Request a Platform Walkthrough</h2>
            <p className="text-sm text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">
              Coordinate with our engineering team to evaluate Attendify across student, teacher, HOD, guardian, and institutional admin workflows.
            </p>
            <div className="p-4 rounded-xl card-surface text-xs space-y-1.5">
              <p className="font-semibold">Included in Enterprise Evaluation:</p>
              <p className="text-[#64748B]">&bull; Theory, Practical &amp; Batch tracking</p>
              <p className="text-[#64748B]">&bull; Configurable Fine Policies &amp; Exam Eligibility</p>
              <p className="text-[#64748B]">&bull; Optional QR Check-In &amp; HOD Coordination</p>
            </div>
          </div>

          <div className="lg:col-span-3 card-surface p-6">
            {demoSubmitted ? (
              <div className="py-8 text-center space-y-3">
                <CheckCircle2 className="w-10 h-10 text-[#059669] mx-auto" />
                <h3 className="font-bold text-lg">Demo Request Received</h3>
                <p className="text-sm text-[#64748B]">Thank you for reaching out. Your institutional request has been logged.</p>
                <button type="button" onClick={() => setDemoSubmitted(false)} className="btn-secondary text-xs">
                  Submit Another Inquiry
                </button>
              </div>
            ) : (
              <form onSubmit={handleDemoSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={demoForm.full_name}
                      onChange={(e) => setDemoForm((f) => ({ ...f, full_name: e.target.value }))}
                      placeholder="Prof. Ananya Kulkarni"
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Institutional Email</label>
                    <input
                      type="email"
                      required
                      value={demoForm.email}
                      onChange={(e) => setDemoForm((f) => ({ ...f, email: e.target.value }))}
                      placeholder="name@college.edu"
                      className="input-field"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Institution Name</label>
                    <input
                      type="text"
                      value={demoForm.institution_name}
                      onChange={(e) => setDemoForm((f) => ({ ...f, institution_name: e.target.value }))}
                      placeholder="Campus / Institute Name"
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Role / Designation</label>
                    <input
                      type="text"
                      value={demoForm.role_title}
                      onChange={(e) => setDemoForm((f) => ({ ...f, role_title: e.target.value }))}
                      className="input-field"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Requirements / Message</label>
                  <textarea
                    required
                    rows={3}
                    value={demoForm.message}
                    onChange={(e) => setDemoForm((f) => ({ ...f, message: e.target.value }))}
                    placeholder="Department size, semester policies, or questions..."
                    className="input-field"
                  />
                </div>
                <button type="submit" disabled={sendingDemo} className="btn-primary w-full">
                  {sendingDemo ? 'Submitting...' : 'Request Demo'}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="py-16 border-t border-[#E2E8F0] dark:border-[#3F3F46] bg-[#0F172A] dark:bg-[#18181B] text-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-6">
          <h2 className="font-display text-3xl sm:text-4xl font-bold">
            Stay informed. Stay consistent. Stay ahead.
          </h2>
          <p className="text-sm sm:text-base text-slate-300 max-w-xl mx-auto">
            Connect with your institution’s live attendance platform from desktop or mobile.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link to="/register" className="btn-primary px-6 py-3 text-base">
              Get Started with Attendify
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-white font-medium px-6 py-3 text-base transition-colors"
            >
              Sign In
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#09090B] py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <BrandLogo showTagline />
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">
            <a href="#features" className="hover:text-[#4F46E5]">Product</a>
            <Link to="/help" className="hover:text-[#4F46E5]">Help Center</Link>
            <Link to="/contact" className="hover:text-[#4F46E5]">Contact</Link>
            <Link to="/privacy" className="hover:text-[#4F46E5]">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-[#4F46E5]">Terms of Use</Link>
          </div>
          <div className="text-xs text-[#64748B] dark:text-[#A1A1AA] md:text-right space-y-1">
            <p>&copy; {new Date().getFullYear()} Attendify. All rights reserved.</p>
            <p>
              Designed &amp; engineered by <strong className="text-[#0F172A] dark:text-[#FAFAFA]">Parth Deshmukh</strong>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
