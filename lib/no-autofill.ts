/**
 * Attributes of a field that searches the company's own records (client picker, catalogue, suppliers…). Browsers and
 * password managers otherwise open their saved names and addresses on top of our list. Chrome and Edge ignore
 * autocomplete="off" on what looks like a name or an address: the field name says "search", which they recognise.
 */
export function noAutofill(name: string) {
  return {
    name: `search-${name}`,
    autoComplete: "off",
    autoCorrect: "off",
    spellCheck: false,
    "data-lpignore": "true",
    "data-1p-ignore": "true",
    "data-bwignore": "true",
    "data-form-type": "other",
  } as const;
}
