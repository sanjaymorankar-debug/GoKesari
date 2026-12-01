/**
 * Purchase prices stay the shop's own (owner, 01-Dec-2026). The shop owner always sees them;
 * GoKesari support sees them only for a support ticket the owner has approved, by quoting that
 * ticket's number (TKT-…). The approval ends when the owner stops it, after APPROVAL_DAYS, or
 * when the ticket is resolved or closed. Every approval, stop and staff view is in the audit log.
 */
import { and, desc, eq, gt, isNull, notInArray, or } from "drizzle-orm";

import { forbidden, notFound, validationFailed } from "@/lib/errors";
import { db } from "@/server/db";
import { integrationCostAccess, shops, supportTickets } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import type { IntegrationActor } from "./connections";

export const APPROVAL_DAYS = 7;
const FINISHED = ["RESOLVED", "CLOSED"];

export const normaliseTicketNumber = (raw: string): string | null => {
  const m = raw.trim().toUpperCase().match(/^(?:TKT-?)?(\d{1,9})$/);
  return m ? `TKT-${m[1].padStart(6, "0")}` : null;
};

async function shopOwnerId(shopId: string): Promise<string> {
  const [shop] = await db.select({ ownerId: shops.ownerId }).from(shops).where(and(eq(shops.id, shopId), isNull(shops.deletedAt)));
  if (!shop) throw notFound("Shop");
  return shop.ownerId;
}

/** The shop's open tickets (about this shop, or raised by its owner) and whether each is approved. */
export async function listCostAccess(shopId: string) {
  const ownerId = await shopOwnerId(shopId);
  const tickets = await db
    .select({ id: supportTickets.id, ticketNumber: supportTickets.ticketNumber, subject: supportTickets.subject, status: supportTickets.status, createdAt: supportTickets.createdAt })
    .from(supportTickets)
    .where(and(or(eq(supportTickets.shopId, shopId), eq(supportTickets.requesterId, ownerId)), notInArray(supportTickets.status, FINISHED)))
    .orderBy(desc(supportTickets.createdAt))
    .limit(20);
  const grants = await db.select().from(integrationCostAccess).where(eq(integrationCostAccess.shopId, shopId));
  const now = Date.now();
  return tickets.map((t) => {
    const g = grants.find((x) => x.ticketId === t.id);
    const active = Boolean(g && !g.revokedAt && g.expiresAt.getTime() > now);
    return { ...t, allowed: active, allowedUntil: active ? g!.expiresAt : null };
  });
}

async function ownersTicket(shopId: string, ticketNumber: string) {
  const number = normaliseTicketNumber(ticketNumber);
  if (!number) throw validationFailed("Give the ticket number, e.g. TKT-000123.");
  const ownerId = await shopOwnerId(shopId);
  const [ticket] = await db.select().from(supportTickets).where(eq(supportTickets.ticketNumber, number));
  if (!ticket || (ticket.shopId !== shopId && ticket.requesterId !== ownerId)) throw notFound("Ticket for this shop");
  return ticket;
}

/** The owner allows support to see purchase prices for one of the shop's open tickets. */
export async function approveCostAccess(shopId: string, actor: IntegrationActor, ticketNumber: string) {
  if (actor.via !== "OWNER") throw forbidden("Only the shop owner can allow this.");
  const ticket = await ownersTicket(shopId, ticketNumber);
  if (FINISHED.includes(ticket.status)) throw validationFailed("This ticket is already resolved or closed.");
  const expiresAt = new Date(Date.now() + APPROVAL_DAYS * 86_400_000);
  await db.transaction(async (tx) => {
    await tx
      .insert(integrationCostAccess)
      .values({ shopId, ticketId: ticket.id, approvedBy: actor.id, expiresAt })
      .onConflictDoUpdate({
        target: [integrationCostAccess.shopId, integrationCostAccess.ticketId],
        set: { approvedBy: actor.id, approvedAt: new Date(), expiresAt, revokedAt: null },
      });
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.INTEGRATION_COST_ACCESS_APPROVED, entityType: "shop", entityId: shopId, newValue: { ticket: ticket.ticketNumber, until: expiresAt.toISOString() } },
      tx,
    );
  });
  return { ticketNumber: ticket.ticketNumber, allowedUntil: expiresAt };
}

/** The owner stops it again. */
export async function stopCostAccess(shopId: string, actor: IntegrationActor, ticketNumber: string) {
  if (actor.via !== "OWNER") throw forbidden("Only the shop owner can change this.");
  const ticket = await ownersTicket(shopId, ticketNumber);
  await db.transaction(async (tx) => {
    await tx
      .update(integrationCostAccess)
      .set({ revokedAt: new Date() })
      .where(and(eq(integrationCostAccess.shopId, shopId), eq(integrationCostAccess.ticketId, ticket.id), isNull(integrationCostAccess.revokedAt)));
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.INTEGRATION_COST_ACCESS_STOPPED, entityType: "shop", entityId: shopId, newValue: { ticket: ticket.ticketNumber } },
      tx,
    );
  });
}

/**
 * Whether this viewer gets the purchase prices. The owner (and the shop's own people): always.
 * Support: only with `ticket` = a ticket of this shop the owner approved, still open and in time
 * — each such view is recorded. Support without a ticket: hidden, no error. A wrong or ended
 * ticket: refused, saying why.
 */
export async function costVisibleTo(shopId: string, actor: IntegrationActor, ticket: string | null | undefined, what: string): Promise<boolean> {
  if (actor.via === "OWNER") return true;
  if (!ticket) return false;
  const number = normaliseTicketNumber(ticket);
  if (!number) throw validationFailed("Give the ticket number, e.g. TKT-000123.");
  const [row] = await db
    .select({ ticketNumber: supportTickets.ticketNumber, status: supportTickets.status })
    .from(integrationCostAccess)
    .innerJoin(supportTickets, eq(supportTickets.id, integrationCostAccess.ticketId))
    .where(
      and(
        eq(integrationCostAccess.shopId, shopId),
        eq(supportTickets.ticketNumber, number),
        isNull(integrationCostAccess.revokedAt),
        gt(integrationCostAccess.expiresAt, new Date()),
      ),
    );
  if (!row || FINISHED.includes(row.status)) {
    throw forbidden(`The shop owner has not allowed purchase prices for ${number}, or that permission has ended (stopped, ${APPROVAL_DAYS} days passed, or the ticket is resolved).`);
  }
  await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.INTEGRATION_COST_VIEWED, entityType: "shop", entityId: shopId, newValue: { ticket: number, what } });
  return true;
}
