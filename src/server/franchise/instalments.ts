/**
 * Franchise fee in instalments (owner, 30-Nov-2026; docs/franchise/INSTALMENTS.md).
 *
 * A NEW franchise booking is paid in full (card, UPI, net banking … at the gateway), or — when the admin has it
 * switched on — as an advance (25% by default) and then 3 or 6 monthly instalments (admin-set). The advance is
 * the booking's first payment: it activates the zones exactly as a full payment does. Until the last instalment
 * is paid the owner's commission payouts are held (they are earned and paid later, never lost). A missed
 * instalment: reminders, then after the grace days the franchise is suspended, and after the release days the
 * zone is released (terminated) and the money paid is kept. Paying the overdue instalment lifts the suspension.
 *
 * Every instalment is a FRANCHISE_FEE payment intent on the booking (reference = booking id); the capture
 * handler tells the advance from a later instalment by the intent id stored on the schedule row.
 */
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";

import { conflict, notFound, validationFailed } from "@/lib/errors";
import { formatIst, istDate, rupees } from "@/lib/franchise";
import { instalmentDueAt, instalmentPlans, instalmentSplit, type InstalmentPlan } from "@/lib/franchise-instalments";
import { db, type DbClient } from "@/server/db";
import { dealers, franchiseAllocations, franchiseBookingInstalments, franchiseBookings, users, type FranchiseBooking, type FranchiseBookingInstalment, type UserRole } from "@/server/db/schema";
import { NOTIFICATION_TYPES } from "@/server/notifications/types";
import type { PaymentIntentRef } from "@/server/payments/intents";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { notify } from "@/server/services/notifications";
import { closeAllocationCodes } from "./codes";
import { franchiseConfig, instalmentSettingsOf, type FranchiseConfig } from "./config";
import { syncSoldOut } from "./zones";

export interface Actor {
  id: string;
  role: UserRole;
}

/** The end reason that marks a suspension made by the instalment sweep (lifted when the owner pays). */
export const EMI_SUSPEND_REASON = "instalment overdue";

/** The plans on offer for a total under the config in force (empty when switched off). */
export function plansFor(totalPaise: number, config: FranchiseConfig): InstalmentPlan[] {
  return instalmentPlans(totalPaise, instalmentSettingsOf(config));
}

/**
 * Fixes the booking's payment plan when its first payment starts (RESERVED only; once a payment has started the
 * plan stays). `count` null = pay in full. Returns the amount the first payment must be.
 */
export async function fixPaymentPlan(booking: FranchiseBooking, count: number | null, config: FranchiseConfig, now: Date, client: DbClient = db): Promise<number> {
  if (booking.status !== "RESERVED") return firstPaymentPaise(booking, client);
  if (count == null) {
    if (booking.instalmentCount != null) {
      await client.delete(franchiseBookingInstalments).where(eq(franchiseBookingInstalments.bookingId, booking.id));
      await client.update(franchiseBookings).set({ instalmentCount: null, updatedAt: new Date() }).where(eq(franchiseBookings.id, booking.id));
    }
    return booking.totalPaise;
  }
  if (booking.kind !== "NEW") throw validationFailed("A renewal is paid in full.");
  const s = instalmentSettingsOf(config);
  if (!s.enabled) throw conflict("Paying in instalments is not available at the moment. Please pay in full.");
  if (!s.counts.includes(count)) throw validationFailed(`Choose ${s.counts.join(" or ")} instalments.`);
  const parts = instalmentSplit(booking.totalPaise, s.advanceBp, count);
  await client.delete(franchiseBookingInstalments).where(eq(franchiseBookingInstalments.bookingId, booking.id));
  await client.insert(franchiseBookingInstalments).values(parts.map((amountPaise, seq) => ({ bookingId: booking.id, ownerDealerId: booking.ownerDealerId, seq, amountPaise, dueAt: instalmentDueAt(now, seq, s.intervalDays) })));
  await client.update(franchiseBookings).set({ instalmentCount: count, updatedAt: new Date() }).where(eq(franchiseBookings.id, booking.id));
  return parts[0];
}

