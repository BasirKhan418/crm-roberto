'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref, type UIEventHandler } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

interface HorizontalScrollAreaProps {
  children: ReactNode;
  /** Classes of the scrolling element (e.g. `md:overflow-x-auto` to scroll only from md up). */
  className?: string;
  /** Classes of the inner content (give it a min width so it scrolls instead of squeezing). */
  contentClassName?: string;
  /** Accessible names of the arrow buttons. */
  labels: { left: string; right: string };
  /** Where the arrow buttons sit vertically: next to a header row at the top, or centred. */
  arrowsAt?: 'top' | 'center';
  /** Classes of the outer box (e.g. `h-full` when the area also scrolls vertically). */
  rootClassName?: string;
  /** Also receives the scrolling element (e.g. for a virtualised list that reads its scrollTop). */
  viewportRef?: Ref<HTMLDivElement>;
  onScroll?: UIEventHandler<HTMLDivElement>;
  /** Passed to the scrolling element. */
  'data-testid'?: string;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as { current: T | null }).current = value;
}

/**
 * Content wider than its column scrolls sideways (like the settings tab bar): soft edge shadows and
 * arrow buttons show when there is more on either side.
 */
export function HorizontalScrollArea({
  children,
  className,
  contentClassName,
  labels,
  arrowsAt = 'center',
  rootClassName,
  viewportRef,
  onScroll,
  'data-testid': testId,
}: HorizontalScrollAreaProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });

  const update = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setOverflow((previous) => (previous.left === left && previous.right === right ? previous : { left, right }));
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    update();
    element.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => {
      element.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [update]);

  const setRefs = useCallback(
    (element: HTMLDivElement | null) => {
      scrollRef.current = element;
      assignRef(viewportRef, element);
    },
    [viewportRef]
  );

  const scrollBy = (direction: 1 | -1) => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollBy({ left: direction * Math.max(200, element.clientWidth * 0.6), behavior: 'smooth' });
  };

  const arrowPosition = arrowsAt === 'top' ? 'top-1.5' : 'top-1/2 -translate-y-1/2';
  const arrowClass =
    'absolute z-20 flex size-8 items-center justify-center rounded-full border border-border/60 bg-background text-muted-foreground shadow-md transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className={cn('relative min-w-0', rootClassName)}>
      <div ref={setRefs} onScroll={onScroll} data-testid={testId} className={cn('min-w-0 overflow-x-auto overscroll-x-contain', className)}>
        <div className={contentClassName}>{children}</div>
      </div>

      {overflow.left ? (
        <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-slate-900/10 to-transparent" />
          <button type="button" onClick={() => scrollBy(-1)} aria-label={labels.left} className={cn(arrowClass, arrowPosition, 'left-1')}>
            <ChevronLeftIcon className="size-4" />
          </button>
        </>
      ) : null}
      {overflow.right ? (
        <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-slate-900/10 to-transparent" />
          <button type="button" onClick={() => scrollBy(1)} aria-label={labels.right} className={cn(arrowClass, arrowPosition, 'right-1')}>
            <ChevronRightIcon className="size-4" />
          </button>
        </>
      ) : null}
    </div>
  );
}
