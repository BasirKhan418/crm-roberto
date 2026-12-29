'use client';

/**
 * Client report 24 Dec 2026 P1-11 — protection against data loss in EVERY window (Dialog, Sheet, Drawer,
 * ResponsivePanel). Built into the window components: a window whose content was changed asks before it closes with
 * X, Escape, a click outside or a swipe, with the same 3 buttons as the pages (NavigationGuardProvider); it is also
 * registered with the provider, so the menu, the browser's Back button and closing the tab ask as well.
 *
 * What counts as a change is read from the content itself: fields whose value differs from what it was when the person
 * reached them, checkboxes, switches, selects, a chosen file, a drawing. A value typed then put back is no change.
 * Search boxes never count (`type="search"`, an open suggestion list, or `data-guard-ignore`); a searchable selector
 * counts by the record it holds (`data-guard-value`, SearchCombobox).
 *
 * `guard` on the window:
 *   - omitted / true: automatic;
 *   - false: never asks (filters, previews, panels that save every change at once);
 *   - { dirty, onSave, auto }: the screen knows better (rich editors); `dirty` is added to the automatic reading, or
 *     replaces it with `auto: false`.
 * « Enregistrer et quitter » submits the window's form (or clicks its « Enregistrer » /
 * « Créer » button, or `[data-guard-save]`) and waits for the window to
 * close. It is not offered when that button SENDS something (« Envoyer », « Signer »…): leaving never sends.
 * A window closed by the screen itself (after a save, « Annuler ») does not ask.
 */
import * as React from 'react';

import { useNavigationGuard, type NavigationGuard } from '@/components/navigation/NavigationGuardProvider';

export type WindowGuardOption = boolean | { dirty?: boolean; onSave?: () => Promise<boolean>; auto?: boolean };

type Tracker = {
  attach: (node: HTMLElement | null) => void;
  isDirty: () => boolean;
  /** The window was saved and stays open: what it shows now is the new starting point. */
  markClean: () => void;
};

const IGNORED = '[data-guard-ignore],[type="search"],[role="searchbox"]';
const TOGGLES = '[role="checkbox"],[role="radio"],[role="switch"],[aria-pressed]';
const SENDS = /envoyer|envoi|signer|émettre|supprimer|refuser|accepter|\bsend\b|\bsign\b|issue|delete|decline|accept/i;
/** A wizard's « Suivant »: nothing is saved yet. */
const STEPS = /suivant|continuer|\bnext\b|\bcontinue\b/i;
const SAVES = /enregistrer|créer|ajouter|valider|appliquer|importer|\bsave\b|\bcreate\b|\badd\b|\bapply\b/i;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const isField = (element: Element | null): element is Field =>
  element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement;

function fieldValue(field: Field): string {
  if (field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) return String(field.checked);
  return field.value;
}
const toggleState = (element: Element) => element.getAttribute('aria-checked') ?? element.getAttribute('aria-pressed') ?? '';

