import { NextRequest } from "next/server";

import { onActivityChanged } from "@/lib/activity-events";
import { authorizeSelfRoute } from "@/lib/company-route-access";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await authorizeSelfRoute();
  if (!auth.success) return auth.response;
  const userId = auth.user.id;

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const send = (eventName: string, payload: Record<string, unknown>) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
      };

      const close = () => {
        if (closed) return;
        closed = true;
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
        }
        unsubscribe();
        controller.close();
      };

      const unsubscribe = onActivityChanged((event) => {
        if (event.userId !== userId) {
          return;
        }

        send("activity_changed", {
          id: event.eventId,
          type: event.type,
          activityId: event.activityId ?? null,
          at: event.at,
        });
      });

      const heartbeatTimer = setInterval(() => {
        send("ping", { at: Date.now() });
      }, 20000);

      send("connected", { at: Date.now() });

      request.signal.addEventListener("abort", close);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
