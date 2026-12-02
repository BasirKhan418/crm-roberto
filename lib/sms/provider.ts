/**
 * M05/B5: optional SMS reminders. No vendor SDK (M05 §B5.3): SMS_PROVIDER selects
 *  - "disabled" (default): never sends, answers { ok: false, error: "sms_disabled" };
 *  - "http": a Twilio-like HTTP gateway, POST SMS_HTTP_URL with a JSON body {to, text, from} and
 *    "Authorization: Bearer SMS_HTTP_TOKEN"; a 2xx JSON answer with an `id` (or `sid`) is a success.
 * Never throws. SMS costs are third-party (out of scope). Server-only.
 */
export type SmsResult = { ok: true; id: string } | { ok: false; error: string };

export interface SmsProvider {
  readonly name: "disabled" | "http";
  send(toE164: string, text: string): Promise<SmsResult>;
}

export const SMS_TEXT_MAX = 300;
const SMS_TIMEOUT_MS = 5000;

const disabledProvider: SmsProvider = {
  name: "disabled",
  async send() {
    return { ok: false, error: "sms_disabled" };
  },
};

function httpProvider(url: string, token: string, from: string): SmsProvider {
  return {
    name: "http",
    async send(toE164, text) {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ to: toE164, text: text.slice(0, SMS_TEXT_MAX), ...(from ? { from } : {}) }),
          signal: AbortSignal.timeout(SMS_TIMEOUT_MS),
        });
        if (!response.ok) return { ok: false, error: `sms_http_${response.status}` };
        const json = (await response.json().catch(() => ({}))) as { id?: unknown; sid?: unknown };
        const id = typeof json.id === "string" ? json.id : typeof json.sid === "string" ? json.sid : "";
        return id ? { ok: true, id } : { ok: false, error: "sms_http_no_id" };
      } catch (error) {
        return { ok: false, error: error instanceof Error && error.name === "TimeoutError" ? "sms_http_timeout" : "sms_http_error" };
      }
    },
  };
}

export function getSmsProvider(env: Record<string, string | undefined> = process.env): SmsProvider {
  if (env.SMS_PROVIDER === "http" && env.SMS_HTTP_URL?.startsWith("https://")) {
    return httpProvider(env.SMS_HTTP_URL, env.SMS_HTTP_TOKEN ?? "", env.SMS_HTTP_FROM ?? "");
  }
  return disabledProvider;
}
