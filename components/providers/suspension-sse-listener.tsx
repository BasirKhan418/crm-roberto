"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";

import { useLocale } from "@/components/providers/locale-provider";
import { broadcastAuthRefresh } from "@/lib/auth-refresh";
import { translate } from "@/lib/i18n/messages";
import { resetAuthMeCache } from "@/hooks/useAuthMe";

type MeResponse = {
  success?: boolean;
};

export function SuspensionSseListener() {
  const router = useRouter();
  const pathname = usePathname();
  const hasHandledSuspension = useRef(false);
  const { locale } = useLocale();
  // Latest locale for the toast without re-opening the SSE connection when the language changes (M10/F2).
  const localeRef = useRef(locale);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    if (pathname.startsWith("/admin")) {
      return;
    }

    let eventSource: EventSource | null = null;
    let disposed = false;

    const forceLogout = async () => {
      if (hasHandledSuspension.current) return;
      hasHandledSuspension.current = true;

      // Only this company closed its door: /api/me opens another company of the person when there is one, and the
      // workspace guard reloads the page on it.
      const stillSignedIn = await fetch("/api/me", { cache: "no-store" }).then((response) => response.ok).catch(() => false);
      if (stillSignedIn) {
        hasHandledSuspension.current = false;
        broadcastAuthRefresh();
        return;
      }

      toast.error(translate(localeRef.current, "auth.accountSuspended"));

      try {
        await fetch("/api/logout", {
          method: "POST",
          cache: "no-store",
        });
      } finally {
        await resetAuthMeCache();
        router.replace("/login?suspended=1");
      }
    };

    const openSource = () => {
      if (disposed || eventSource) return;

      eventSource = new EventSource("/api/me/events");

      eventSource.addEventListener("suspended", () => {
        void forceLogout();
      });

      eventSource.addEventListener("refresh", () => {
        broadcastAuthRefresh();
        router.refresh();
      });

      eventSource.onerror = () => {
        if (eventSource?.readyState === EventSource.CLOSED) {
          eventSource?.close();
          eventSource = null;
        }
      };
    };

    const closeSource = () => {
      eventSource?.close();
      eventSource = null;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        openSource();
      } else {
        // Close the SSE connection in background tabs so they do not
        // consume scarce HTTP/1.1 connection slots (6 per origin in most
        // browsers). Without this, opening ~3+ tabs queues every other
        // request forever.
        closeSource();
      }
    };

    const init = async () => {
      try {
        const meResponse = await fetch("/api/me", { cache: "no-store" });
        if (disposed || !meResponse.ok) return;

        const data = (await meResponse.json()) as MeResponse;
        if (!data.success) return;

        if (document.visibilityState === "visible") {
          openSource();
        }

        document.addEventListener("visibilitychange", handleVisibilityChange);
      } catch {
        // No-op: missing auth or temporary network failure.
      }
    };

    void init();

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      closeSource();
    };
  }, [pathname, router]);

  return null;
}
