import React from 'react';
import { Inbox, AlertCircle } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  description: string;
  action?: React.ReactNode;
  variant?: 'empty' | 'error';
  icon?: React.ReactNode;
}

export function EmptyState({
  title,
  description,
  action,
  variant = 'empty',
  icon,
}: EmptyStateProps) {
  return (
    <div className="card-surface p-10 text-center flex flex-col items-center justify-center">
      <div
        className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-4 ${
          variant === 'error'
            ? 'bg-red-50 text-[#EF4444] dark:bg-red-950/50'
            : 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/50'
        }`}
      >
        {icon ?? (variant === 'error' ? <AlertCircle className="w-6 h-6" /> : <Inbox className="w-6 h-6" />)}
      </div>
      <h3 className="text-base font-semibold text-[#0F172A] dark:text-slate-100">{title}</h3>
      <p className="mt-1.5 text-sm text-[#64748B] dark:text-slate-400 max-w-md">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
