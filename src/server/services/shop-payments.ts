/**
 * Registration-fee and renewal payments (requirements §3, §4.2, §15).
 *
 * Financial rows here are **immutable**. There is deliberately no update and no
 * delete: a correction is a new REVERSAL or REFUND row that points at the
 * original via `reversal_of_id`. This is the same discipline the wallet ledger
 * uses, for the same reason — a payment history that can be edited is not a
 * payment history.
 *
 * `shops.amount_paid_paise` and `shops.fee_payment_status` are running
 * aggregates maintained in the *same transaction* as the ledger write, so the
 * summary can never drift from the rows it summarises.
 */
import { and, desc, eq, isNull, like, sql } from "drizzle-orm";

import { conflict, forbidden, notFound, validationFailed } from "@/lib/errors";
import { formatPaise } from "@/lib/money";
import { db, type DbClient } from "@/server/db";
import {
  shopPayments,
  shops,
  type FeePaymentStatus,
  type ShopPayment,
  type ShopPaymentMethod,
  type ShopPaymentType,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import {
  noteRegistrationPayment,
  refreshRegistrationStatusSafely,
  rollBackUnpaidMembershipPeriods,
  settleMembershipAfterPayment,
  type MembershipSettlement,
  type RenewalQuote,
} from "./shop-membership";
import { autoApproveShopIfReady } from "./shops";
import { reverseShopCommissionSafely, reverseWaivedFeeCommissionSafely } from "@/server/dealers/commission";

interface Actor {
  id: string;
  role: UserRole;
}

/**
 * Allocates a receipt reference: one more than the highest number used this
 * year. It used to be the row count + 1, which collided for good once any
 * payment row had been deleted (test.gokesari.com, 30 Oct 2026: 9 rows numbered
 * 4–12, so every new payment tried PAY-2026-000010 and failed). The UNIQUE index
 * on `reference` is the real guarantee: two payments at the same instant may
 * still pick the same number, and the second fails and is retried by its caller
 * (the gateway's webhook redelivery, or the person pressing again).
 */
export async function nextReference(tx: DbClient): Promise<string> {
  const prefix = `PAY-${new Date().getFullYear()}-`;
  // Zero-padded to six digits, so the text maximum is the numeric maximum.
  const [{ last }] = await tx
    .select({ last: sql<string | null>`MAX(${shopPayments.reference})` })
    .from(shopPayments)
    .where(like(shopPayments.reference, `${prefix}%`));
  const n = last ? Number.parseInt(last.slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(6, "0")}`;
}

/**
 * Recomputes a shop's settlement summary from the ledger.
 *
 * Deliberately derived by SUM over the rows rather than incremented, so a
 * reversal, refund or adjustment all fall out of the same arithmetic and the
 * denormalised column cannot drift.
 */
async function recomputeShopSettlement(
  tx: DbClient,
  shopId: string,
): Promise<{ amountPaidPaise: number; feePaymentStatus: FeePaymentStatus }> {
  const [shop] = await tx
    .select({
      registrationFeePaise: shops.registrationFeePaise,
      feePaymentStatus: shops.feePaymentStatus,
    })
    .from(shops)
    .where(eq(shops.id, shopId))
    .limit(1);
  if (!shop) throw notFound("Shop");

  const [{ paid }] = await tx
    .select({
      paid: sql<number>`COALESCE(SUM(${shopPayments.amountPaise}), 0)::bigint`,
    })
    .from(shopPayments)
    .where(eq(shopPayments.shopId, shopId));

  const amountPaidPaise = Number(paid);
  const fee = shop.registrationFeePaise ?? 0;

  // A cancelled registration stays cancelled — settlement arithmetic does not
  // resurrect it.
  let status: FeePaymentStatus;
  if (shop.feePaymentStatus === "CANCELLED") {
    status = "CANCELLED";
  } else if (amountPaidPaise <= 0) {
    status = fee > 0 ? "PENDING" : "PAID";
  } else if (amountPaidPaise >= fee) {
    status = "PAID";
  } else {
    status = "PARTIALLY_PAID";
  }

  await tx
    .update(shops)
    .set({ amountPaidPaise, feePaymentStatus: status, updatedAt: new Date() })
    .where(eq(shops.id, shopId));

  return { amountPaidPaise, feePaymentStatus: status };
}

export interface RecordPaymentInput {
  shopId: string;
  paymentType: ShopPaymentType;
  /** Positive paise. Direction is derived from paymentType, not from the sign. */
  amountPaise: number;
  method?: ShopPaymentMethod;
  transactionId?: string | null;
  paidAt?: Date;
  note?: string | null;
  receiptUrl?: string | null;
  /** 0189: an online renewal's fee quote (the period's fee and its GST) and its payment intent. */
  membership?: { quote?: RenewalQuote | null; paymentIntentId?: string | null };
}

/**
 * Records a received payment against a shop's registration fee.
 *
 * The caller supplies a positive amount and a type; REFUND/REVERSAL are stored
 * negative so that SUM(amount_paise) is always the net settled figure.
 */
export async function recordPayment(
  input: RecordPaymentInput,
  actor: Actor,
  /**
   * batch-2026-10 WS-D: an ambient transaction (the payment-capture
   * transaction). The ledger write then commits with it, and the auto-approval
   * check is left to the caller to run after that commit. Default: its own
   * transaction and the check straight after, as before.
   */
  client: DbClient = db,
): Promise<{ payment: ShopPayment; amountPaidPaise: number; feePaymentStatus: FeePaymentStatus; membership: MembershipSettlement | null }> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw validationFailed("Payment amount must be a positive whole number of paise.");
  }
  if (input.paymentType === "REVERSAL") {
    throw validationFailed("Use reversePayment() to reverse an existing payment.");
  }

  const recorded = await client.transaction(async (tx) => {
    const [shop] = await tx
      .select({
        id: shops.id,
        ownerId: shops.ownerId,
        registrationFeePaise: shops.registrationFeePaise,
        registrationFeeBasePaise: shops.registrationFeeBasePaise,
        registrationFeeGstRateBp: shops.registrationFeeGstRateBp,
        // 0210: the shop's own / its type's renewal fee.
        renewalFeePaise: shops.renewalFeePaise,
        shopType: shops.shopType,
        // 0242: after a free trial the renewal is the standard fee as it is then.
        registrationTrialDays: shops.registrationTrialDays,
        annualTurnoverRupees: shops.annualTurnoverRupees,
      })
      .from(shops)
      .where(and(eq(shops.id, input.shopId), isNull(shops.deletedAt)))
      .for("update")
      .limit(1);
    if (!shop) throw notFound("Shop");

    // TC-FLD-113: one bank / UPI transaction is one payment — a reference
    // already recorded is refused (a refund may quote the payment it returns).
    const transactionId = input.transactionId?.trim() || null;
    if (transactionId && input.paymentType !== "REFUND") {
      const [used] = await tx
        .select({ reference: shopPayments.reference })
        .from(shopPayments)
        .where(
          and(
            sql`lower(${shopPayments.transactionId}) = lower(${transactionId})`,
            sql`${shopPayments.paymentType} NOT IN ('REFUND', 'REVERSAL')`,
          ),
        )
        .limit(1);
      if (used) {
        throw conflict(`Transaction reference ${transactionId} is already recorded (payment ${used.reference}).`, {
          fields: { transactionId: "This reference was already recorded." },
        });
      }
    }

    const signed =
      input.paymentType === "REFUND" ? -input.amountPaise : input.amountPaise;

    const [payment] = await tx
      .insert(shopPayments)
      .values({
        reference: await nextReference(tx),
        shopId: shop.id,
        ownerId: shop.ownerId,
        paymentType: input.paymentType,
        amountPaise: signed,
        method: input.method ?? "CASH",
        transactionId,
        feeSnapshotPaise: shop.registrationFeePaise,
        paidAt: input.paidAt ?? new Date(),
        note: input.note ?? null,
        receiptUrl: input.receiptUrl ?? null,
        recordedBy: actor.id,
      })
      .returning();

    const settlement = await recomputeShopSettlement(tx, shop.id);
    // D-69: a registration fee or renewal extends the membership — 0189: only once the period's fee is
    // fully paid (a part payment waits for the rest); a refund that leaves periods unpaid takes them back.
    let membership: MembershipSettlement | null = null;
    if (input.paymentType === "REGISTRATION_FEE" || input.paymentType === "RENEWAL") {
      membership = await settleMembershipAfterPayment(tx, shop, payment, {
        quote: input.membership?.quote ?? null,
        paymentIntentId: input.membership?.paymentIntentId ?? null,
      });
      // 0210 registration subscription: last payment, start date, overrides ended by a new period.
      await noteRegistrationPayment(tx, shop.id, payment, membership.periodEnd);
      // 0229 (docs/fee-pay-later-2026-11): a fee paid in full ends the shop's pay-later request.
      if (settlement.feePaymentStatus === "PAID") {
        const { settlePayLater } = await import("./fee-pay-later");
        await settlePayLater(tx, shop.id, payment.method === "PAYOUT_DEDUCTION" ? "paid in full from payouts" : `payment ${payment.reference}`);
      }
    } else if (input.paymentType === "REFUND") {
      await rollBackUnpaidMembershipPeriods(tx, shop.id, payment.id, `refund ${payment.reference}`);
    }

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SHOP_PAYMENT_RECORDED,
        entityType: "shop_payment",
        entityId: payment.id,
        newValue: {
          reference: payment.reference,
          shopId: shop.id,
          type: payment.paymentType,
          amountPaise: payment.amountPaise,
          method: payment.method,
          feePaymentStatus: settlement.feePaymentStatus,
          membershipUntil: membership?.periodEnd?.toISOString() ?? null,
        },
      },
      tx,
    );

    return { payment, ...settlement, membership };
  });
  // Event layer: a settled fee may be the last thing a pending shop was waiting for.
  if (recorded.feePaymentStatus === "PAID" && client === db) {
    await autoApproveShopIfReady(input.shopId).catch((error) =>
      console.error("[shop-payments] auto-approval check failed", input.shopId, error),
    );
  }
  // docs/dealer-programme: a refunded registration fee takes back the dealer's commission for the shop.
  if (input.paymentType === "REFUND" && client === db) await reverseShopCommissionSafely(input.shopId, "registration fee refunded", actor);
  // TIERED (0136): a paid renewal of a shop still active earns its direct earner the renewal commission.
  // 0210: only while rule shopRegistrationSubscription.payCommissionOnRenewals is on (owner brief 25-Nov-2026, default off).
  // 0242: the first fee paid after a free trial earns the registration-fee commission instead (registration-trial.ts).
  if (input.paymentType === "RENEWAL" && client === db) {
    await (await import("./registration-trial")).afterRenewalPaid(input.shopId, recorded.payment.id, actor);
  }
  // 0210: the stored registration status follows every fee payment, refund and reversal (after commit).
  if (client === db) await refreshRegistrationStatusSafely(input.shopId);
  return recorded;
}

/**
 * Reverses a payment recorded in error (§15 "use reversal, not deletion").
 *
 * The original row is left exactly as written; a mirror-image row is appended.
 */
export async function reversePayment(
  paymentId: string,
  reason: string,
  actor: Actor,
): Promise<{ reversal: ShopPayment; amountPaidPaise: number; feePaymentStatus: FeePaymentStatus }> {
  const result = await db.transaction(async (tx) => {
    const [original] = await tx
      .select()
      .from(shopPayments)
      .where(eq(shopPayments.id, paymentId))
      .limit(1);
    if (!original) throw notFound("Payment");

    const [alreadyReversed] = await tx
      .select({ id: shopPayments.id })
      .from(shopPayments)
      .where(eq(shopPayments.reversalOfId, paymentId))
      .limit(1);
    if (alreadyReversed) throw conflict("That payment has already been reversed.");

    const [reversal] = await tx
      .insert(shopPayments)
      .values({
        reference: await nextReference(tx),
        shopId: original.shopId,
        ownerId: original.ownerId,
        paymentType: "REVERSAL",
        amountPaise: -original.amountPaise,
        method: original.method,
        transactionId: original.transactionId,
        feeSnapshotPaise: original.feeSnapshotPaise,
        note: reason,
        reversalOfId: original.id,
        recordedBy: actor.id,
      })
      .returning();

    const settlement = await recomputeShopSettlement(tx, original.shopId);
    // 0189: reversing a fee payment takes back the membership period(s) it no longer pays for.
    if (original.paymentType === "REGISTRATION_FEE" || original.paymentType === "RENEWAL") {
      await rollBackUnpaidMembershipPeriods(tx, original.shopId, reversal.id, `reversal ${reversal.reference}: ${reason}`);
    }

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SHOP_PAYMENT_REVERSED,
        entityType: "shop_payment",
        entityId: reversal.id,
        previousValue: {
          reference: original.reference,
          amountPaise: original.amountPaise,
        },
        newValue: { reference: reversal.reference, reason },
      },
      tx,
    );

    return { reversal, ...settlement };
  });
  // docs/dealer-programme: a fee no longer settled takes back the dealer's commission for the shop.
  if (result.feePaymentStatus !== "PAID") await reverseShopCommissionSafely(result.reversal.shopId, `registration fee payment reversed: ${reason}`, actor);
  await refreshRegistrationStatusSafely(result.reversal.shopId); // 0206
  return result;
}

export async function listPaymentsForShop(shopId: string): Promise<ShopPayment[]> {
  return db
    .select()
    .from(shopPayments)
    .where(eq(shopPayments.shopId, shopId))
    .orderBy(desc(shopPayments.paidAt));
}

/** All payments across all shops — operator/admin only (PAYMENT_VIEW_ANY). */
export async function listAllPayments(limit = 200) {
  return db
    .select({
      payment: shopPayments,
      shopName: shops.name,
      shopSlug: shops.slug,
    })
    .from(shopPayments)
    .innerJoin(shops, eq(shops.id, shopPayments.shopId))
    .orderBy(desc(shopPayments.paidAt))
    .limit(limit);
}

/**
 * Registration-fee report totals (§14).
 *
 * Expected/collected are computed from the shop snapshots rather than the fee
 * schedule, because the snapshot is what each shop actually owes.
 */
export async function getRegistrationFeeReport(): Promise<{
  totalShops: number;
  expectedPaise: number;
  collectedPaise: number;
  pendingPaise: number;
  refundedPaise: number;
  fullyPaid: number;
  partiallyPaid: number;
  unpaid: number;
}> {
  const [totals] = await db
    .select({
      totalShops: sql<number>`COUNT(*)::int`,
      expectedPaise: sql<number>`COALESCE(SUM(${shops.registrationFeePaise}), 0)::bigint`,
      collectedPaise: sql<number>`COALESCE(SUM(${shops.amountPaidPaise}), 0)::bigint`,
      fullyPaid: sql<number>`COUNT(*) FILTER (WHERE ${shops.feePaymentStatus} = 'PAID')::int`,
      partiallyPaid: sql<number>`COUNT(*) FILTER (WHERE ${shops.feePaymentStatus} = 'PARTIALLY_PAID')::int`,
      unpaid: sql<number>`COUNT(*) FILTER (WHERE ${shops.feePaymentStatus} = 'PENDING')::int`,
    })
    .from(shops)
    .where(isNull(shops.deletedAt));

  const [refunds] = await db
    .select({
      refundedPaise: sql<number>`COALESCE(SUM(ABS(${shopPayments.amountPaise})), 0)::bigint`,
    })
    .from(shopPayments)
    .where(eq(shopPayments.paymentType, "REFUND"));

  const expected = Number(totals.expectedPaise);
  const collected = Number(totals.collectedPaise);

  return {
    totalShops: totals.totalShops,
    expectedPaise: expected,
    collectedPaise: collected,
    // Never report negative outstanding: over-collection is not "negative debt".
    pendingPaise: Math.max(0, expected - collected),
    refundedPaise: Number(refunds.refundedPaise),
    fullyPaid: totals.fullyPaid,
    partiallyPaid: totals.partiallyPaid,
    unpaid: totals.unpaid,
  };
}

/**
 * Waives one pending shop's registration fee (admin only, with a reason): the
 * shop's fee snapshot becomes zero and its settlement is recomputed from the
 * ledger, so it reads PAID like a shop registered with a waived fee. Refused
 * once anything has been paid (record the rest, or refund first) and for a
 * shop already approved. The fee tariff for other shops is untouched.
 */
export async function waiveRegistrationFee(
  shopId: string,
  reason: string,
  actor: Actor,
): Promise<{ amountPaidPaise: number; feePaymentStatus: FeePaymentStatus }> {
  if (actor.role !== "ADMIN") throw forbidden("Only an admin can waive a registration fee.");
  const waived = await db.transaction(async (tx) => {
    const [shop] = await tx
      .select({
        id: shops.id,
        name: shops.name,
        status: shops.status,
        registrationFeePaise: shops.registrationFeePaise,
        amountPaidPaise: shops.amountPaidPaise,
        feePaymentStatus: shops.feePaymentStatus,
      })
      .from(shops)
      .where(and(eq(shops.id, shopId), isNull(shops.deletedAt)))
      .for("update")
      .limit(1);
    if (!shop) throw notFound("Shop");
    if (shop.status !== "PENDING_APPROVAL") throw conflict("Only a shop waiting for approval can have its fee waived.");
    if (shop.feePaymentStatus === "PAID") throw conflict(`${shop.name}'s registration fee is already settled.`);
    if (shop.amountPaidPaise !== 0) {
      throw conflict(
        `${shop.name} has already paid ${formatPaise(shop.amountPaidPaise)}. Record the rest of the fee, or refund it before waiving.`,
      );
    }
    await tx.update(shops).set({ registrationFeePaise: 0, updatedAt: new Date() }).where(eq(shops.id, shop.id));
    const settlement = await recomputeShopSettlement(tx, shop.id);
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SHOP_REGISTRATION_FEE_WAIVED,
        entityType: "shop",
        entityId: shop.id,
        previousValue: { registrationFeePaise: shop.registrationFeePaise, feePaymentStatus: shop.feePaymentStatus },
        newValue: { registrationFeePaise: 0, feePaymentStatus: settlement.feePaymentStatus, reason },
      },
      tx,
    );
    return settlement;
  });
  // A waived fee earns the dealer no commission: take back anything accrued before it.
  await reverseWaivedFeeCommissionSafely(shopId, actor);
  // Event layer: a settled fee may be the last thing a pending shop was waiting for.
  await autoApproveShopIfReady(shopId).catch((error) =>
    console.error("[shop-payments] auto-approval check failed", shopId, error),
  );
  return waived;
}