function createTracker(): Tracker {
  let node: HTMLElement | null = null;
  let detach: (() => void) | null = null;
  const initial = new Map<Field, string>();
  const edited = new Map<Field, string>();
  const toggles = new Map<Element, string>();
  const selects = new Map<Element, string>();
  /** Searchable selectors: the record they held when the person reached them. */
  const records = new Map<Element, string>();
  /** Fields that were in the window when its save button was pressed: once gone, they were saved. */
  const submitted = new Set<Field>();
  let touched = false;

  function reset() {
    initial.clear();
    edited.clear();
    toggles.clear();
    selects.clear();
    records.clear();
    submitted.clear();
    touched = false;
  }

  function attach(next: HTMLElement | null) {
    // React detaches and re-attaches a ref whose callback changed: the same node keeps what was read from it.
    if (!next || next === node) return;
    detach?.();
    node = next;
    reset();
    const remember = (event: Event) => {
      const target = event.target as Element | null;
      if (!isField(target) || target.matches(IGNORED) || target.closest('[data-guard-ignore]')) return;
      if (!initial.has(target)) initial.set(target, fieldValue(target));
    };
    const change = (event: Event) => {
      const target = event.target as Element | null;
      if (!event.isTrusted || !isField(target) || target.matches(IGNORED) || target.closest('[data-guard-ignore]')) return;
      if (target instanceof HTMLInputElement && target.type === 'file') {
        if (target.files && target.files.length > 0) touched = true;
        return;
      }
      const combobox = target.getAttribute('role') === 'combobox';
      edited.set(target, combobox ? target.value : fieldValue(target));
      submitted.delete(target);
    };
    const submit = (event: Event) => {
      const target = event.target as Element | null;
      if (event.type === 'click') {
        const button = target?.closest('button[data-variant="default"]');
        if (!button || STEPS.test(button.textContent ?? '')) return;
      }
      for (const field of edited.keys()) submitted.add(field);
    };
    const press = (event: Event) => {
      const target = event.target as Element | null;
      if (!event.isTrusted || !target) return;
      const record = target.closest('[data-guard-value]');
      if (record && next.contains(record) && !record.closest('[data-guard-ignore]') && !records.has(record)) records.set(record, record.getAttribute('data-guard-value') ?? '');
      if (target.closest('[data-guard-ignore]')) return;
      const toggle = target.closest(TOGGLES);
      if (toggle && next.contains(toggle) && !toggles.has(toggle)) toggles.set(toggle, toggleState(toggle));
      const select = target.closest('[data-slot="select-trigger"]');
      if (select && next.contains(select) && !selects.has(select)) selects.set(select, select.textContent ?? '');
      if (event.type === 'pointerdown' && target instanceof HTMLCanvasElement) touched = true;
      if (event.type === 'pointerdown') remember(event);
    };
    next.addEventListener('focusin', remember, true);
    next.addEventListener('input', change, true);
    next.addEventListener('change', change, true);
    next.addEventListener('pointerdown', press, true);
    next.addEventListener('keydown', press, true);
    const drop = () => {
      touched = true;
    };
    next.addEventListener('drop', drop, true);
    next.addEventListener('submit', submit, true);
    next.addEventListener('click', submit, true);
    detach = () => {
      next.removeEventListener('focusin', remember, true);
      next.removeEventListener('input', change, true);
      next.removeEventListener('change', change, true);
      next.removeEventListener('pointerdown', press, true);
      next.removeEventListener('keydown', press, true);
      next.removeEventListener('drop', drop, true);
      next.removeEventListener('submit', submit, true);
      next.removeEventListener('click', submit, true);
    };
  }

  function isDirty() {
    if (!node) return false;
    if (touched) return true;
    for (const [field, last] of edited) {
      if (!field.isConnected && submitted.has(field)) continue;
      // A field that left the window after it was edited (a wizard's previous step) still holds what was typed.
      const value = field.isConnected ? fieldValue(field) : last;
      if (value !== (initial.get(field) ?? '')) return true;
    }
    for (const [toggle, state] of toggles) if (toggle.isConnected && toggleState(toggle) !== state) return true;
    for (const [select, text] of selects) if (select.isConnected && (select.textContent ?? '') !== text) return true;
    for (const [record, id] of records) if (record.isConnected && (record.getAttribute('data-guard-value') ?? '') !== id) return true;
    return false;
  }

  return { attach, isDirty, markClean: reset };
}

function saveButtonOf(node: HTMLElement): HTMLButtonElement | null {
  const explicit = node.querySelector<HTMLButtonElement>('[data-guard-save]');
  if (explicit) return explicit;
  const forms = node.querySelectorAll('form');
  if (forms.length === 0) {
    // Windows without a <form>: their main button, when its text says that it saves.
    const main = [...node.querySelectorAll<HTMLButtonElement>('button[data-variant="default"]')].pop();
    return main && SAVES.test(main.textContent ?? '') && !SENDS.test(main.textContent ?? '') ? main : null;
  }
  if (forms.length !== 1) return null;
  const form = forms[0];
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]') ?? (form.id ? node.querySelector<HTMLButtonElement>(`button[type="submit"][form="${CSS.escape(form.id)}"]`) : null);
  return submit && !SENDS.test(submit.textContent ?? '') ? submit : null;
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** Clicks the window's own save button and waits until it closed (true) or showed why it could not (false). */
async function saveWindow(node: HTMLElement, isOpen: () => boolean, onInvalid: (form: HTMLFormElement) => void): Promise<boolean> {
  const button = saveButtonOf(node);
  if (!button || button.disabled) return false;
  const form = button.form;
  if (form && !form.noValidate && !form.checkValidity()) {
    // The browser points at the field once the person is back on the window (it cannot be seen behind the question).
    onInvalid(form);
    return false;
  }
  button.click();
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    await wait(100);
    if (!isOpen() || !node.isConnected) return true;
    const refused = node.querySelector('[aria-invalid="true"],[role="alert"]');
    if (refused && !button.disabled && Date.now() - started > 300) return false;
  }
  return false;
}

