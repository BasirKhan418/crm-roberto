/**
 * Puts a company term in place of a default word inside an existing label, with the grammar around it (pure).
 *
 * English: "a project" → "an engagement". French: the words that agree with the noun follow its gender, number and
 * first letter: "Nouveau projet" → "Nouvelle mission", "Numéro de projet" → "Numéro d'intervention", "Aucune tâche"
 * → "Aucun ordre de travail", "Tâche créée." → "Ordre de travail créé.", "Tous les projets" → "Toutes les missions".
 *
 * The gender of a French term comes from its first word (a small list of trade words, then the usual endings).
 */
type Locale = "en" | "fr";
type Gender = "m" | "f";

export type TermForm = {
  /** Default word in the label ("projet", "projets"). */
  word: string;
  /** The company's word ("Mission", "Missions"). */
  override: string;
  plural: boolean;
};

const MASCULINE = new Set(["chantier", "client", "projet", "dossier", "site", "jardin", "ordre", "passage", "travail", "ticket", "bon", "maître", "mandat", "contrat", "livrable", "entretien", "dépannage", "rendez-vous", "service", "poste", "lot", "sinistre", "véhicule", "incendie", "musée", "lycée", "trajet", "patient", "commerce"]);
const FEMININE = new Set(["affaire", "commande", "demande", "fiche", "livraison", "mission", "tâche", "visite", "vente", "œuvre", "oeuvre", "pose", "cliente", "propriété", "maison", "voiture", "étude", "campagne", "séance", "piscine", "toiture", "étape", "action", "activité", "cuisine", "machine", "course"]);
const FEMININE_ENDING = /(?:tion|sion|xion|aison|té|ure|ette|ance|ence|ade|ée|ie|ude|esse|ise)$/;

function firstWord(term: string): string {
  return (term.trim().toLocaleLowerCase("fr").match(/^[\p{L}-]+/u)?.[0] ?? "").trim();
}

export function frenchGender(term: string): Gender {
  const word = firstWord(term);
  const candidates = [word, word.replace(/[sx]$/, "")];
  if (candidates.some((value) => MASCULINE.has(value))) return "m";
  if (candidates.some((value) => FEMININE.has(value))) return "f";
  return FEMININE_ENDING.test(candidates[1]) ? "f" : "m";
}

const startsWithVowel = (term: string) => /^[aeiouyhàâäéèêëîïôöùûüœæ]/i.test(term.trim());

const keepCase = (like: string, text: string) => {
  const first = like.trimStart().charAt(0);
  return first && first !== first.toLocaleLowerCase("fr") ? text.charAt(0).toLocaleUpperCase("fr") + text.slice(1) : text;
};

