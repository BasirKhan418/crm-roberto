/**
 * M05/F4: phone number typed on the profile → E.164 (the SMS reminder channel). The default country is Luxembourg
 * (+352): a national number is prefixed with it; "00" becomes "+". Spaces, dots, dashes and brackets are dropped.
 * Returns "" for an empty input (clears the number); the server validator decides whether the result is valid.
 */
export const DEFAULT_PHONE_COUNTRY_CODE = "+352";

export function toE164(input: string, countryCode: string = DEFAULT_PHONE_COUNTRY_CODE): string {
  const compact = input.trim().replace(/[\s().-]/g, "");
  if (!compact) return "";
  if (compact.startsWith("+")) return compact;
  if (compact.startsWith("00")) return `+${compact.slice(2)}`;
  return `${countryCode}${compact}`;
}
