/**
 * M03/F5: language of the public share page from the Accept-Language header (EN or FR; French by default,
 * like the rest of ROBY for Luxembourg users).
 */
export function preferredShareLocale(header: string | null | undefined): "en" | "fr" {
  const ranked = String(header ?? "")
    .split(",")
    .map((part, index) => {
      const [tag, ...rest] = part.trim().split(";");
      const q = rest.map((value) => value.trim()).find((value) => value.startsWith("q="));
      const quality = q ? Number(q.slice(2)) : 1;
      return { lang: tag.toLowerCase().split("-")[0], quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter((entry) => entry.lang && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  const first = ranked.find((entry) => entry.lang === "en" || entry.lang === "fr");
  return first?.lang === "en" ? "en" : "fr";
}
