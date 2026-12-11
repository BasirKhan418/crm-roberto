/**
 * The company's own words in the sentences the SERVER writes (notifications, e-mails). One process serves every
 * company, so the words follow the request: translate() inside withCompanyTerms() uses that company's terms.
 *
 * Values are filled in after the words are replaced, so a project called "Projet Martin" keeps its name.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { loadTerminologySources } from "@/db/repository/industry-templates";
import { setServerTranslationAdapter, type MessageAdapter } from "@/lib/i18n/messages";
import { resolveTermOverride } from "@/lib/terminology";
import { createMessageAdapter, flattenTerminology } from "@/lib/terminology-client";

const context = new AsyncLocalStorage<MessageAdapter | null>();

setServerTranslationAdapter(() => context.getStore() ?? null);

/** Runs `work` with the company's words. A failure to read them never stops the work. */
export async function withCompanyTerms<T>(companyId: unknown, work: () => T | Promise<T>): Promise<T> {
  const id = companyId ? String(companyId) : "";
  const adapter = /^[a-f0-9]{24}$/i.test(id) ? createMessageAdapter(flattenTerminology(await loadTerminologySources(id))) : null;
  return context.run(adapter, async () => work());
}

export type ClientTerm = { one: string; other: string };

/** The company's word for "client" in one language; null when it uses the default word. */
export async function loadClientTerm(companyId: unknown, locale: "en" | "fr"): Promise<ClientTerm | null> {
  const id = companyId ? String(companyId) : "";
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const sources = await loadTerminologySources(id);
  const one = resolveTermOverride(sources, "client", locale, "one");
  if (!one) return null;
  return { one, other: resolveTermOverride(sources, "client", locale, "other") ?? one };
}
