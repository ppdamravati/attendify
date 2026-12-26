import React, { useEffect, useRef, useState } from 'react';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ScrollReveal({
  children,
  className = '',
  delayMs = 0,
  variant = 'up',
}: {
  children: React.ReactNode;
  className?: string;
  delayMs?: number;
  variant?: 'up' | 'scale' | 'fade';
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return true;
    }
    return prefersReducedMotion();
  });

  useEffect(() => {
    if (visible || typeof IntersectionObserver === 'undefined') return;
    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  const hiddenTransform =
    variant === 'scale'
      ? 'opacity-0 translate-y-3 scale-[0.97]'
      : variant === 'fade'
      ? 'opacity-0'
      : 'opacity-0 translate-y-5';

  return (
    <div
      ref={ref}
      data-revealed={visible ? 'true' : 'false'}
      style={delayMs > 0 ? { transitionDelay: `${delayMs}ms` } : undefined}
      className={`transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
        visible ? 'opacity-100 translate-y-0 scale-100' : hiddenTransform
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function AnimatedNumber({
  value,
  suffix = '',
  durationMs = 700,
}: {
  value: number;
  suffix?: string;
  durationMs?: number;
}) {
  const [display, setDisplay] = useState(() => {
    if (typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined' || prefersReducedMotion()) {
      return value;
    }
    return 0;
  });

  useEffect(() => {
    if (typeof requestAnimationFrame === 'undefined' || prefersReducedMotion() || value <= 0) {
      setDisplay(value);
      return;
    }

    let rafId = 0;
    const startMs = performance.now();
    const tick = (now: number) => {
      const elapsed = now - startMs;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(eased * value));
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  return (
    <span className="tabular-metrics">
      {display}
      {suffix}
    </span>
  );
}