/** What the booking's first payment is: the advance on an instalment plan, else the total. */
export async function firstPaymentPaise(booking: Pick<FranchiseBooking, "id" | "instalmentCount" | "totalPaise">, client: DbClient = db): Promise<number> {
  if (booking.instalmentCount == null) return booking.totalPaise;
  const [advance] = await client.select({ amountPaise: franchiseBookingInstalments.amountPaise }).from(franchiseBookingInstalments).where(and(eq(franchiseBookingInstalments.bookingId, booking.id), eq(franchiseBookingInstalments.seq, 0)));
  return advance ? Number(advance.amountPaise) : booking.totalPaise;
}

export async function scheduleOf(bookingId: string, client: DbClient = db): Promise<FranchiseBookingInstalment[]> {
  return client.select().from(franchiseBookingInstalments).where(eq(franchiseBookingInstalments.bookingId, bookingId)).orderBy(asc(franchiseBookingInstalments.seq));
}

/**
 * Inside the capture transaction: marks the advance paid and moves the schedule so the advance's due date is the
 * verified payment time (the buyer may have paid a while after choosing); the spacing stays as booked.
 */
export async function onAdvanceCaptured(client: DbClient, booking: FranchiseBooking, intent: PaymentIntentRef, now: Date): Promise<void> {
  const rows = await scheduleOf(booking.id, client);
  const advance = rows.find((r) => r.seq === 0);
  if (!advance) return;
  const shift = now.getTime() - advance.dueAt.getTime();
  for (const r of rows) {
    const dueAt = new Date(r.dueAt.getTime() + shift);
    await client
      .update(franchiseBookingInstalments)
      .set(r.seq === 0 ? { status: "PAID", paidAt: now, paymentIntentId: intent.id, dueAt, updatedAt: now } : { dueAt, updatedAt: now })
      .where(eq(franchiseBookingInstalments.id, r.id));
  }
}

/**
 * When the advance bought fewer zones than booked (a late payment lost a slot), the instalments still due shrink
 * in proportion: what is still owed = (total − cost of the lost zones) − (advance − its refund).
 */
export async function shrinkAfterLostZones(client: DbClient, bookingId: string, keptTotalPaise: number, advanceKeptPaise: number): Promise<void> {
  const due = await client.select().from(franchiseBookingInstalments).where(and(eq(franchiseBookingInstalments.bookingId, bookingId), eq(franchiseBookingInstalments.status, "DUE"))).orderBy(asc(franchiseBookingInstalments.seq));
  if (!due.length) return;
  const owed = Math.max(0, keptTotalPaise - advanceKeptPaise);
  const now = new Date();
  if (owed === 0) {
    await client.update(franchiseBookingInstalments).set({ status: "CANCELLED", note: "zones lost — nothing more owed", updatedAt: now }).where(inArray(franchiseBookingInstalments.id, due.map((d) => d.id)));
    return;
  }
  const each = Math.floor(owed / due.length);
  for (const [i, d] of due.entries()) {
    const amountPaise = i === due.length - 1 ? owed - each * (due.length - 1) : each;
    await client.update(franchiseBookingInstalments).set({ amountPaise, note: "reduced: a zone of this booking was lost", updatedAt: now }).where(eq(franchiseBookingInstalments.id, d.id));
  }
}

/** Every instalment still due is cancelled (the booking was refunded or ended). */
export async function cancelOpenInstalments(client: DbClient, bookingId: string, note: string): Promise<void> {
  await client.update(franchiseBookingInstalments).set({ status: "CANCELLED", note, updatedAt: new Date() }).where(and(eq(franchiseBookingInstalments.bookingId, bookingId), eq(franchiseBookingInstalments.status, "DUE")));
}

/* ============================================================= paying a later instalment */

