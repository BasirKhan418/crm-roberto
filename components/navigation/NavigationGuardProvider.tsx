'use client';

/**
 * Client spec 21 Dec 2026 §1.1 (G1) — protection against data loss, everywhere.
 *
 * One provider for the whole CRM frame. Any screen with an editable form registers a guard
 * (useUnsavedChangesGuard). While a registered guard is dirty, every way out of the screen asks first:
 * - internal links (sidebar, header, breadcrumbs, any <a href>) — caught by one capture-phase click listener;
 * - router pushes made through `guardedPush` (header back button, form "Retour" buttons);
 * - module tab changes that call `requestLeave`;
 * - the browser Back button (a guard history entry, as the quote form already did);
 * - closing / refreshing the tab (the browser's own `beforeunload` prompt: browsers do not allow a custom
 *   window there).
 * The window has 3 buttons: « Enregistrer et quitter » · « Quitter sans enregistrer » (red) ·
 * « Rester sur la page » (focused by default). Client report 28 Dec 2026 BUG-12: it stays until one of these buttons is
 * pressed on purpose — Escape, a key still held down, a double click, a refresh of the screen behind it or a save that
 * failed never close it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { isLeftoverPress } from '@/components/navigation/leave-question';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';

export type NavigationGuard = {
  /** True while the screen holds changes that are not saved. */
  isDirty: () => boolean;
  /** Saves the screen; resolves true when saved (false keeps the user on the page, e.g. validation errors). */
  save?: () => Promise<boolean>;
  /** Called when the person chose to stay (e.g. to show the field that prevented the save). */
  stayed?: () => void;
};

type NavigationGuardContextValue = {
  register: (guard: NavigationGuard) => () => void;
  /** Runs `proceed` at once when nothing is dirty, otherwise after the user chose to leave. */
  /** `guard`: ask for that guard only (a window that closes, whatever the page behind it holds). */
  requestLeave: (proceed: () => void, guard?: NavigationGuard) => void;
  /** router.push behind the guard. */
  guardedPush: (url: string) => void;
  /** True when a registered guard is dirty. */
  hasUnsavedChanges: () => boolean;
};

const NavigationGuardContext = createContext<NavigationGuardContextValue | null>(null);

const HISTORY_MARK = '__robyUnsavedGuard';

/** The end of the gesture that opened the window is not an answer. */
function ignoreLeftoverPress(event: SyntheticEvent) {
  const native = event.nativeEvent as KeyboardEvent | MouseEvent;
  if (!isLeftoverPress(native)) return;
  // Moving with a held Tab key stays possible.
  if (native instanceof KeyboardEvent && native.key === 'Tab') return;
  event.preventDefault();
  event.stopPropagation();
}

