'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

/** Filter values keyed by the param name without the `cf.` prefix: `segment`, `surface.min`, `surface.max`. */
export type CustomFieldFilterState = Record<string, string>;

const PARAM_NAME = /^cf\.([a-z][a-z0-9_]{1,39})(\.(min|max))?$/;
export const CUSTOM_FIELD_FILTER_DEBOUNCE_MS = 300;
/**
 * M02/F6 (D46): the internal workflow step filter travels with the custom-field filters. Its state name is
 * the URL param itself (`workflowStep`, never a valid custom-field key because of the capital S).
 */
export const WORKFLOW_STEP_FILTER = 'workflowStep';

function urlParamOf(name: string): string {
  return name === WORKFLOW_STEP_FILTER ? WORKFLOW_STEP_FILTER : `cf.${name}`;
}

function readFromLocation(): CustomFieldFilterState {
  if (typeof window === 'undefined') return {};
  const out: CustomFieldFilterState = {};
  for (const [name, value] of new URLSearchParams(window.location.search).entries()) {
    if (PARAM_NAME.test(name) && value) out[name.slice(3)] = value;
    else if (name === WORKFLOW_STEP_FILTER && value) out[WORKFLOW_STEP_FILTER] = value;
  }
  return out;
}

function writeToLocation(state: CustomFieldFilterState) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  for (const name of [...url.searchParams.keys()]) {
    if (name.startsWith('cf.') || name === WORKFLOW_STEP_FILTER) url.searchParams.delete(name);
  }
  for (const [name, value] of Object.entries(state)) url.searchParams.set(urlParamOf(name), value);
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', next);
  }
}

/**
 * M02/F3: custom-field list filters (`cf.<key>`, `cf.<key>.min`, `cf.<key>.max`), kept in the URL search params.
 * `applied` follows `filters` after a 300 ms debounce; lists build their query from `applied`.
 */
export function useCustomFieldFilters() {
  const [filters, setFilters] = useState<CustomFieldFilterState>(readFromLocation);
  const [applied, setApplied] = useState<CustomFieldFilterState>(filters);

  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(filters), CUSTOM_FIELD_FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [filters]);

  useEffect(() => {
    writeToLocation(applied);
  }, [applied]);

  const setParam = useCallback((name: string, value: string | null) => {
    setFilters((prev) => {
      const next = { ...prev };
      if (value === null || value === '') delete next[name];
      else next[name] = value;
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setFilters({});
    setApplied({});
  }, []);

  /** Stable string of the applied filters, usable as a dependency. */
  const appliedKey = useMemo(
    () =>
      Object.keys(applied)
        .sort()
        .map((name) => `${urlParamOf(name)}=${encodeURIComponent(applied[name])}`)
        .join('&'),
    [applied]
  );

  const appendTo = useCallback(
    (params: URLSearchParams) => {
      for (const [name, value] of Object.entries(applied)) params.set(urlParamOf(name), value);
      return params;
    },
    [applied]
  );

  return { filters, applied, appliedKey, setParam, clear, appendTo, activeCount: Object.keys(filters).length };
}

export type CustomFieldFiltersApi = ReturnType<typeof useCustomFieldFilters>;
