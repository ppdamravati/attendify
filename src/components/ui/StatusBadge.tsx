import { CheckCircle2, AlertTriangle, XCircle, Clock, ShieldCheck, Info } from 'lucide-react';

type BadgeTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

const toneClasses: Record<BadgeTone, string> = {
  success:
    'bg-emerald-50 text-[#059669] border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60',
  danger:
    'bg-red-50 text-[#DC2626] border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/60',
  warning:
    'bg-amber-50 text-[#D97706] border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60',
  info:
    'bg-indigo-50 text-[#4F46E5] border-indigo-200 dark:bg-indigo-950/60 dark:text-[#818CF8] dark:border-indigo-800/60',
  neutral:
    'bg-slate-100 text-[#64748B] border-[#E2E8F0] dark:bg-[#27272A] dark:text-[#A1A1AA] dark:border-[#3F3F46]',
};

export function StatusBadge({ status, label }: { status?: string | null; label?: string }) {
  const safeStatus = typeof status === 'string' && status.trim() ? status : 'system';
  const normalized = safeStatus.toLowerCase();
  let tone: BadgeTone = 'neutral';
  let Icon = Info;

  if (['present', 'safe', 'excellent', 'good', 'approved', 'verified', 'submitted', 'active', 'accepted'].includes(normalized)) {
    tone = 'success';
    Icon = CheckCircle2;
  } else if (['absent', 'shortage', 'rejected', 'cancelled', 'suspended', 'revoked', 'expired'].includes(normalized)) {
    tone = 'danger';
    Icon = XCircle;
  } else if (['late', 'warning', 'at_risk', 'pending', 'rescheduled', 'under_review'].includes(normalized)) {
    tone = 'warning';
    Icon = AlertTriangle;
  } else if (['approved_leave', 'awaiting_hod', 'scheduled', 'theory', 'practical', 'tutorial', 'locked', 'attendance'].includes(normalized)) {
    tone = 'info';
    Icon = normalized === 'approved_leave' ? ShieldCheck : Clock;
  }

  const displayLabel = (label ?? safeStatus).replace(/_/g, ' ');

  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize whitespace-nowrap ${toneClasses[tone]}`}
    >
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{displayLabel}</span>
    </span>
  );
}