export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `unsavedGuard.${key}`);
  const guards = useRef(new Set<NavigationGuard>());
  const pending = useRef<(() => void) | null>(null);
  /** The guard the open question is about, and whether only that one is left (a closing window). */
  const asked = useRef<{ guard: NavigationGuard; only: boolean } | null>(null);
  const historyMarked = useRef(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [canSave, setCanSave] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const pathname = usePathname();

  // After the user chose to leave, nothing asks again until the navigation happened (or 2 s for a closing modal).
  const suppressedUntil = useRef(0);
  const dirtyGuard = useCallback((): NavigationGuard | null => {
    if (Date.now() < suppressedUntil.current) return null;
    // Last registered first: a window over the page is saved (or left) before the page itself.
    for (const guard of [...guards.current].reverse()) {
      try {
        if (guard.isDirty()) return guard;
      } catch {
        // A guard of an unmounting screen: ignore it.
      }
    }
    return null;
  }, []);

  const ask = useCallback((proceed: () => void, only?: NavigationGuard) => {
    const guard = only ? (Date.now() < suppressedUntil.current ? null : only.isDirty() ? only : null) : dirtyGuard();
    if (!guard) {
      // Nothing left to lose: a question still open about it has no object any more.
      if (pending.current && (!asked.current || !only || asked.current.guard === only)) {
        pending.current = null;
        asked.current = null;
        setOpen(false);
      }
      proceed();
      return;
    }
    pending.current = proceed;
    asked.current = { guard, only: Boolean(only) };
    setCanSave(Boolean(guard.save));
    setSaveFailed(false);
    setOpen(true);
  }, [dirtyGuard]);

  const register = useCallback((guard: NavigationGuard) => {
    guards.current.add(guard);
    return () => {
      guards.current.delete(guard);
    };
  }, []);

  const guardedPush = useCallback((url: string) => ask(() => router.push(url)), [ask, router]);

  // A new screen: guards of the old one are gone; the suppression window ends.
  useEffect(() => {
    suppressedUntil.current = 0;
  }, [pathname]);

  // Internal links: one listener in the capture phase sees every click on an <a href> before Next's Link does.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download') || anchor.dataset.skipUnsavedGuard === 'true') return;
      const href = anchor.getAttribute('href') ?? '';
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      // Same page (only the hash changes): nothing is lost.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!dirtyGuard()) return;
      event.preventDefault();
      event.stopPropagation();
      ask(() => router.push(`${url.pathname}${url.search}${url.hash}`));
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [ask, dirtyGuard, router]);

  // Closing or refreshing the tab: the browser shows its own confirmation.
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirtyGuard()) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyGuard]);

  // Browser Back: a guard history entry is added the first time a screen becomes dirty. Going back lands on
  // the same URL; the entry is put back and the window opens. Leaving goes back past both entries.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (historyMarked.current || !dirtyGuard()) return;
      historyMarked.current = true;
      window.history.pushState({ ...(window.history.state ?? {}), [HISTORY_MARK]: true }, '');
    }, 400);
    function onPopState() {
      if (!historyMarked.current) return;
      if (!dirtyGuard()) {
        historyMarked.current = false;
        return;
      }
      window.history.pushState({ ...(window.history.state ?? {}), [HISTORY_MARK]: true }, '');
      ask(() => {
        historyMarked.current = false;
        window.history.go(-2);
      });
    }
    window.addEventListener('popstate', onPopState);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('popstate', onPopState);
    };
  }, [ask, dirtyGuard]);

  const leave = useCallback(() => {
    const proceed = pending.current;
    const window = asked.current?.only;
    pending.current = null;
    asked.current = null;
    setOpen(false);
    // The screen is left on purpose: the navigation (or the closing form) is not asked again. A window that closes
    // only needs its own closing handler to pass: the page behind it stays protected.
    suppressedUntil.current = Date.now() + (window ? 300 : 2000);
    proceed?.();
  }, []);

  const stay = useCallback(() => {
    const guard = asked.current?.guard;
    pending.current = null;
    asked.current = null;
    setOpen(false);
    guard?.stayed?.();
  }, []);

  const saveAndLeave = useCallback(async () => {
    const guard = asked.current?.guard ?? dirtyGuard();
    const save = guard?.save;
    if (!guard || !save) {
      leave();
      return;
    }
    setSaving(true);
    setSaveFailed(false);
    try {
      const ok = await save();
      // Leaving the page: the window is saved, the page behind it may hold changes of its own.
      const next = ok && !asked.current?.only ? dirtyGuard() : null;
      if (ok && next && next !== guard) {
        asked.current = { guard: next, only: false };
        setCanSave(Boolean(next.save));
      } else if (ok) leave();
      // The window stays and says so: closing it here looked as if it had disappeared by itself.
      else setSaveFailed(true);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }, [dirtyGuard, leave]);

  const value = useMemo<NavigationGuardContextValue>(
    () => ({ register, requestLeave: ask, guardedPush, hasUnsavedChanges: () => Boolean(dirtyGuard()) }),
    [ask, dirtyGuard, guardedPush, register],
  );

  return (
    <NavigationGuardContext.Provider value={value}>
      {children}
      {/* No onOpenChange: only the three buttons answer (Escape and any other request to close are ignored). */}
      <AlertDialog open={open}>
        <AlertDialogContent
          showCloseButton={false}
          className="max-w-md pr-5"
          data-testid="unsaved-changes-dialog"
          onEscapeKeyDown={(event) => event.preventDefault()}
          onClickCapture={ignoreLeftoverPress}
          onKeyDownCapture={ignoreLeftoverPress}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangleIcon className="size-5 shrink-0 text-amber-700" aria-hidden />
              {t('title')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm leading-relaxed">{t('description')}</AlertDialogDescription>
          </AlertDialogHeader>
          {saveFailed ? (
            <p role="alert" className="text-sm text-destructive" data-testid="unsaved-save-failed">
              {t('saveFailed')}
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            {canSave ? (
              <Button type="button" className="h-auto min-h-10 w-full whitespace-normal" disabled={saving} onClick={() => void saveAndLeave()} data-testid="unsaved-save-leave">
                {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {t('saveAndLeave')}
              </Button>
            ) : null}
            <Button type="button" variant="destructive" className="h-auto min-h-10 w-full whitespace-normal" disabled={saving} onClick={leave} data-testid="unsaved-leave">
              {t('leaveWithoutSaving')}
            </Button>
            <AlertDialogCancel asChild>
              <Button type="button" variant="outline" className="h-auto min-h-10 w-full whitespace-normal" disabled={saving} onClick={stay} data-testid="unsaved-stay">
                {t('stay')}
              </Button>
            </AlertDialogCancel>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </NavigationGuardContext.Provider>
  );
}

/** The guard context, or a pass-through outside the CRM frame (public pages, tests). */
export function useNavigationGuard(): NavigationGuardContextValue {
  const context = useContext(NavigationGuardContext);
  const router = useRouter();
  return useMemo(
    () =>
      context ?? {
        register: () => () => undefined,
        requestLeave: (proceed) => proceed(),
        guardedPush: (url) => router.push(url),
        hasUnsavedChanges: () => false,
      },
    [context, router],
  );
}
