/**
 * Initials shown in a person's round avatar.
 *
 * Test report v3 (display): a lone « O » in a small circle reads as a zero.
 * Two words give their first letters (« Olavo Silva » → « OS »); a single
 * word gives its first two letters (« Olavo » → « OL »), so the avatar never
 * holds one round letter on its own.
 */
export function userInitials(name: string | null | undefined, fallback = "U"): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return fallback
  const letters = words.length >= 2
    ? `${firstLetter(words[0]!)}${firstLetter(words[1]!)}`
    : Array.from(words[0]!).filter((char) => /\p{L}|\p{N}/u.test(char)).slice(0, 2).join("")
  return letters.toLocaleUpperCase() || fallback
}

function firstLetter(word: string): string {
  return Array.from(word).find((char) => /\p{L}|\p{N}/u.test(char)) ?? ""
}
