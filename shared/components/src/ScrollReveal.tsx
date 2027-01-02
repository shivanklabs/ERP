import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

export interface ScrollRevealProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  as?: 'div' | 'section';
  delayMs?: number;
  once?: boolean;
}

/**
 * Purpose: Smoothly reveal content top-to-bottom as it enters the viewport using GPU-only transform + opacity.
 * Inputs: children, optional className/style, tag (`div` | `section`), delayMs (capped <= 240ms), and once flag (default true).
 * Outputs: Accessible wrapper element carrying `.flow-reveal` and `.is-visible` once revealed.
 * Side Effects: Registers a native IntersectionObserver (fails open immediately when unavailable or reduced-motion matches).
 */
export function ScrollReveal({
  children,
  className = '',
  style,
  as = 'div',
  delayMs = 0,
  once = true,
}: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(() => {
    if (typeof window === 'undefined') return true;
    if (typeof window.IntersectionObserver !== 'function') return true;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
    return false;
  });

  useEffect(() => {
    if (visible && once) return undefined;
    const node = ref.current;
    if (!node || typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') {
      setVisible(true);
      return undefined;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return undefined;
    }

    const observer = new window.IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (once) observer.unobserve(entry.target);
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [once, visible]);

  const clampedDelay = Math.max(0, Math.min(240, Math.round(delayMs)));
  const mergedStyle: CSSProperties =
    clampedDelay > 0 ? { ...style, transitionDelay: `${clampedDelay}ms` } : (style ?? {});
  const classes = `flow-reveal${visible ? ' is-visible' : ''}${className ? ` ${className}` : ''}`;

  if (as === 'section') {
    return (
      <section ref={ref} className={classes} style={mergedStyle}>
        {children}
      </section>
    );
  }
  return (
    <div ref={ref} className={classes} style={mergedStyle}>
      {children}
    </div>
  );
}
