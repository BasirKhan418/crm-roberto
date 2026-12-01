'use client';

import { useEffect, useState } from 'react';

/**
 * M02: whether the Business Center (M03 projects/tasks) is usable. Probed only when `enabled`: since M03 the
 * projects list exists, so a non-OK answer (403 "Feature disabled" when the company's businessCenter flag is
 * off, 404 before M03) means unavailable. null while unknown. Shared by the custom-fields and workflows pages.
 */
export function useBusinessCenterAvailable(enabled: boolean): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled || available !== null) return;
    let cancelled = false;
    fetch('/api/projects?limit=1', { cache: 'no-store' })
      .then((response) => !cancelled && setAvailable(response.ok))
      .catch(() => !cancelled && setAvailable(false));
    return () => {
      cancelled = true;
    };
  }, [enabled, available]);
  return available;
}
