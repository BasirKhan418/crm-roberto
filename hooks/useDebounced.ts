'use client';

import { useEffect, useState } from 'react';

/** Debounced copy of a text (300 ms), so typing does not fire one request per key. */
export function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
