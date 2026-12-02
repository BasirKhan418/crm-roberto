'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { shouldRegisterServiceWorker } from '@/lib/pwa/client';
import { SERVICE_WORKER_URL } from '@/lib/pwa/constants';

/**
 * M05/F3: registers /sw.js (scope "/") once the page has loaded, in production or with NEXT_PUBLIC_ENABLE_SW=1
 * (M05-D35), and follows the worker's "roby:navigate" message (a notification tap on a client it cannot navigate).
 * The worker has no fetch handler: nothing is cached (no offline mode).
 */
export function ServiceWorkerRegister() {
  const router = useRouter();

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | null;
      if (data?.type !== 'roby:navigate' || typeof data.url !== 'string') return;
      try {
        const target = new URL(data.url, window.location.origin);
        if (target.origin === window.location.origin) router.push(`${target.pathname}${target.search}${target.hash}`);
      } catch {
        // Ignore malformed URLs.
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);

    let cancelled = false;
    if (shouldRegisterServiceWorker({ nodeEnv: process.env.NODE_ENV, flag: process.env.NEXT_PUBLIC_ENABLE_SW })) {
      const register = () => {
        if (cancelled) return;
        navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: '/' }).catch(() => {
          // Registration failures (private mode, unsupported) only mean no push on this device.
        });
      };
      if (document.readyState === 'complete') register();
      else window.addEventListener('load', register, { once: true });
    }
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [router]);

  return null;
}
