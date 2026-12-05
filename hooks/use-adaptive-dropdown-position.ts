import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

type DropdownDirection = 'up' | 'down';

interface AdaptiveDropdownOptions {
  open: boolean;
  preferredMaxHeight?: number;
  viewportPadding?: number;
  gap?: number;
  allowUpward?: boolean;
  /**
   * 'fixed' places the list against the window instead of its parent, so a scrolling parent
   * (e.g. a table that scrolls sideways) can't cut it off. Default 'absolute'.
   */
  strategy?: 'absolute' | 'fixed';
}

interface AdaptiveDropdownState {
  direction: DropdownDirection;
  style: CSSProperties;
}

function readSafeAreaInset(name: '--app-safe-area-top' | '--app-safe-area-bottom') {
  if (typeof window === 'undefined') {
    return 0;
  }

  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name);
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The nearest ancestor that a `position: fixed` element is placed in instead of the window, if any. */
function fixedContainingBlock(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (
      style.transform !== 'none' ||
      style.translate !== 'none' ||
      style.scale !== 'none' ||
      style.rotate !== 'none' ||
      style.perspective !== 'none' ||
      style.filter !== 'none' ||
      style.backdropFilter !== 'none' ||
      /transform|filter|perspective/.test(style.willChange) ||
      /paint|layout|strict|content/.test(style.contain)
    ) {
      return node;
    }
  }
  return null;
}

export function useAdaptiveDropdownPosition(
  anchorRef: RefObject<HTMLElement | null>,
  {
    open,
    preferredMaxHeight = 320,
    viewportPadding = 8,
    gap = 8,
    allowUpward = true,
    strategy = 'absolute',
  }: AdaptiveDropdownOptions
): AdaptiveDropdownState {
  const [state, setState] = useState<AdaptiveDropdownState>({
    direction: 'down',
    style: {
      top: `calc(100% + ${gap}px)`,
      maxHeight: preferredMaxHeight,
    },
  });

  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    let recheckTimer: ReturnType<typeof setTimeout> | null = null;

    function updatePosition() {
      const anchor = anchorRef.current;
      if (!anchor) {
        return;
      }

      const rect = anchor.getBoundingClientRect();
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const safeTop = readSafeAreaInset('--app-safe-area-top');
      const safeBottom = readSafeAreaInset('--app-safe-area-bottom');
      const topBoundary = viewportPadding + safeTop;
      const bottomBoundary = viewportHeight - viewportPadding - safeBottom;
      const spaceAbove = Math.max(0, rect.top - topBoundary - gap);
      const spaceBelow = Math.max(0, bottomBoundary - rect.bottom - gap);
      const minimumUsableBelowSpace = Math.min(preferredMaxHeight, 140);
      const openUpward =
        allowUpward && spaceBelow < minimumUsableBelowSpace && spaceAbove > spaceBelow + 48;
      const availableSpace = openUpward ? spaceAbove : spaceBelow;
      const maxHeight = Math.max(0, Math.min(preferredMaxHeight, availableSpace));

      if (strategy === 'fixed') {
        // A transformed ancestor (e.g. a dialog) becomes the box a fixed element is placed in.
        const box = fixedContainingBlock(anchor);
        const boxLeft = box ? box.getBoundingClientRect().left : 0;
        const boxTop = box ? box.getBoundingClientRect().top : 0;
        const boxBottom = box ? box.getBoundingClientRect().bottom : window.innerHeight;
        setState({
          direction: openUpward ? 'up' : 'down',
          style: {
            position: 'fixed',
            left: rect.left - boxLeft,
            right: 'auto',
            width: rect.width,
            maxHeight,
            ...(openUpward
              ? { top: 'auto', bottom: boxBottom - rect.top + gap }
              : { top: rect.bottom + gap - boxTop, bottom: 'auto' }),
          },
        });
        return;
      }

      setState({
        direction: openUpward ? 'up' : 'down',
        style: openUpward
          ? {
              bottom: `calc(100% + ${gap}px)`,
              maxHeight,
            }
          : {
              top: `calc(100% + ${gap}px)`,
              maxHeight,
            },
      });
    }

    updatePosition();
    recheckTimer = setTimeout(updatePosition, 420);

    const viewport = window.visualViewport;

    window.addEventListener('resize', updatePosition);
    document.addEventListener('scroll', updatePosition, true);
    viewport?.addEventListener('resize', updatePosition);
    viewport?.addEventListener('scroll', updatePosition);

    return () => {
      if (recheckTimer) {
        clearTimeout(recheckTimer);
      }
      window.removeEventListener('resize', updatePosition);
      document.removeEventListener('scroll', updatePosition, true);
      viewport?.removeEventListener('resize', updatePosition);
      viewport?.removeEventListener('scroll', updatePosition);
    };
  }, [allowUpward, anchorRef, gap, open, preferredMaxHeight, strategy, viewportPadding]);

  return state;
}