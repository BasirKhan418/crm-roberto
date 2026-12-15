/**
 * Test report v3 (section 6): French puts a (non-breaking) space before a colon: « Créé par : », « Filtre actuel : ».
 * English does not. Use after a label rendered as `{label}{labelColon(locale)} value`. Pure, client-safe.
 */
export function labelColon(locale: string | null | undefined): string {
  return locale === "fr" ? " :" : ":";
}

/** "1 result in total" / "3 results in total"; FR « 1 résultat au total » / « 3 résultats au total ». */
export function totalResultsText(locale: string | null | undefined, count: number): string {
  if (locale === "fr") return `${count} résultat${count > 1 ? "s" : ""} au total`;
  return `${count} result${count === 1 ? "" : "s"} in total`;
}