/** Opens the gateway payment for the booking's next instalment (amount from the schedule, never the client). */
export async function startInstalmentPayment(bookingId: string, actor: Actor) {
  const [booking] = await db.select().from(franchiseBookings).where(eq(franchiseBookings.id, bookingId));
  if (!booking) throw notFound("Booking");
  const [owner] = await db.select({ id: dealers.id }).from(dealers).where(eq(dealers.userId, actor.id));
  if (!owner || owner.id !== booking.ownerDealerId) throw notFound("Booking");
  if (booking.instalmentCount == null) throw conflict("This booking is not paid in instalments.");
  if (booking.status !== "PAID") throw conflict("Pay the advance first.");
  const [next] = await db.select().from(franchiseBookingInstalments).where(and(eq(franchiseBookingInstalments.bookingId, booking.id), eq(franchiseBookingInstalments.status, "DUE"))).orderBy(asc(franchiseBookingInstalments.seq)).limit(1);
  if (!next) throw conflict("Every instalment of this booking is paid.");
  const ended = await db.select({ id: franchiseAllocations.id }).from(franchiseAllocations).where(and(eq(franchiseAllocations.bookingId, booking.id), inArray(franchiseAllocations.status, ["ACTIVE", "SUSPENDED"]))).limit(1);
  if (!ended.length) throw conflict("This franchise has ended; no more instalments can be paid.");
  const intents = await import("@/server/payments/intents");
  // An open checkout for this instalment is reused; after a failed or expired one, a new attempt gets a new key.
  const prior = next.paymentIntentId ? await intents.getPaymentIntentRow(next.paymentIntentId) : null;
  const reuse = prior && ["CREATED", "PENDING", "AUTHORIZED"].includes(prior.status) && (!prior.expiresAt || prior.expiresAt.getTime() > Date.now() + 60_000);
  const attempt = reuse ? prior.idempotencyKey : `franchise-instalment:${next.id}:${Date.now()}`;
  const [u] = await db.select({ name: users.name, email: users.email, phone: users.phone }).from(users).where(eq(users.id, actor.id));
  const created = await intents.createPaymentIntent({
    purpose: "FRANCHISE_FEE",
    referenceId: booking.id,
    userId: actor.id,
    amountPaise: Number(next.amountPaise),
    customer: { id: actor.id, name: u?.name ?? null, email: u?.email ?? null, phone: u?.phone ?? null },
    description: `GoKesari franchise — instalment ${next.seq} of ${booking.instalmentCount}`,
    idempotencyKey: attempt,
    mode: "CHECKOUT",
    returnPath: `/franchise/my?booking=${booking.id}`,
  });
  await db.transaction(async (tx) => {
    await tx.update(franchiseBookingInstalments).set({ paymentIntentId: created.intent.id, updatedAt: new Date() }).where(and(eq(franchiseBookingInstalments.id, next.id), eq(franchiseBookingInstalments.status, "DUE")));
    await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.FRANCHISE_BOOKING_CHANGED, entityType: "franchise_booking", entityId: booking.id, newValue: { instalmentPaymentStarted: created.intent.id, seq: next.seq, amountPaise: Number(next.amountPaise) } }, tx);
  });
  return created;
}

/**
 * Capture handler for a later instalment (called from onFranchiseFeeCaptured when the intent is not the
 * booking's first payment). Idempotent. Returns false when the intent is not one of this booking's instalments.
 */
