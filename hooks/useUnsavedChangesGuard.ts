'use client';

/**
 * Client spec 21 Dec 2026 §1.1 (G1): register an editing screen with the CRM-wide navigation guard
 * (components/navigation/NavigationGuardProvider.tsx).
 *
 *   const guard = useUnsavedChangesGuard({ isDirty, onSave: () => save() });
 *   guard.allowLeave();         // after a successful save that navigates away, or a confirmed cancel
 *   guard.requestLeave(() => setTab('x'));   // module tab change behind the guard
 *   guard.guardedPush('/quotes');            // "Retour" button behind the guard
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useNavigationGuard } from '@/components/navigation/NavigationGuardProvider';

export type UnsavedChangesGuardOptions = {
  isDirty: boolean;
  /** Resolves true when the screen was saved. Omit when the screen cannot be saved from the window. */
  onSave?: () => Promise<boolean>;
  /** Off while the screen is read-only. Defaults to true. */
  enabled?: boolean;
};

export function useUnsavedChangesGuard({ isDirty, onSave, enabled = true }: UnsavedChangesGuardOptions) {
  const navigation = useNavigationGuard();
  const dirtyRef = useRef(isDirty);
  const saveRef = useRef(onSave);
  const bypassRef = useRef(false);

  useEffect(() => {
    dirtyRef.current = isDirty;
    // A screen that became dirty again after a bypass is protected again.
    if (isDirty === false) bypassRef.current = false;
  }, [isDirty]);
  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);

  const hasSave = Boolean(onSave);
  useEffect(() => {
    if (!enabled) return;
    return navigation.register({
      isDirty: () => dirtyRef.current && !bypassRef.current,
      save: hasSave ? () => (saveRef.current ? saveRef.current() : Promise.resolve(true)) : undefined,
    });
  }, [enabled, hasSave, navigation]);

  return useMemo(
    () => ({
      /** Lets the next navigation through without asking (after a save that leaves, or a confirmed cancel). */
      allowLeave: () => {
        bypassRef.current = true;
      },
      requestLeave: navigation.requestLeave,
      guardedPush: navigation.guardedPush,
    }),
    [navigation],
  );
}

/**
 * Time of the last value change typed by a person (trusted input / change event), shared by every snapshot. A value
 * typed in the first 150 ms after a load is the user's, never part of the loaded baseline.
 */
let lastUserInputAt = 0;
let inputListenerInstalled = false;
function installUserInputListener() {
  if (inputListenerInstalled || typeof document === 'undefined') return;
  inputListenerInstalled = true;
  const mark = (event: Event) => {
    if (event.isTrusted) lastUserInputAt = performance.now();
  };
  document.addEventListener('input', mark, true);
  document.addEventListener('change', mark, true);
}

/**
 * "Changed since it was opened / loaded" for forms that fill their state in an effect (modals, settings pages).
 * The baseline is taken shortly after `resetKey` changes (once the form filled itself); null `resetKey` = closed.
 * `markClean()` takes the current value (or the value given) as the new baseline (after a save).
 */
export function useDirtySnapshot(value: unknown, resetKey: string | null) {
  const json = JSON.stringify(value ?? null);
  const latest = useRef(json);
  useEffect(() => {
    latest.current = json;
  }, [json]);
  // The baseline belongs to one opening (`resetKey`): a new opening ignores the old baseline until it has its own.
  const [baseline, setBaseline] = useState<{ key: string; json: string } | null>(null);

  useEffect(() => {
    if (resetKey === null) return;
    installUserInputListener();
    // The value as loaded; values set by the form itself in the next 150 ms (normalisation) join the baseline,
    // unless the person already typed: then the loaded value is the baseline and their typing is a change.
    const loadedAt = performance.now();
    const loaded = latest.current;
    const timer = window.setTimeout(() => setBaseline({ key: resetKey, json: lastUserInputAt >= loadedAt ? loaded : latest.current }), 150);
    return () => window.clearTimeout(timer);
  }, [resetKey]);

  /** `saved`: the value just saved, when the state holding it is not rendered yet. */
  const markClean = useCallback(
    (saved?: unknown) => {
      if (resetKey !== null) setBaseline({ key: resetKey, json: saved === undefined ? latest.current : JSON.stringify(saved ?? null) });
    },
    [resetKey],
  );
  return { dirty: resetKey !== null && baseline !== null && baseline.key === resetKey && json !== baseline.json, markClean };
}
