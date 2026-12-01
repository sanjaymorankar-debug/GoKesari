/**
 * Purchase prices stay the shop's own (owner, 01-Dec-2026): GoKesari support sees them only for a
 * support ticket the shop owner approved, quoting its number; the approval ends when stopped, after
 * 7 days, or when the ticket is resolved. Every approval, stop and staff view is in the audit log.
 */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { auditLogs, integrationCostAccess, supportTickets } from "@/server/db/schema";
import type { IntegrationActor } from "@/server/integrations/connections";
import { approveCostAccess, costVisibleTo, listCostAccess, normaliseTicketNumber, stopCostAccess } from "@/server/integrations/cost-access";
import { createShop, createUser, resetDatabase } from "../helpers/fixtures";

let owner: IntegrationActor;
let support: IntegrationActor;
let shopId = "";

async function ticket(forShop: string | null, requesterId: string, status = "OPEN") {
  const later = new Date(Date.now() + 86_400_000);
  const [row] = await db
    .insert(supportTickets)
    .values({ requesterId, requesterRole: "SHOP_OWNER", shopId: forShop, category: "OTHER", subject: "Prices look wrong", description: "Please check my purchase prices.", status, acknowledgeBy: later, resolveBy: later })
    .returning();
  return row;
}

beforeEach(async () => {
  await resetDatabase();
  const ownerUser = await createUser({ role: "SHOP_OWNER" });
  owner = { id: ownerUser.id, role: "SHOP_OWNER", via: "OWNER" };
  support = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN", via: "SUPPORT" };
  shopId = (await createShop(ownerUser.id, { name: "Cost Shop" })).id;
});

describe("purchase prices: support only with the owner's approved ticket", () => {
  it("the owner always sees them; support without a ticket does not (no error)", async () => {
    expect(await costVisibleTo(shopId, owner, null, "test")).toBe(true);
    expect(await costVisibleTo(shopId, support, null, "test")).toBe(false);
  });

  it("a ticket the owner has not approved is refused", async () => {
    const t = await ticket(shopId, owner.id);
    await expect(costVisibleTo(shopId, support, t.ticketNumber, "test")).rejects.toThrow(/has not allowed/);
  });

  it("approved: support quoting the ticket sees them, and the view is recorded; stopped: refused again", async () => {
    const t = await ticket(shopId, owner.id);
    expect((await listCostAccess(shopId)).map((x) => [x.ticketNumber, x.allowed])).toEqual([[t.ticketNumber, false]]);
    await approveCostAccess(shopId, owner, t.ticketNumber);
    expect((await listCostAccess(shopId))[0].allowed).toBe(true);
    // The number may be typed loosely.
    expect(await costVisibleTo(shopId, support, t.ticketNumber.replace("TKT-", "").replace(/^0+/, ""), "match items screen")).toBe(true);
    const views = await db.select().from(auditLogs).where(and(eq(auditLogs.action, "integration.cost_viewed"), eq(auditLogs.entityId, shopId)));
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ actorId: support.id, newValue: { ticket: t.ticketNumber, what: "match items screen" } });

    await stopCostAccess(shopId, owner, t.ticketNumber);
    await expect(costVisibleTo(shopId, support, t.ticketNumber, "test")).rejects.toThrow(/has not allowed/);
  });

  it("ends when the ticket is resolved or after 7 days", async () => {
    const t = await ticket(shopId, owner.id);
    await approveCostAccess(shopId, owner, t.ticketNumber);
    await db.update(supportTickets).set({ status: "RESOLVED" }).where(eq(supportTickets.id, t.id));
    await expect(costVisibleTo(shopId, support, t.ticketNumber, "test")).rejects.toThrow(/has not allowed/);

    const t2 = await ticket(shopId, owner.id);
    await approveCostAccess(shopId, owner, t2.ticketNumber);
    await db.update(integrationCostAccess).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(integrationCostAccess.ticketId, t2.id));
    await expect(costVisibleTo(shopId, support, t2.ticketNumber, "test")).rejects.toThrow(/has not allowed/);
  });

  it("only the owner approves, only their own shop's open tickets, and one shop's approval does not open another", async () => {
    const t = await ticket(shopId, owner.id);
    await expect(approveCostAccess(shopId, support, t.ticketNumber)).rejects.toThrow(/Only the shop owner/);

    const stranger = await createUser({ role: "CUSTOMER" });
    const other = await ticket(null, stranger.id);
    await expect(approveCostAccess(shopId, owner, other.ticketNumber)).rejects.toThrow();

    const closed = await ticket(shopId, owner.id, "CLOSED");
    await expect(approveCostAccess(shopId, owner, closed.ticketNumber)).rejects.toThrow(/resolved or closed/);

    const otherOwner = await createUser({ role: "SHOP_OWNER" });
    const otherShop = (await createShop(otherOwner.id, { name: "Other Shop" })).id;
    await approveCostAccess(shopId, owner, t.ticketNumber);
    await expect(costVisibleTo(otherShop, support, t.ticketNumber, "test")).rejects.toThrow(/has not allowed/);
  });

  it("reads ticket numbers in the usual ways", () => {
    expect(normaliseTicketNumber("TKT-000108")).toBe("TKT-000108");
    expect(normaliseTicketNumber("tkt108")).toBe("TKT-000108");
    expect(normaliseTicketNumber(" 108 ")).toBe("TKT-000108");
    expect(normaliseTicketNumber("ABC-1")).toBeNull();
  });
});
