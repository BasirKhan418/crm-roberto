/**
 * Human resources (report of 29 Dec 2026, RH-11): nationality and country of an employee, chosen from every country (the
 * address forms of customers and projects only offer Europe). Stored as the ISO code and shown in the reader's language;
 * a text typed before the list existed is kept and stays selectable.
 */
import { countryName } from "@/lib/countries";

const LEADING = ["LU", "FR", "BE", "DE", "PT"];
const CODES =
  "AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI XK KW KG LA LV LB LS LR LY LI LT LU MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG KP MK NO OM PK PW PS PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA KR SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW".split(" ");

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/** « LU », « lu », « Luxembourg », « Allemagne » or « Germany » → the code; null for any other text. */
export function employeeCountryCode(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  if (/^[A-Za-z]{2}$/.test(text) && CODES.includes(text.toUpperCase())) return text.toUpperCase();
  const wanted = fold(text);
  return CODES.find((code) => fold(countryName(code, "fr")) === wanted || fold(countryName(code, "en")) === wanted) ?? null;
}

export function employeeCountryName(value: string | null | undefined, locale: "en" | "fr"): string | null {
  const code = employeeCountryCode(value);
  return code ? countryName(code, locale) : value?.trim() || null;
}

/** The choices of a list: none, a stored text that is not a country, Luxembourg and its neighbours, then all by name. */
export function employeeCountryOptions(locale: "en" | "fr", stored?: string | null): Array<{ value: string; label: string }> {
  const option = (code: string) => ({ value: code, label: countryName(code, locale) });
  const text = (stored ?? "").trim();
  return [
    { value: "", label: "—" },
    ...(text && !employeeCountryCode(text) ? [{ value: text, label: text }] : []),
    ...LEADING.map(option),
    ...CODES.filter((code) => !LEADING.includes(code)).map(option).sort((a, b) => a.label.localeCompare(b.label, locale)),
  ];
}

/** The value a list starts on. */
export const employeeCountryValue = (stored: string | null | undefined): string => employeeCountryCode(stored) ?? stored?.trim() ?? "";
