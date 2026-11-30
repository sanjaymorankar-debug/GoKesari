/**
 * Admin → Dealers → Regional Admin areas (docs/dealer-platform, brief §15), against real PostgreSQL:
 *   - an admin sets a Regional Admin's states / districts; the codes are cleaned and the change is audited
 *   - only an admin may set them, and only for a user who holds the Regional Admin role
 *   - the list shows every Regional Admin, with no areas until they are set
 */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { auditLogs } from "@/server/db/schema";
import { listRegionalAdmins, regionScope, setRegionScope } from "@/server/dealers/staff-access";
import { createUser, resetDatabase } from "../helpers/fixtures";

let admin: { id: string; role: "ADMIN" };

beforeEach(async () => {
  await resetDatabase();
  admin = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" };
});

describe("Regional Admin areas", () => {
  it("an admin sets states and districts; codes are cleaned, listed and audited", async () => {
    const regional = await createUser({ role: "REGIONAL_ADMIN" });
    expect((await listRegionalAdmins()).find((r) => r.userId === regional.id)?.codes).toEqual([]);

    const saved = await setRegionScope(admin, regional.id, [" mh ", "MH-PUN", "MH", "not a code!"]);
    expect(saved).toEqual(["MH", "MH-PUN"]);
    expect(await regionScope({ id: regional.id, role: "REGIONAL_ADMIN" })).toEqual(["MH", "MH-PUN"]);
    expect((await listRegionalAdmins()).find((r) => r.userId === regional.id)?.codes).toEqual(["MH", "MH-PUN"]);

    await setRegionScope(admin, regional.id, ["GJ"]);
    const audits = await db.select().from(auditLogs).where(and(eq(auditLogs.action, "staff.regional_admin_regions_set"), eq(auditLogs.entityId, regional.id)));
    expect(audits).toHaveLength(2);
    expect(audits.map((a) => a.newValue)).toContainEqual({ codes: ["GJ"] });
    expect(audits.map((a) => a.previousValue)).toContainEqual({ codes: ["MH", "MH-PUN"] });
  });

  it("refuses a non-admin, and a user who is not a Regional Admin", async () => {
    const regional = await createUser({ role: "REGIONAL_ADMIN" });
    const operator = { id: (await createUser({ role: "OPERATOR" })).id, role: "OPERATOR" as const };
    await expect(setRegionScope(operator, regional.id, ["MH"])).rejects.toThrow(/Only an admin/);
    const customer = await createUser({ role: "CUSTOMER" });
    await expect(setRegionScope(admin, customer.id, ["MH"])).rejects.toThrow(/only for a Regional Admin/);
    expect((await listRegionalAdmins()).map((r) => r.userId)).toEqual([regional.id]);
  });
});