export async function onInstalmentCaptured(intent: PaymentIntentRef, booking: FranchiseBooking, client: DbClient, afterCommit?: (task: () => Promise<void>) => void): Promise<boolean> {
  const [row] = await client.select().from(franchiseBookingInstalments).where(and(eq(franchiseBookingInstalments.bookingId, booking.id), eq(franchiseBookingInstalments.paymentIntentId, intent.id))).for("update");
  if (!row || row.seq === 0) return false;
  if (row.status === "PAID") return true;
  const now = new Date();
  if (row.status !== "DUE" || intent.amountPaise !== Number(row.amountPaise)) {
    // Money arrived for an instalment that is no longer due (cancelled / waived) or for a different amount:
    // recorded and flagged for a person (refund or credit) — never applied silently.
    await recordAudit({ action: AUDIT_ACTIONS.FRANCHISE_BOOKING_CHANGED, entityType: "franchise_booking", entityId: booking.id, newValue: { problem: "instalment_payment_not_applied", seq: row.seq, rowStatus: row.status, intentId: intent.id, intentAmount: intent.amountPaise, due: Number(row.amountPaise) } }, client);
    const payments = await import("@/server/payments/intents");
    const full = await payments.getPaymentIntentRow(intent.id, client);
    if (full) {
      const { flagPaymentForSupport } = await import("@/server/payments/intent-store");
      await flagPaymentForSupport(client, full, `Franchise instalment ${row.seq} (booking ${booking.id}) was paid but is ${row.status.toLowerCase()} or the amount differs — refund or apply it by hand.`, `franchise-instalment-unapplied:${row.id}:${intent.id}`);
    }
    return true;
  }
  await client.update(franchiseBookingInstalments).set({ status: "PAID", paidAt: now, updatedAt: now }).where(eq(franchiseBookingInstalments.id, row.id));
  const [left] = await client.select({ n: sql<number>`count(*)::int` }).from(franchiseBookingInstalments).where(and(eq(franchiseBookingInstalments.bookingId, booking.id), eq(franchiseBookingInstalments.status, "DUE")));
  const done = Number(left?.n ?? 0) === 0;
  if (done) await client.update(franchiseBookings).set({ fullyPaidAt: now, updatedAt: now }).where(eq(franchiseBookings.id, booking.id));
  // Paying lifts a suspension made for a missed instalment once nothing is overdue any more.
  const [overdue] = await client.select({ n: sql<number>`count(*)::int` }).from(franchiseBookingInstalments).where(and(eq(franchiseBookingInstalments.bookingId, booking.id), eq(franchiseBookingInstalments.status, "DUE"), lte(franchiseBookingInstalments.dueAt, now)));
  let resumed: string[] = [];
  if (Number(overdue?.n ?? 0) === 0) {
    const back = await client
      .update(franchiseAllocations)
      .set({ status: "ACTIVE", endReason: null, updatedAt: now })
      .where(and(eq(franchiseAllocations.bookingId, booking.id), eq(franchiseAllocations.status, "SUSPENDED"), eq(franchiseAllocations.endReason, EMI_SUSPEND_REASON)))
      .returning({ zoneId: franchiseAllocations.zoneId });
    resumed = back.map((b) => b.zoneId);
  }
  await recordAudit({ action: AUDIT_ACTIONS.FRANCHISE_BOOKING_CHANGED, entityType: "franchise_booking", entityId: booking.id, newValue: { instalmentPaid: row.seq, of: booking.instalmentCount, amountPaise: intent.amountPaise, intentId: intent.id, fullyPaid: done, resumed } }, client);
  const message = done
    ? `Instalment ${row.seq} of ${booking.instalmentCount} (${rupees(intent.amountPaise)}) received — your franchise is now fully paid. Commission held for the instalments is released with the next payout.`
    : `Instalment ${row.seq} of ${booking.instalmentCount} (${rupees(intent.amountPaise)}) received.${resumed.length ? ` ${resumed.join(", ")} ${resumed.length === 1 ? "is" : "are"} active again.` : ""}`;
  const send = () => tellOwner(booking.ownerDealerId, done ? "Franchise fully paid" : "Franchise instalment received", message, `franchise-instalment-paid:${row.id}`).catch((e: unknown) => console.error("[franchise] instalment notice failed", row.id, e));
  if (client === db) await send();
  else afterCommit?.(send);
  return true;
}

/* ============================================================= payout hold */

/** Whether the dealer still owes an instalment on a franchise (his commission payouts wait until it is paid). */
export async function owesInstalments(client: DbClient, dealerId: string): Promise<boolean> {
  const [r] = await client
    .select({ id: franchiseBookingInstalments.id })
    .from(franchiseBookingInstalments)
    .innerJoin(franchiseBookings, eq(franchiseBookings.id, franchiseBookingInstalments.bookingId))
    .where(and(eq(franchiseBookingInstalments.ownerDealerId, dealerId), eq(franchiseBookingInstalments.status, "DUE"), eq(franchiseBookings.status, "PAID")))
    .limit(1);
  return !!r;
}

/* ============================================================= daily sweep */

interface OpenRow {
  row: FranchiseBookingInstalment;
  booking: FranchiseBooking;
}

const DAY = 86_400_000;

/**
 * The franchise job: reminders (3 days before, on the day, and each day overdue up to the grace end), suspension
 * after the grace days, release (termination) after the release days. Each step once (dedupe keys / status).
 */
