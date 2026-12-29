/** Human resources (29 Dec 2026): whose payslip a file is, from its name (pure). Unsure = null: HR chooses. */
type Person = { _id: string; name: string; employeeNumber: string };

const words = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Everyone the file name can mean, and whether the employee number said so. */
function candidates(fileName: string, people: readonly Person[]): { people: Person[]; byNumber: boolean } {
  const tokens = words(fileName.replace(/\.[a-z0-9]+$/i, ""));
  const joined = ` ${tokens.join(" ")} `;
  const byNumber = people.filter((person) => {
    const number = words(person.employeeNumber);
    // A bare number (« 12 ») could be a day or a month: only numbers with a letter are trusted.
    return /[a-z]/i.test(person.employeeNumber) && number.length > 0 && (joined.includes(` ${number.join(" ")} `) || tokens.includes(number.join("")));
  });
  if (byNumber.length === 1) return { people: byNumber, byNumber: true };
  const byName = people.filter((person) => {
    const name = words(person.name);
    return name.length > 1 && name.every((word) => tokens.includes(word));
  });
  // « Ana Costa » and « Ana Maria Costa »: the longest full name wins, if it is alone.
  const longest = Math.max(0, ...byName.map((person) => words(person.name).length));
  const best = byName.filter((person) => words(person.name).length === longest);
  return { people: best.length ? best : byNumber, byNumber: false };
}

/** « 2026-12_E-004_costa.pdf » → E-004; « Fiche Ana Costa.pdf » → the only person whose whole name is in it. */
export function matchPayslip(fileName: string, people: readonly Person[]): string | null {
  const found = candidates(fileName, people).people;
  return found.length === 1 ? found[0]._id : null;
}

/** The file name fits several people equally well (two « Ana Costa »). */
export const matchesSeveral = (fileName: string, people: readonly Person[]): boolean => candidates(fileName, people).people.length > 1;

/** People whose name looks like the chosen one (at least two words in common), unless the number in the file name is theirs. */
export function closeNames(fileName: string, employeeId: string, people: readonly Person[]): Person[] {
  const found = candidates(fileName, people);
  if (found.byNumber && found.people[0]._id === employeeId) return [];
  const own = new Set(words(people.find((person) => person._id === employeeId)?.name ?? ""));
  return people.filter((person) => person._id !== employeeId && words(person.name).filter((word) => own.has(word)).length >= 2);
}
