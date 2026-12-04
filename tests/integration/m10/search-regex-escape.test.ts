/**
 * M10 security review (A03): list searches match the user's text literally. Regex metacharacters no longer act as
 * a pattern (".*" does not list every client) and an invalid pattern ("(") no longer throws.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import User from "@/db/models/User";
import { listClients } from "@/db/repository/client";
import { loadTenantScope } from "@/lib/company-scope";
import { makeClient, makeCompany, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

// Index builds of every imported model can take > 15 s on a loaded machine: do them in the hook, not in the test.
beforeAll(async () => {
  await startMongo();
  await Promise.all([Company, User, Client].map((model) => model.init()));
}, 120_000);
afterAll(stopMongo);
beforeEach(clearDb);

const options = (search: string) => ({ page: 1, limit: 20, search, sortBy: "createdAt", sortOrder: "desc" as const });

describe("client search escapes regex metacharacters", () => {
  it("matches literally", async () => {
    const company = await makeCompany({ name: "Escape Co" });
    const owner = await makeUser({ companyId: company._id, role: "administrator" });
    await makeClient({ userId: owner._id, companyId: company._id, fullName: "Dupont (Toitures) SARL" });
    await makeClient({ userId: owner._id, companyId: company._id, fullName: "Martin Bâtiment" });
    const scope = await loadTenantScope(company._id);

    expect((await listClients(scope, options(".*"))).items).toHaveLength(0);
    const paren = await listClients(scope, options("(Toitures)"));
    expect(paren.items.map((client) => client.fullName)).toEqual(["Dupont (Toitures) SARL"]);
    await expect(listClients(scope, options("("))).resolves.toBeDefined();
    expect((await listClients(scope, options("martin"))).items).toHaveLength(1);
  });
});
