/** v3 I16/I27: "17 %" / "8,5 %" in French (no-break space), "17%" in English, without trailing zeros. */
export function formatPdfPercent(value: number, locale: 'en' | 'fr'): string {
  const rounded = Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  const text = locale === 'fr' ? String(rounded).replace('.', ',') : String(rounded);
  return locale === 'fr' ? `${text} %` : `${text}%`;
}
