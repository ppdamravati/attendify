import { useEffect, useId, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement | string, params: Record<string, unknown>) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  onVerify: (token: string) => void;
  onExpire?: () => void;
  resetSignal?: number;
  action?: string;
}

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() ?? '';

export function isTurnstileConfigured(): boolean {
  return Boolean(SITE_KEY && !SITE_KEY.includes('your-turnstile'));
}

export function TurnstileWidget({ onVerify, onExpire, resetSignal = 0, action }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const containerId = useId().replace(/:/g, '');
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!isTurnstileConfigured()) return;

    let cancelled = false;

    const renderWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore stale cleanup
        }
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: SITE_KEY,
        ...(action ? { action } : {}),
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        callback: (token: string) => onVerify(token),
        'expired-callback': () => onExpire?.(),
        'error-callback': () => setLoadFailed(true),
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>('script[data-turnstile="1"]');
      if (existingScript) {
        existingScript.addEventListener('load', renderWidget);
      } else {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.dataset.turnstile = '1';
        script.onload = renderWidget;
        script.onerror = () => setLoadFailed(true);
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore unmount cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [onVerify, onExpire, action]);

  useEffect(() => {
    if (resetSignal > 0 && widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset error
      }
    }
  }, [resetSignal]);

  if (!isTurnstileConfigured()) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#F8FAFC] dark:bg-[#27272A] border border-[#E2E8F0] dark:border-[#3F3F46] text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
        <ShieldCheck className="w-3.5 h-3.5 text-[#4F46E5] dark:text-[#818CF8] shrink-0" />
        <span>Server rate-limiting active (configure <code className="font-mono">VITE_TURNSTILE_SITE_KEY</code> to enable CAPTCHA widget).</span>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div id={containerId} ref={containerRef} className="min-h-[65px]" />
      {loadFailed && (
        <p className="text-[11px] text-[#DC2626]">
          Security challenge failed to load. Check network blockers and refresh.
        </p>
      )}
    </div>
  );
}