export async function sweepInstalments(now: Date, given?: FranchiseConfig): Promise<{ reminded: number; suspended: number; released: number }> {
  const config = given ?? (await franchiseConfig()).config;
  const s = instalmentSettingsOf(config);
  const open: OpenRow[] = (
    await db
      .select({ row: franchiseBookingInstalments, booking: franchiseBookings })
      .from(franchiseBookingInstalments)
      .innerJoin(franchiseBookings, eq(franchiseBookings.id, franchiseBookingInstalments.bookingId))
      .where(and(eq(franchiseBookingInstalments.status, "DUE"), eq(franchiseBookings.status, "PAID"), isNotNull(franchiseBookings.instalmentCount), isNull(franchiseBookings.fullyPaidAt), lte(franchiseBookingInstalments.dueAt, new Date(now.getTime() + 3 * DAY))))
      .orderBy(asc(franchiseBookingInstalments.dueAt))
  ).filter((r) => r.row.seq > 0);
  let reminded = 0;
  let suspended = 0;
  let released = 0;
  const handled = new Set<string>();
  for (const { row, booking } of open) {
    // One step per booking per run: its earliest open instalment decides.
    if (handled.has(booking.id)) continue;
    handled.add(booking.id);
    // A franchise ended another way (terminated, voided, expired): nothing more is owed on it.
    const [live] = await db.select({ id: franchiseAllocations.id }).from(franchiseAllocations).where(and(eq(franchiseAllocations.bookingId, booking.id), inArray(franchiseAllocations.status, ["ACTIVE", "SUSPENDED"]))).limit(1);
    if (!live) {
      await cancelOpenInstalments(db, booking.id, "the franchise ended");
      continue;
    }
    const lateDays = Math.floor((now.getTime() - row.dueAt.getTime()) / DAY);
    const amount = rupees(Number(row.amountPaise));
    if (lateDays >= s.releaseDays) {
      released += await releaseForNonPayment(booking, row, now);
      continue;
    }
    if (lateDays >= s.graceDays) {
      const n = await suspendForNonPayment(booking, row, now);
      suspended += n;
      if (n) continue;
    }
    const today = istDate(now);
    const title = lateDays < 0 ? "Franchise instalment due soon" : lateDays === 0 ? "Franchise instalment due today" : "Franchise instalment overdue";
    const message =
      lateDays < 0
        ? `Instalment ${row.seq} of ${booking.instalmentCount} (${amount}) is due on ${formatIst(row.dueAt)}. Pay it on your franchise page.`
        : lateDays === 0
          ? `Instalment ${row.seq} of ${booking.instalmentCount} (${amount}) is due today. Pay it on your franchise page.`
          : lateDays < s.graceDays
            ? `Instalment ${row.seq} of ${booking.instalmentCount} (${amount}) was due on ${formatIst(row.dueAt)}. Pay within ${s.graceDays - lateDays} day(s) to keep your franchise active.`
            : `Instalment ${row.seq} of ${booking.instalmentCount} (${amount}) is ${lateDays} days overdue and your franchise is suspended. Pay it by ${formatIst(new Date(row.dueAt.getTime() + s.releaseDays * DAY))} or the zone will be released.`;
    // Before the due date one reminder (3 days before); from the due date one a day.
    const key = lateDays < 0 ? `franchise-emi-soon:${row.id}` : `franchise-emi-due:${row.id}:${today}`;
    if (lateDays < 0 && lateDays < -3) continue;
    await tellOwner(booking.ownerDealerId, title, message, key).then(
      () => reminded++,
      (e: unknown) => console.error("[franchise] instalment reminder failed", row.id, e),
    );
  }
  return { reminded, suspended, released };
}

async function suspendForNonPayment(booking: FranchiseBooking, row: FranchiseBookingInstalment, now: Date): Promise<number> {
  const moved = await db.transaction(async (tx) => {
    const out = await tx
      .update(franchiseAllocations)
      .set({ status: "SUSPENDED", endReason: EMI_SUSPEND_REASON, updatedAt: now })
      .where(and(eq(franchiseAllocations.bookingId, booking.id), eq(franchiseAllocations.status, "ACTIVE")))
      .returning({ id: franchiseAllocations.id, zoneId: franchiseAllocations.zoneId });
    if (out.length) await recordAudit({ action: AUDIT_ACTIONS.FRANCHISE_ALLOCATION_CHANGED, entityType: "franchise_booking", entityId: booking.id, newValue: { suspended: out.map((o) => o.zoneId), reason: EMI_SUSPEND_REASON, seq: row.seq, dueAt: row.dueAt.toISOString() } }, tx);
    return out;
  });
  if (moved.length) {
    await tellOwner(booking.ownerDealerId, "Franchise suspended — instalment overdue", `Instalment ${row.seq} of ${booking.instalmentCount} (${rupees(Number(row.amountPaise))}) was due on ${formatIst(row.dueAt)}. ${moved.map((m) => m.zoneId).join(", ")} ${moved.length === 1 ? "is" : "are"} suspended until it is paid.`, `franchise-emi-suspended:${row.id}`).catch((e: unknown) => console.error("[franchise] suspension notice failed", row.id, e));
  }
  return moved.length;
}

