/** Human resources (29 Dec 2026): whose payslip a file is, from its name (pure). Unsure = null: HR chooses. */
type Person = { _id: string; name: string; employeeNumber: string };

const words = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** « 2026-12_E-004_costa.pdf » → E-004; « Fiche Ana Costa.pdf » → the only person whose whole name is in it. */
export function matchPayslip(fileName: string, people: readonly Person[]): string | null {
  const tokens = words(fileName.replace(/\.[a-z0-9]+$/i, ""));
  const joined = ` ${tokens.join(" ")} `;
  const byNumber = people.filter((person) => {
    const number = words(person.employeeNumber);
    // A bare number (« 12 ») could be a day or a month: only numbers with a letter are trusted.
    return /[a-z]/i.test(person.employeeNumber) && number.length > 0 && (joined.includes(` ${number.join(" ")} `) || tokens.includes(number.join("")));
  });
  if (byNumber.length === 1) return byNumber[0]._id;
  const byName = people.filter((person) => {
    const name = words(person.name);
    return name.length > 1 && name.every((word) => tokens.includes(word));
  });
  // « Ana Costa » and « Ana Maria Costa »: the longest full name wins, if it is alone.
  const longest = Math.max(0, ...byName.map((person) => words(person.name).length));
  const best = byName.filter((person) => words(person.name).length === longest);
  return best.length === 1 ? best[0]._id : null;
}
