export function BrandLogo({
  compact = false,
  showTagline = false,
}: {
  compact?: boolean;
  showTagline?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none group">
      <svg
        width="36"
        height="36"
        viewBox="0 0 512 512"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="w-9 h-9 shrink-0 rounded-xl shadow-sm shadow-indigo-500/25 transition-transform duration-300 group-hover:scale-105"
      >
        <rect width="512" height="512" rx="112" fill="#4F46E5" />
        <path
          d="M168 378L256 132L344 378"
          stroke="white"
          strokeWidth="36"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M204 294L244 334L336 226"
          stroke="#818CF8"
          strokeWidth="34"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="336" cy="226" r="22" fill="#059669" stroke="white" strokeWidth="8" />
      </svg>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="font-display text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#FAFAFA]">
            Attendify
          </span>
          <span className="text-[10px] font-medium tracking-wide text-[#64748B] dark:text-[#A1A1AA]">
            {showTagline ? 'Your classroom. Connected.' : 'Academic Platform'}
          </span>
        </div>
      )}
    </div>
  );
}

export function BrandedLoader({ message = 'Loading Attendify...' }: { message?: string }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#09090B] relative overflow-hidden">
      <div className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-indigo-500/15 blur-3xl animate-floatSlow" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-emerald-500/15 blur-3xl animate-floatAlt" />
      <div className="relative flex flex-col items-center gap-4 animate-pageEnter">
        <div className="scale-110">
          <BrandLogo showTagline />
        </div>
        <div className="w-44 h-1.5 rounded-full bg-slate-200 dark:bg-[#27272A] overflow-hidden">
          <div className="h-full w-20 rounded-full bg-gradient-to-r from-[#4F46E5] via-[#818CF8] to-[#10B981] animate-loaderSlide" />
        </div>
        <p className="text-xs font-medium text-[#64748B] dark:text-[#A1A1AA]">{message}</p>
      </div>
    </div>
  );
}