async function releaseForNonPayment(booking: FranchiseBooking, row: FranchiseBookingInstalment, now: Date): Promise<number> {
  const ended = await db.transaction(async (tx) => {
    const allocs = await tx.select().from(franchiseAllocations).where(and(eq(franchiseAllocations.bookingId, booking.id), inArray(franchiseAllocations.status, ["ACTIVE", "SUSPENDED"]))).for("update");
    const reason = `instalment ${row.seq} not paid (due ${istDate(row.dueAt)})`;
    for (const a of allocs) {
      await tx.update(franchiseAllocations).set({ status: "TERMINATED", endedAt: now, endReason: reason, tailEndAt: now, updatedAt: now }).where(eq(franchiseAllocations.id, a.id));
      await closeAllocationCodes(tx, a, now);
    }
    await cancelOpenInstalments(tx, booking.id, reason);
    await tx.update(franchiseBookings).set({ failureReason: `released: ${reason}; the money paid is kept`, updatedAt: now }).where(eq(franchiseBookings.id, booking.id));
    await recordAudit({ action: AUDIT_ACTIONS.FRANCHISE_ALLOCATION_CHANGED, entityType: "franchise_booking", entityId: booking.id, newValue: { released: allocs.map((a) => a.zoneId), reason, seq: row.seq } }, tx);
    return allocs.map((a) => a.zoneId);
  });
  for (const z of ended) await syncSoldOut(z).catch((e: unknown) => console.error("[franchise] sold-out sync failed", z, e));
  if (ended.length) {
    await tellOwner(booking.ownerDealerId, "Franchise zone released — instalment not paid", `Instalment ${row.seq} of ${booking.instalmentCount} was not paid. ${ended.join(", ")} ${ended.length === 1 ? "has" : "have"} been released. The amount already paid is not refundable, as agreed at booking.`, `franchise-emi-released:${booking.id}`).catch((e: unknown) => console.error("[franchise] release notice failed", booking.id, e));
  }
  return ended.length;
}

async function tellOwner(ownerDealerId: string, title: string, message: string, dedupeKey: string): Promise<void> {
  const [owner] = await db.select({ userId: dealers.userId }).from(dealers).where(eq(dealers.id, ownerDealerId));
  if (!owner?.userId) return;
  await notify({ userId: owner.userId, type: NOTIFICATION_TYPES.FRANCHISE_NOTICE, vars: { title, message }, actionUrl: "/franchise/my", channels: ["PUSH", "SMS", "WHATSAPP"], dedupeKey });
}

/* ============================================================= views */

export interface InstalmentView {
  seq: number;
  amountPaise: number;
  dueAt: string;
  dueIst: string;
  status: FranchiseBookingInstalment["status"];
  paidIst: string | null;
  overdue: boolean;
}

/** The schedule of each instalment booking of an owner (for /franchise/my and the receipt). */
export async function instalmentViews(bookingIds: string[], now: Date = new Date()): Promise<Map<string, InstalmentView[]>> {
  const out = new Map<string, InstalmentView[]>();
  if (!bookingIds.length) return out;
  const rows = await db.select().from(franchiseBookingInstalments).where(inArray(franchiseBookingInstalments.bookingId, bookingIds)).orderBy(asc(franchiseBookingInstalments.seq));
  for (const r of rows) {
    const list = out.get(r.bookingId) ?? [];
    list.push({ seq: r.seq, amountPaise: Number(r.amountPaise), dueAt: r.dueAt.toISOString(), dueIst: formatIst(r.dueAt), status: r.status, paidIst: r.paidAt ? formatIst(r.paidAt) : null, overdue: r.status === "DUE" && r.dueAt.getTime() <= now.getTime() });
    out.set(r.bookingId, list);
  }
  return out;
}