/** Determiner + noun, singular: [masculine, feminine, before a vowel]. Texts end with the space or apostrophe they need. */
const SINGULAR: Array<{ match: RegExp; forms: [string, string, string] }> = [
  { match: /(?:de la |de l['’]|du )$/i, forms: ["du ", "de la ", "de l'"] },
  { match: /(?:à la |à l['’]|au )$/i, forms: ["au ", "à la ", "à l'"] },
  { match: /(?:la |le |l['’])$/i, forms: ["le ", "la ", "l'"] },
];

function frenchBefore(before: string, term: string, plural: boolean): string {
  const gender = frenchGender(term);
  const feminine = gender === "f";
  if (plural) return before.replace(/(?<!\p{L})(tous|toutes|seuls|seules|certains|certaines)( les| ces| mes| vos)? $/iu, (match, word: string, article = "") => {
    const stem = word.toLocaleLowerCase("fr").startsWith("tou") ? (feminine ? "toutes" : "tous") : word.toLocaleLowerCase("fr").startsWith("seul") ? (feminine ? "seules" : "seuls") : feminine ? "certaines" : "certains";
    return `${keepCase(match, stem)}${article} `;
  });

  // An adjective between the determiner and the noun ("la nouvelle tâche", "un autre projet").
  const adjective = /(?<!\p{L})(nouveau|nouvel|nouvelle|autre|premier|première) $/iu.exec(before);
  if (adjective) {
    const word = adjective[1].toLocaleLowerCase("fr");
    const next = word === "autre" ? "autre" : word.startsWith("premi") ? (feminine ? "première" : "premier") : feminine ? "nouvelle" : startsWithVowel(term) ? "nouvel" : "nouveau";
    const head = before.slice(0, adjective.index);
    return `${frenchDeterminer(head, next, gender)}${keepCase(adjective[1], next)} `;
  }
  return frenchDeterminer(before, term, gender);
}

function frenchDeterminer(before: string, following: string, gender: Gender): string {
  const feminine = gender === "f";
  const vowel = startsWithVowel(following);
  for (const rule of SINGULAR) {
    const found = rule.match.exec(before);
    if (!found || /\p{L}/u.test(before.charAt(found.index - 1))) continue;
    return before.slice(0, found.index) + keepCase(found[0], vowel ? rule.forms[2] : rule.forms[feminine ? 1 : 0]);
  }
  return before
    .replace(/(?<!\p{L})(une|un) $/iu, (match) => keepCase(match, feminine ? "une " : "un "))
    .replace(/(?<!\p{L})(aucune|aucun) $/iu, (match) => keepCase(match, feminine ? "aucune " : "aucun "))
    .replace(/(?<!\p{L})(cette|cet|ce) $/iu, (match) => keepCase(match, feminine ? "cette " : vowel ? "cet " : "ce "))
    .replace(/(?<!\p{L})(?:de |d['’])$/iu, (match) => keepCase(match, vowel ? "d'" : "de "));
}

/** Words that may stand between the noun and the participle that agrees with it ("Les projets n'ont pas pu être chargés"). */
const PARTICIPLE = /^((?:\s+(?:qui|vous|est|sont|a|ont|n['’]ont|n['’]est|n['’]a|pas|pu|été|être|déjà|\{[^}]+\}))*\s+)(\p{L}*(?:é|[ou]uvert))(e?)(s|\(s\))?(?!\p{L})/u;

function frenchAfter(after: string, term: string, plural: boolean): string {
  return after.replace(PARTICIPLE, (match, between: string, stem: string) => (stem === "été" ? match : `${between}${stem}${frenchGender(term) === "f" ? "e" : ""}${plural ? "s" : ""}`));
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const lowerFirst = (label: string) => {
  const second = label.charAt(1);
  // Never lower-cases an acronym ("IT project").
  return second && second !== second.toLocaleLowerCase() ? label : label.charAt(0).toLocaleLowerCase() + label.slice(1);
};

/** The text around `index` already is the override ("projet créatif" contains "projet"): replacing it would double it. */
function isAlreadyOverride(label: string, index: number, form: TermForm): boolean {
  const override = form.override.toLocaleLowerCase();
  const offset = override.indexOf(form.word.toLocaleLowerCase());
  return offset >= 0 && label.slice(index - offset, index - offset + override.length).toLocaleLowerCase() === override;
}

/** `label` with every default word replaced by the company's word. A label without one is returned as given. */
export function replaceTerms(label: string, forms: ReadonlyArray<TermForm>, locale: Locale): string {
  const usable = forms.filter((form) => form.word && form.override && form.word !== form.override);
  if (!label || usable.length === 0) return label;
  // Longest word first so "projects" wins over "project".
  const ordered = [...usable].sort((a, b) => b.word.length - a.word.length);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}{])(${ordered.map((form) => escapeRegExp(form.word)).join("|")})(\\(s\\))?(?![\\p{L}\\p{N}}])`, "giu");

  let done = "";
  let rest = label;
  for (;;) {
    pattern.lastIndex = 0;
    const found = pattern.exec(rest);
    if (!found) return done + rest;
    const before = done + rest.slice(0, found.index);
    const after = rest.slice(found.index + found[0].length);
    let form = ordered.find((candidate) => candidate.word.toLocaleLowerCase() === found[1].toLocaleLowerCase()) as TermForm;
    // "tâche(s)": the plural of the company's word.
    if (found[2]) form = ordered.find((candidate) => candidate.plural && candidate.word.toLocaleLowerCase().startsWith(form.word.toLocaleLowerCase())) ?? form;
    if (isAlreadyOverride(before + found[0] + after, before.length, form)) {
      done = before + found[0];
      rest = after;
      continue;
    }
    const first = found[1].charAt(0);
    const word = first !== first.toLocaleLowerCase() ? form.override.charAt(0).toLocaleUpperCase() + form.override.slice(1) : lowerFirst(form.override);
    if (locale === "fr") {
      done = frenchBefore(before, word, form.plural) + word;
      rest = frenchAfter(after, word, form.plural);
    } else {
      done = (form.plural ? before : before.replace(/(?<!\p{L})(an?) $/iu, (match) => keepCase(match, /^[aeio]/i.test(word) ? "an " : "a "))) + word;
      rest = after;
    }
  }
}
