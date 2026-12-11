type BadgeTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

const toneClasses: Record<BadgeTone, string> = {
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60',
  danger: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/60',
  warning: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60',
  info: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const normalized = status.toLowerCase();
  let tone: BadgeTone = 'neutral';

  if (['present', 'safe', 'approved', 'verified', 'submitted', 'active'].includes(normalized)) {
    tone = 'success';
  } else if (['absent', 'shortage', 'rejected', 'cancelled', 'suspended'].includes(normalized)) {
    tone = 'danger';
  } else if (['late', 'warning', 'pending', 'rescheduled'].includes(normalized)) {
    tone = 'warning';
  } else if (['scheduled', 'theory', 'practical', 'tutorial', 'locked'].includes(normalized)) {
    tone = 'info';
  }

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${toneClasses[tone]}`}
    >
      {label ?? status}
    </span>
  );
}
