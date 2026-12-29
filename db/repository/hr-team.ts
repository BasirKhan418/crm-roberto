/** Human resources (29 Dec 2026): the team of a manager, read from the employee files and the planning teams. Server-only. */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Employee from "@/db/models/Employee";
import Team from "@/db/models/Team";
import { teamOf } from "@/lib/hr/team";

type ObjectIdT = mongoose.Types.ObjectId;

/** Employee ids of the caller's team (lib/hr/team.ts); people who left stay in it, their past hours can still be read. */
export async function teamEmployeeIds(companyId: ObjectIdT, userId: string): Promise<string[]> {
  await ConnectDb();
  const [people, crews] = await Promise.all([
    Employee.find({ companyId }).select("_id userId managerId").lean<Array<{ _id: ObjectIdT; userId?: ObjectIdT | null; managerId?: ObjectIdT | null }>>(),
    Team.find({ companyId, leaderUserId: new mongoose.Types.ObjectId(userId), archivedAt: null }).select("leaderUserId memberUserIds").lean<Array<{ leaderUserId: ObjectIdT; memberUserIds?: ObjectIdT[] }>>(),
  ]);
  return teamOf(
    userId,
    people.map((row) => ({ _id: String(row._id), userId: row.userId ? String(row.userId) : null, managerId: row.managerId ? String(row.managerId) : null })),
    crews.map((row) => ({ leaderUserId: String(row.leaderUserId), memberUserIds: (row.memberUserIds ?? []).map(String) }))
  );
}
