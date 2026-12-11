import { CheckCircle2 } from 'lucide-react';

export function BrandLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#6366F1] flex items-center justify-center shadow-sm">
        <CheckCircle2 className="w-5 h-5 text-white" strokeWidth={2.5} />
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="text-lg font-bold tracking-tight text-[#0F172A] dark:text-white">Attendify</span>
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            Academic Cloud
          </span>
        </div>
      )}
    </div>
  );
}
