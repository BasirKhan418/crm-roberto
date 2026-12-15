/**
 * M04/B3: units of a bill of quantities. The unit is kept VERBATIM on the row ("m²", "M2", "ens"); the
 * normalised code is only used for maths and the UI: m2, ml, u, m3, ens, fft, kg, t, l, h, m, and (test report v3)
 * j (day), voy (truckload), sac (bag), rlx (roll). Unknown → null (issue "unit_unknown"). Pure and client-safe.
 */
export const UNIT_CODES = ["m2", "ml", "u", "m3", "ens", "fft", "kg", "t", "l", "h", "m", "j", "voy", "sac", "rlx"] as const;
export type UnitCode = (typeof UNIT_CODES)[number];

const ALIASES: Record<string, UnitCode> = {
  "m²": "m2",
  m2: "m2",
  "m^2": "m2",
  ml: "ml",
  "m.l": "ml",
  "m.l.": "ml",
  mlin: "ml",
  u: "u",
  un: "u",
  "u.": "u",
  unite: "u",
  "unité": "u",
  unites: "u",
  "unités": "u",
  pce: "u",
  pc: "u",
  piece: "u",
  "pièce": "u",
  pieces: "u",
  "pièces": "u",
  nb: "u",
  ens: "ens",
  "ens.": "ens",
  ensemble: "ens",
  ft: "fft",
  fft: "fft",
  ff: "fft",
  forfait: "fft",
  "m³": "m3",
  m3: "m3",
  "m^3": "m3",
  kg: "kg",
  t: "t",
  tonne: "t",
  tonnes: "t",
  l: "l",
  litre: "l",
  litres: "l",
  h: "h",
  heure: "h",
  heures: "h",
  hr: "h",
  m: "m",
  // v3 I15: units the tester's documents use.
  j: "j",
  jour: "j",
  jours: "j",
  day: "j",
  days: "j",
  camion: "voy",
  camions: "voy",
  voyage: "voy",
  voyages: "voy",
  rotation: "voy",
  rotations: "voy",
  truck: "voy",
  sac: "sac",
  sacs: "sac",
  bag: "sac",
  rouleau: "rlx",
  rouleaux: "rlx",
  roll: "rlx",
  lot: "ens",
  pcs: "u",
  forfaits: "fft",
  "m².": "m2",
  // English labels of lib/units/catalog.ts.
  "lin.m": "ml",
  lumpsum: "fft",
  hour: "h",
  hours: "h",
  set: "ens",
  truckload: "voy",
};

function key(unit: string): string {
  return unit.trim().toLowerCase().replace(/\s+/g, "");
}

export function normalizeUnit(unit: string | null | undefined): UnitCode | null {
  if (typeof unit !== "string" || !unit.trim()) return null;
  return ALIASES[key(unit)] ?? null;
}

/** True when the token reads as a known unit (used to split text-only lines). */
export function isUnitToken(token: string): boolean {
  return normalizeUnit(token) !== null;
}
