/** Human resources (29 Dec 2026): who belongs to a manager's team (pure, client-safe). */
export type TeamPerson = { _id: string; userId: string | null; managerId: string | null };
export type TeamCrew = { leaderUserId: string | null; memberUserIds: string[] };

/**
 * The employees whose hours a manager follows: everyone below them through « Responsable » of the employee file (their
 * people, and the people of those), and the members of the planning teams they lead. Never their own file: nobody
 * approves their own hours.
 */
export function teamOf(userId: string, people: readonly TeamPerson[], crews: readonly TeamCrew[]): string[] {
  const own = people.find((person) => person.userId === userId)?._id ?? null;
  const team = new Set<string>();
  const waiting = own ? [own] : [];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    for (const person of people) {
      if (person.managerId !== next || person._id === own || team.has(person._id)) continue;
      team.add(person._id);
      waiting.push(person._id);
    }
  }
  const members = new Set(crews.filter((crew) => crew.leaderUserId === userId).flatMap((crew) => crew.memberUserIds));
  for (const person of people) if (person.userId && person._id !== own && members.has(person.userId)) team.add(person._id);
  return [...team];
}
