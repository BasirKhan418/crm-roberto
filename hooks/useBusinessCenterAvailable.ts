'use client';

import { useEffect, useState } from 'react';

/**
 * M02: whether the Business Center (M03 projects/tasks) exists. Probed only when `enabled`: a 404 on the
 * projects list means it is not there yet. null while unknown. Shared by the custom-fields and workflows pages.
 */
export function useBusinessCenterAvailable(enabled: boolean): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled || available !== null) return;
    let cancelled = false;
    fetch('/api/projects?limit=1', { cache: 'no-store' })
      .then((response) => !cancelled && setAvailable(response.status !== 404))
      .catch(() => !cancelled && setAvailable(false));
    return () => {
      cancelled = true;
    };
  }, [enabled, available]);
  return available;
}
