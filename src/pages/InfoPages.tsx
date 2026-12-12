import { Link } from 'react-router-dom';
import { ArrowLeft, HelpCircle, Mail, ShieldCheck, FileText } from 'lucide-react';
import { BrandLogo } from '../components/ui/BrandLogo';

function PublicInfoShell({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#09090B] text-[#0F172A] dark:text-[#FAFAFA]">
      <header className="border-b border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#18181B]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/">
            <BrandLogo />
          </Link>
          <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] hover:text-[#4F46E5]">
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </Link>
        </div>
      </header>
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="card-surface p-6 sm:p-10 space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-[#E2E8F0] dark:border-[#3F3F46]">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] flex items-center justify-center">
              <Icon className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-bold">{title}</h1>
          </div>
          <div className="space-y-4 text-sm text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <PublicInfoShell title="Privacy Policy" icon={ShieldCheck}>
      <p>
        Attendify processes institutional academic data—including student enrollment records, timetable schedules, and lecture attendance logs—solely for educational administration and student participation tracking.
      </p>
      <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#FAFAFA]">Data Isolation &amp; Security</h2>
      <p>
        All records are protected by PostgreSQL Row Level Security (RLS). Students can access only their own records, teachers can view only their assigned classes, and administrators govern records within their institution. Private attendance data is never cached insecurely in offline service worker storage.
      </p>
    </PublicInfoShell>
  );
}

export function TermsPage() {
  return (
    <PublicInfoShell title="Terms of Use" icon={FileText}>
      <p>
        Access to Attendify is restricted to authorized students, faculty, and administrators of participating academic institutions.
      </p>
      <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#FAFAFA]">Academic Integrity</h2>
      <p>
        Users must maintain accurate institutional credentials. Attendance modification requests must state truthful reasons and are permanently logged in the institutional audit trail.
      </p>
    </PublicInfoShell>
  );
}

export function HelpCenterPage() {
  return (
    <PublicInfoShell title="Help Center" icon={HelpCircle}>
      <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#FAFAFA]">Signing In</h2>
      <p>
        Use the single <Link to="/login" className="text-[#4F46E5] hover:underline">Sign In</Link> page with your institutional email and password. Attendify automatically routes you to your Student, Teacher, or Administrator workspace.
      </p>
      <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#FAFAFA]">Student Verification &amp; Faculty Invitations</h2>
      <p>
        New students can register at <Link to="/register" className="text-[#4F46E5] hover:underline">Create Student Account</Link>. Faculty accounts are provisioned through secure administrator invitations.
      </p>
    </PublicInfoShell>
  );
}

export function ContactPage() {
  return (
    <PublicInfoShell title="Contact Support" icon={Mail}>
      <p>
        For institutional onboarding, enrollment verification, or account assistance, contact your college academic coordinator or IT administrator.
      </p>
      <p>
        If you already have an account and need to correct an attendance record, sign in and submit a Correction Request directly from your Attendance History.
      </p>
    </PublicInfoShell>
  );
}