type ContentRef = ((node: HTMLElement | null) => void) & { markClean?: () => void };
const WindowGuardContext = React.createContext<ContentRef | null>(null);

/** For a window that saves and stays open: call it after a successful save. */
export function useMarkWindowClean(): () => void {
  const attach = React.useContext(WindowGuardContext);
  return React.useCallback(() => attach?.markClean?.(), [attach]);
}

function assignRef(ref: React.Ref<HTMLDivElement> | undefined, node: HTMLDivElement | null) {
  if (typeof ref === 'function') ref(node);
  else if (ref) ref.current = node;
}

/** For the content components: the ref that lets the guard read the window (merged with the caller's ref). */
export function useWindowGuardRef(ref?: React.Ref<HTMLDivElement>): React.RefCallback<HTMLDivElement> {
  const attach = React.useContext(WindowGuardContext);
  return React.useCallback(
    (node: HTMLDivElement | null) => {
      attach?.(node);
      assignRef(ref, node);
    },
    [attach, ref],
  );
}

/** For the root components: the window's state behind the guard. */
export function useWindowGuard({
  open: openProp,
  defaultOpen,
  onOpenChange,
  guard = true,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  guard?: WindowGuardOption;
}) {
  const navigation = useNavigationGuard();
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen ?? false);
  const open = openProp ?? innerOpen;
  const [tracker] = React.useState(createTracker);
  const nodeRef = React.useRef<HTMLElement | null>(null);
  const openRef = React.useRef(open);
  const guardRef = React.useRef(guard);
  const changeRef = React.useRef(onOpenChange);
  React.useEffect(() => {
    openRef.current = open;
    guardRef.current = guard;
    changeRef.current = onOpenChange;
  });

  const attach = React.useMemo<ContentRef>(
    () =>
      Object.assign(
        (node: HTMLElement | null) => {
          if (!node) return;
          nodeRef.current = node;
          tracker.attach(node);
        },
        { markClean: tracker.markClean },
      ),
    [tracker],
  );

  const invalidForm = React.useRef<HTMLFormElement | null>(null);
  const own = React.useMemo<NavigationGuard>(
    () => ({
      stayed: () => {
        const form = invalidForm.current;
        invalidForm.current = null;
        if (form) window.setTimeout(() => form.isConnected && form.reportValidity(), 150);
      },
      isDirty: () => {
        const option = guardRef.current;
        if (option === false || !openRef.current) return false;
        if (typeof option === 'object') return Boolean(option.dirty) || (option.auto !== false && tracker.isDirty());
        return tracker.isDirty();
      },
      get save() {
        const option = guardRef.current;
        if (typeof option === 'object' && option.onSave) return option.onSave;
        const node = nodeRef.current;
        if (!node || !saveButtonOf(node)) return undefined;
        return () => {
          invalidForm.current = null;
          return saveWindow(node, () => openRef.current, (form) => {
            invalidForm.current = form;
          });
        };
      },
    }),
    [tracker],
  );

  const enabled = open && guard !== false;
  React.useEffect(() => (enabled ? navigation.register(own) : undefined), [enabled, navigation, own]);

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      const apply = () => {
        setInnerOpen(next);
        changeRef.current?.(next);
      };
      if (next || !own.isDirty()) {
        apply();
        return;
      }
      // A drawer that was swiped down goes back to its place while the question is open.
      const node = nodeRef.current;
      if (node?.dataset.slot === 'drawer-content') node.style.transform = 'translate3d(0, 0, 0)';
      navigation.requestLeave(() => {
        // Already closed by its own save: nothing left to close.
        if (openRef.current) apply();
      }, own);
    },
    [navigation, own],
  );

  return { open, onOpenChange: handleOpenChange, attach };
}

export function WindowGuardProvider({ attach, children }: { attach: ContentRef; children: React.ReactNode }) {
  return <WindowGuardContext.Provider value={attach}>{children}</WindowGuardContext.Provider>;
}
