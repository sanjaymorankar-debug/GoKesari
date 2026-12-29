/**
 * Marketplace finance (Vertical Slice 6 — GS-061/062/063/064/031, WF-010).
 *
 *   order paid (wallet ledger debit = the payment record)
 *   → DELIVERED → order_financials snapshot (GMV, discount, commission, shop payable)
 *   → rider earning (delivery_partner_earnings, existing)
 *   → refunds / adjustments (financial_adjustments)
 *   → weekly shop settlement & rider payout
 *        PENDING → ELIGIBLE → PROCESSING → PAID | FAILED → (retry) ; PAID → REVERSED
 *   → finance_ledger_entries journal for every step
 *   → reconciliation_records
 *
 * Decisions (D6, 2026-09-24): commission % by shop type with per-shop
 * override; delivery fee is platform revenue and rider earnings a platform
 * cost; weekly batches. Nothing here moves money: PROCESSING/PAID record
 * what an admin did at the bank.
 */
import { and, desc, eq, getTableName, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { addDays, assertIsoDate, isCalendarDate, isoWeekday, todayIn, type IsoDate } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { conflict, notFound, validationFailed } from "@/lib/errors";
import { formatPaise } from "@/lib/money";
import type { ShopTypeKey } from "@/lib/shop-types";
import { assertShopType } from "./shop-types";
import type { RuleValue } from "@/server/config/rules";
import { db, type DbClient } from "@/server/db";
import {
  commissionRates,
  deliveryOrders,
  deliveryPartnerEarnings,
  deliveryPartners,
  financeLedgerEntries,
  financialAdjustments,
  orderFinancials,
  orderRefunds,
  orders,
  paymentIntentEvents,
  paymentIntents,
  paymentRefunds,
  payments,
  reconciliationRecords,
  riderPayouts,
  shopSettlements,
  shopWalletTransactions,
  shops,
  walletTransactions,
  type AdjustmentType,
  type CommissionRate,
  type CommissionScope,
  type DeliveryPartnerEarning,
  type FinancialAdjustment,
  type FinancialParty,
  type LedgerEntryType,
  type PayoutStatus,
  type ReconciliationEntity,
  type ReconciliationStatus,
  type RiderPayout,
  type Shop,
  type ShopSettlement,
  type UserRole,
  orderDeliveryFees,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { applyWalletMutation } from "./wallet";
import { getRule } from "./settings";
import { holdUnlessApproved, payoutDeductionsOn } from "@/server/tax/payout-deductions";
import { TAX_RULE_FIELDS } from "@/server/tax-register/rules";
import { payoutHoldReason } from "./shop-onboarding";
import { onRefundRecorded } from "@/server/integrations/hooks";
import { recordOrderMoneyFlow } from "@/server/tax/money-flow";
import { queuePosting, riderPosting, shopSettlementPosting } from "@/server/rbac-accounting/auto-post";

interface Actor {
  id: string;
  role: UserRole;
}

/** Batch preparation and reconciliation can also run from cron (no user). */
interface SystemOrActor {
  id: string | null;
  role: UserRole | null;
}

/**
 * Days after delivery before an order can be settled — room for complaints
 * and refunds. Code default; the live value is rule `settlement.holdDays`.
 */
export const SETTLEMENT_HOLD_DAYS = 2;

/* ============================================================ ledger */

interface LedgerLine {
  orderId?: string | null;
  entityType: FinancialParty;
  entityId?: string | null;
  entryType: LedgerEntryType;
  direction: "CREDIT" | "DEBIT";
  amountPaise: number;
  sourceType: string;
  sourceId: string;
  reference?: string | null;
  /** Unique per line; re-posting the same event is a no-op. */
  key: string;
}

/** Append entries to the marketplace journal (Part I). Zero amounts are skipped. */
export async function postLedger(lines: LedgerLine[], createdBy: string | null, client: DbClient = db): Promise<void> {
  const rows = lines
    .filter((l) => l.amountPaise !== 0)
    .map((l) => ({
      orderId: l.orderId ?? null,
      entityType: l.entityType,
      entityId: l.entityId ?? null,
      entryType: l.entryType,
      // A negative amount flips the direction so stored amounts stay positive.
      direction: l.amountPaise > 0 ? l.direction : l.direction === "CREDIT" ? ("DEBIT" as const) : ("CREDIT" as const),
      amountPaise: Math.abs(l.amountPaise),
      sourceType: l.sourceType,
      sourceId: l.sourceId,
      reference: l.reference ?? null,
      idempotencyKey: l.key,
      createdBy,
    }));
  if (rows.length === 0) return;
  await client.insert(financeLedgerEntries).values(rows).onConflictDoNothing();
}

export async function listLedgerEntries(options: { orderId?: string; entityType?: FinancialParty; entityId?: string; limit?: number } = {}) {
  const conditions = [
    options.orderId ? eq(financeLedgerEntries.orderId, options.orderId) : undefined,
    options.entityType ? eq(financeLedgerEntries.entityType, options.entityType) : undefined,
    options.entityId ? eq(financeLedgerEntries.entityId, options.entityId) : undefined,
  ].filter(Boolean);
  return db
    .select()
    .from(financeLedgerEntries)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(financeLedgerEntries.createdAt))
    .limit(Math.min(options.limit ?? 200, 1000));
}

/* ======================================================== commission */

export interface ResolvedCommission {
  rateBp: number;
  rateId: string | null;
  scope: CommissionScope | "NONE";
}

/** Shop override → shop-type rate → platform default → 0% when nothing is configured. */
export async function resolveCommissionRate(
  shop: Pick<Shop, "id" | "shopType">,
  client: DbClient = db,
): Promise<ResolvedCommission> {
  const active = await client
    .select()
    .from(commissionRates)
    .where(eq(commissionRates.isActive, true))
    .orderBy(desc(commissionRates.createdAt));
  const pick =
    active.find((r) => r.scope === "SHOP" && r.shopId === shop.id) ??
    active.find((r) => r.scope === "SHOP_TYPE" && r.shopType === shop.shopType) ??
    active.find((r) => r.scope === "DEFAULT");
  if (pick) return { rateBp: pick.rateBp, rateId: pick.id, scope: pick.scope };
  // docs/flows-v3/wave2.md (flag flow_f3): no rate configured → the platform commission (rule orderFlowsV3, 2%).
  const { flowOn, flowsV3Rule } = await import("@/server/flows/wave2-rules");
  if (await flowOn("flow_f3")) return { rateBp: (await flowsV3Rule()).defaultCommissionBps, rateId: null, scope: "NONE" };
  return { rateBp: 0, rateId: null, scope: "NONE" };
}

export function commissionOn(goodsPaise: number, rateBp: number): number {
  return Math.round((goodsPaise * rateBp) / 10_000);
}

/**
 * Sets the rate for one target, deactivating the previous one (history is
 * kept). Delivered orders keep the rate snapshotted on their order_financials.
 */
export async function setCommissionRate(
  input: { scope: CommissionScope; shopType?: ShopTypeKey | null; shopId?: string | null; rateBp: number; note?: string | null },
  actor: Actor,
): Promise<CommissionRate> {
  if (!Number.isInteger(input.rateBp) || input.rateBp < 0 || input.rateBp > 5000) {
    throw validationFailed("Commission must be between 0% and 50% (0–5000 basis points).");
  }
  const shopType = input.scope === "SHOP_TYPE" ? input.shopType ?? null : null;
  const shopId = input.scope === "SHOP" ? input.shopId ?? null : null;
  if (input.scope === "SHOP_TYPE" && !shopType) throw validationFailed("Choose the shop type.");
  if (shopType) await assertShopType(shopType);
  if (input.scope === "SHOP" && !shopId) throw validationFailed("Choose the shop.");

  return db.transaction(async (tx) => {
    const target =
      input.scope === "DEFAULT"
        ? eq(commissionRates.scope, "DEFAULT")
        : input.scope === "SHOP_TYPE"
          ? and(eq(commissionRates.scope, "SHOP_TYPE"), eq(commissionRates.shopType, shopType!))
          : and(eq(commissionRates.scope, "SHOP"), eq(commissionRates.shopId, shopId!));
    const previous = await tx
      .update(commissionRates)
      .set({ isActive: false })
      .where(and(target, eq(commissionRates.isActive, true)))
      .returning();
    const [created] = await tx
      .insert(commissionRates)
      .values({ scope: input.scope, shopType, shopId, rateBp: input.rateBp, note: input.note ?? null, createdBy: actor.id })
      .returning();
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.COMMISSION_RATE_SET,
        entityType: "commission_rate",
        entityId: created.id,
        previousValue: previous.map((p) => ({ id: p.id, rateBp: p.rateBp })),
        newValue: { scope: input.scope, shopType, shopId, rateBp: input.rateBp },
      },
      tx,
    );
    return created;
  });
}

export async function listCommissionRates(): Promise<(CommissionRate & { shopName: string | null })[]> {
  const rows = await db
    .select({ rate: commissionRates, shopName: shops.name })
    .from(commissionRates)
    .leftJoin(shops, eq(commissionRates.shopId, shops.id))
    .where(eq(commissionRates.isActive, true))
    .orderBy(commissionRates.scope, commissionRates.shopType);
  return rows.map((r) => ({ ...r.rate, shopName: r.shopName }));
}

/* ================================================== order financials */

/**
 * Snapshot a DELIVERED order's economics and journal it. Called inside the
 * DELIVERED transition (orders.ts). Idempotent — a second DELIVERED (a
 * dispute resolved in the shop's favour) keeps the first snapshot.
 */
export async function recordOrderFinancials(orderId: string, client: DbClient = db): Promise<void> {
  const [order] = await client.select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.paidAt == null) return;
  const [shop] = await client.select().from(shops).where(eq(shops.id, order.shopId));
  if (!shop) return;

  // Part A: the wallet debit that paid for this order (checkout or subscription).
  const [debit] = await client
    .select()
    .from(walletTransactions)
    .where(and(eq(walletTransactions.orderId, orderId), sql`${walletTransactions.amountPaise} < 0`))
    .orderBy(walletTransactions.createdAt)
    .limit(1);

  const rate = await resolveCommissionRate(shop, client);
  const goodsPaise = order.subtotalPaise;
  const commissionPaise = commissionOn(goodsPaise, rate.rateBp);
  // Shop wallet (rule shopWallet): the commission is debited from the shop's
  // prepaid wallet in this same transaction (shop-wallet.ts), so settlement
  // pays the goods in full instead of withholding it.
  const collection = await walletCollectionFor(orderId, client);
  const viaWallet = collection.commissionCollection === "SHOP_WALLET";
  // Promotional wallet credit spent, plus any order-level coupon (F7) — both platform-funded.
  const discountPaise = Math.min(
    (debit ? -debit.promotionalAmountPaise : 0) + (order.discountPaise ?? 0),
    goodsPaise + order.deliveryFeePaise,
  );

  const [snapshot] = await client
    .insert(orderFinancials)
    .values({
      orderId,
      shopId: order.shopId,
      customerId: order.userId,
      paymentTransactionId: debit?.id ?? null,
      goodsPaise,
      discountPaise,
      deliveryFeePaise: order.deliveryFeePaise,
      gmvPaise: goodsPaise + order.deliveryFeePaise,
      commissionRateBp: rate.rateBp,
      commissionRateId: rate.rateId,
      commissionPaise,
      shopPayablePaise: viaWallet ? goodsPaise : goodsPaise - commissionPaise,
      commissionCollection: collection.commissionCollection,
      shopDeliveryChargePaise: collection.shopDeliveryChargePaise,
      shopDeliveryDistanceM: collection.shopDeliveryDistanceM,
      deliveredAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  if (!snapshot) return;
  // Billing v2 (docs/billing §5.1): who received the money; nothing while billing_v2 is off.
  await recordOrderMoneyFlow(orderId, client);
  // docs/delivery-groups-2026-12: delivery money for an order placed under the rule `deliveryFees` (no-op otherwise).
  await (await import("./delivery-fee-settlement")).settleDeliveryFees(orderId, client);

  const base = { orderId, sourceType: "order_financials", sourceId: orderId, reference: debit?.id ?? null };
  await postLedger(
    [
      { ...base, entityType: "SHOP", entityId: order.shopId, entryType: "GOODS_SALE", direction: "CREDIT", amountPaise: goodsPaise, key: `order:${orderId}:goods` },
      { ...base, entityType: "SHOP", entityId: order.shopId, entryType: "COMMISSION", direction: "DEBIT", amountPaise: commissionPaise, key: `order:${orderId}:commission:shop` },
      { ...base, entityType: "PLATFORM", entryType: "COMMISSION", direction: "CREDIT", amountPaise: commissionPaise, key: `order:${orderId}:commission:platform` },
      { ...base, entityType: "PLATFORM", entryType: "DELIVERY_FEE", direction: "CREDIT", amountPaise: order.deliveryFeePaise, key: `order:${orderId}:delivery-fee` },
      // Promotional wallet credit spent on the order is a platform-funded discount.
      { ...base, entityType: "PLATFORM", entryType: "PROMOTIONAL_DISCOUNT", direction: "DEBIT", amountPaise: discountPaise, key: `order:${orderId}:discount` },
    ],
    null,
    client,
  );
}

export interface WalletCollection {
  commissionCollection: "SETTLEMENT" | "SHOP_WALLET";
  shopDeliveryChargePaise: number;
  /** Distance the charge was priced on, metres (0.1 km steps); null when none or not known. */
  shopDeliveryDistanceM: number | null;
}

/**
 * The shop's delivery charge for one rider delivery: rule shopWallet's flat
 * part plus its rate per km × the shop-to-customer distance, to 0.1 km — the
 * distance stored when the rider was offered the drop, which the rider's own
 * per-km pay uses too. A distance without a route source is not shop-to-customer
 * (the customer had no map location and dispatch fell back to the rider's
 * distance to the shop), so it counts as unknown and the unknown-distance
 * charge applies.
 */
export function shopDeliveryChargeFor(
  leg: { distanceKm: string | null; routeSource: string | null },
  rules: Pick<RuleValue<"shopWallet">, "deliveryChargePaise" | "deliveryChargePerKmPaise" | "deliveryChargeUnknownDistancePaise">,
): { chargePaise: number; distanceM: number | null } {
  const km = leg.distanceKm != null && leg.routeSource != null ? Number(leg.distanceKm) : NaN;
  if (!Number.isFinite(km) || km < 0) return { chargePaise: rules.deliveryChargeUnknownDistancePaise, distanceM: null };
  const tenths = Math.round(km * 10);
  return {
    chargePaise: rules.deliveryChargePaise + Math.round((tenths * rules.deliveryChargePerKmPaise) / 10),
    distanceM: tenths * 100,
  };
}

/**
 * How a newly delivered order's commission is collected. With rule shopWallet
 * on, from the shop's prepaid wallet — plus the delivery charge when a
 * GoKesari rider delivered the order (the delivery row is already DELIVERED in
 * the rider's transaction). Otherwise withheld at settlement, as before.
 */
export async function walletCollectionFor(orderId: string, client: DbClient = db): Promise<WalletCollection> {
  const rules = await getRule("shopWallet");
  if (!rules.enabled) return { commissionCollection: "SETTLEMENT", shopDeliveryChargePaise: 0, shopDeliveryDistanceM: null };
  const [riderDelivered] = await client
    .select({ distanceKm: deliveryOrders.distanceKm, routeSource: deliveryOrders.routeSource })
    .from(deliveryOrders)
    .where(and(eq(deliveryOrders.orderId, orderId), eq(deliveryOrders.status, "DELIVERED")));
  if (!riderDelivered) {
    // docs/hdms-2026-11: a delivery partner delivered it — the shop pays its share under the pricing rule
    // (Shop pays / Shared), never more than the delivery cost. No partner booking: nothing, as before.
    const { partnerDeliveryShopCharge } = await import("@/server/delivery/charges");
    const partner = await partnerDeliveryShopCharge(orderId, client);
    return { commissionCollection: "SHOP_WALLET", shopDeliveryChargePaise: partner.chargePaise, shopDeliveryDistanceM: partner.distanceM };
  }
  const charge = shopDeliveryChargeFor(riderDelivered, rules);
  return { commissionCollection: "SHOP_WALLET", shopDeliveryChargePaise: charge.chargePaise, shopDeliveryDistanceM: charge.distanceM };
}

/**
 * D10: a customer who cancels a dispatched order is refunded the goods only —
 * the delivery fee stays with the platform (it funds the rider's still-paid
 * trip). That retained fee is platform revenue exactly like a delivered
 * order's, so it is journaled here; without it the ledger would show the
 * rider's earning as a platform cost with nothing against it. Idempotent.
 */
export async function postRetainedDeliveryFee(
  order: { id: string; deliveryFeePaise: number },
  client: DbClient = db,
): Promise<void> {
  await postLedger(
    [
      {
        orderId: order.id,
        entityType: "PLATFORM",
        entryType: "DELIVERY_FEE",
        direction: "CREDIT",
        amountPaise: order.deliveryFeePaise,
        sourceType: "orders",
        sourceId: order.id,
        key: `order:${order.id}:delivery-fee-retained`,
      },
    ],
    null,
    client,
  );
}

/** Journal a rider earning (called where the earning is created — delivery-earnings.ts). */
export async function postRiderEarning(earning: DeliveryPartnerEarning, orderId: string | null, client: DbClient = db): Promise<void> {
  const base = { orderId, sourceType: "delivery_partner_earnings", sourceId: earning.id, entryType: "RIDER_EARNING" as const };
  await postLedger(
    [
      { ...base, entityType: "RIDER", entityId: earning.deliveryPartnerId, direction: "CREDIT", amountPaise: earning.totalPaise, key: `earning:${earning.id}:rider` },
      { ...base, entityType: "PLATFORM", direction: "DEBIT", amountPaise: earning.totalPaise, key: `earning:${earning.id}:platform` },
    ],
    null,
    client,
  );
}

/* ================================================ refunds & adjustments */

export interface RefundDeliveredInput {
  orderNumber: string;
  amountPaise: number;
  reason: string;
  /** SHOP: the shop's share comes off its next settlement. PLATFORM: platform absorbs it. */
  chargeTo: "SHOP" | "PLATFORM";
  /** Client-generated id so a double submit cannot refund twice. */
  requestId: string;
  /** Module 2: what the shop's credit note says. Default: a refund, goods not returned. */
  creditNote?: { reason: "REFUND" | "RETURN"; restock: boolean; returnId?: string | null };
}

/**
 * Refund (full, partial or item-level amount) of a DELIVERED or DISPUTED
 * order, the way it was paid (N2): a wallet order reverses its wallet debit;
 * an order paid online goes back to the original payment method (or the
 * wallet, by rule refundChoice) through aftercare's order_refunds — sent to
 * the gateway after commit; a cash order is a wallet credit. Used by returns,
 * disputes and the admin refund. A full refund moves the order to REFUNDED
 * (REFUND_PENDING until the gateway confirms, for a refund to the payment).
 * The shop bears only its share (refunded goods − commission on them), never
 * the delivery fee. Orders delivered before the finance ledger have no
 * snapshot, so their refunds are platform-borne.
 */
export async function refundDeliveredOrder(input: RefundDeliveredInput, actor: Actor): Promise<FinancialAdjustment> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw validationFailed("Give a reason for the refund.");
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw validationFailed("Refund amount must be more than zero.");
  }

  const result = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, input.orderNumber.trim()))
      .for("update");
    if (!order) throw notFound("Order");

    const key = `refund:order:${order.id}:after-delivery:${input.requestId}`;
    const existing = await tx.query.financialAdjustments.findFirst({ where: eq(financialAdjustments.idempotencyKey, key) });
    // A replay re-sends a refund to the payment method that is still waiting (idempotent).
    if (existing) return { order, adjustment: existing, fullyRefunded: false, toPaymentMethod: order.paymentMethod === "ONLINE" };

    if (order.status !== "DELIVERED" && order.status !== "DISPUTED") {
      throw conflict("Only a delivered or disputed order can be refunded here — cancel it instead.");
    }
    if (input.amountPaise > order.totalPaise) {
      throw validationFailed(`At most ₹${(order.totalPaise / 100).toFixed(2)} can still be refunded on this order.`);
    }

    // A cash-on-delivery order has no wallet debit to reverse: its refund is
    // a customer-funded wallet credit (GS-030). Every other order is refunded
    // the way it was paid (N2 / TC-PAY-029): before, an online-paid order
    // answered 404 "Original wallet debit … not found" and the return stuck.
    let walletTransactionId: string | null;
    let refundReference: string;
    let toPaymentMethod = false;
    if (order.paymentMethod === "COD") {
      const credit = await applyWalletMutation(
        {
          userId: order.userId,
          amountPaise: input.amountPaise,
          type: "REFUND",
          idempotencyKey: key,
          description: `Refund for cash order ${order.orderNumber}: ${reason}`,
          orderId: order.id,
          createdBy: actor.id,
          promotionalAmountPaise: 0,
        },
        tx,
      );
      walletTransactionId = credit.transaction.id;
      refundReference = credit.transaction.id;
    } else {
      // Imported lazily: aftercare/refunds imports this module (postLedger).
      const { refundOrderPart } = await import("@/server/aftercare/refunds");
      // The part key makes the wallet key exactly `key` (refund:order:<id>:after-delivery:<requestId>).
      const part = await refundOrderPart(tx, order, {
        amountPaise: input.amountPaise,
        key: `after-delivery:${input.requestId}`,
        description: `Refund for order ${order.orderNumber}: ${reason}`,
        actor,
      });
      if (part.route === "NONE") throw conflict("This order has no payment on record to refund.");
      walletTransactionId = part.walletTransactionId;
      refundReference = part.refund?.id ?? part.walletTransactionId!;
      toPaymentMethod = part.route === "ORIGINAL";
    }

    const snapshot = await tx.query.orderFinancials.findFirst({ where: eq(orderFinancials.orderId, order.id) });
    const chargeShop = input.chargeTo === "SHOP" && snapshot != null;
    const refundedGoods = chargeShop ? Math.min(input.amountPaise, order.subtotalPaise) : 0;
    const commissionOnRefund = commissionOn(refundedGoods, snapshot?.commissionRateBp ?? 0);
    // The shop does not pay commission on goods it refunds. Withheld at
    // settlement (SETTLEMENT): the recovery is net of it. Paid from the shop
    // wallet (SHOP_WALLET): it goes back to the wallet, in proportion and
    // never more than was charged, and the settlement recovers the refunded
    // goods in full.
    const { creditShopWalletCommissionRefund, returnableShopWalletCommission } = await import("./shop-wallet");
    const viaWallet = chargeShop && snapshot.commissionCollection === "SHOP_WALLET";
    const walletCommissionBack = viaWallet ? await returnableShopWalletCommission(order.id, commissionOnRefund, tx) : 0;
    const shopShare = viaWallet ? refundedGoods : refundedGoods - commissionOnRefund;
    const type: AdjustmentType = chargeShop ? "REFUND_SHOP" : "REFUND_PLATFORM";

    const [adjustment] = await tx
      .insert(financialAdjustments)
      .values({
        type,
        party: chargeShop ? "SHOP" : "PLATFORM",
        status: chargeShop ? "PENDING" : "RECORDED",
        shopId: order.shopId,
        orderId: order.id,
        walletTransactionId,
        amountPaise: -shopShare,
        customerRefundPaise: input.amountPaise,
        reason,
        idempotencyKey: key,
        createdBy: actor.id,
      })
      .returning();

    const base = { orderId: order.id, sourceType: "financial_adjustments", sourceId: adjustment.id, reference: refundReference, entryType: "REFUND" as const };
    await postLedger(
      [
        // The platform holds customer money, so it pays the refund out...
        { ...base, entityType: "PLATFORM", direction: "DEBIT", amountPaise: input.amountPaise, key: `adj:${adjustment.id}:platform-refund` },
        // ...and recovers the shop's share from the shop.
        { ...base, entityType: "SHOP", entityId: order.shopId, direction: "DEBIT", amountPaise: shopShare, key: `adj:${adjustment.id}:shop` },
        { ...base, entityType: "PLATFORM", direction: "CREDIT", amountPaise: shopShare, key: `adj:${adjustment.id}:platform-recovery` },
      ],
      actor.id,
      tx,
    );

    if (walletCommissionBack > 0) {
      const back = await creditShopWalletCommissionRefund(
        {
          shopId: order.shopId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          adjustmentId: adjustment.id,
          amountPaise: walletCommissionBack,
          refundedGoodsPaise: refundedGoods,
        },
        actor,
        tx,
      );
      // The commission journaled at delivery, reversed for the refunded goods.
      const commissionBase = { ...base, entryType: "COMMISSION" as const, sourceType: "shop_wallet_transactions", sourceId: back?.transaction.id ?? adjustment.id };
      await postLedger(
        [
          { ...commissionBase, entityType: "SHOP", entityId: order.shopId, direction: "CREDIT", amountPaise: walletCommissionBack, key: `adj:${adjustment.id}:commission-back:shop` },
          { ...commissionBase, entityType: "PLATFORM", direction: "DEBIT", amountPaise: walletCommissionBack, key: `adj:${adjustment.id}:commission-back:platform` },
        ],
        actor.id,
        tx,
      );
    }

    // Module 2: the shop's GST credit note against its invoice (if it issued
    // one), sent to its accounting software. Never blocks the refund.
    await onRefundRecorded(
      {
        orderId: order.id,
        adjustmentId: adjustment.id,
        amountPaise: input.amountPaise,
        reason: input.creditNote?.reason ?? "REFUND",
        restock: input.creditNote?.restock ?? false,
        returnId: input.creditNote?.returnId ?? null,
        actorId: actor.id,
      },
      tx,
    ).catch((error) => console.error("[credit-notes] issue failed for order", order.id, error));

    const remaining = order.totalPaise - input.amountPaise;
    await tx
      .update(orders)
      .set({
        totalPaise: remaining,
        subtotalPaise: Math.max(0, order.subtotalPaise - Math.min(input.amountPaise, order.subtotalPaise)),
        refundedPaise: order.refundedPaise + input.amountPaise,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.ORDER_REFUNDED_AFTER_DELIVERY,
        entityType: "order",
        entityId: order.id,
        previousValue: { totalPaise: order.totalPaise, refundedPaise: order.refundedPaise },
        newValue: { amountPaise: input.amountPaise, chargeTo: type, shopShare, walletCommissionBack, reason, adjustmentId: adjustment.id },
      },
      tx,
    );
    return { order, adjustment, fullyRefunded: remaining === 0, toPaymentMethod };
  });

  if (result.fullyRefunded) {
    // Imported lazily: orders.ts imports this module for the DELIVERED hook.
    const { updateOrderStatus } = await import("./orders");
    await updateOrderStatus(result.order.id, "REFUND_PENDING", actor, "Full refund after delivery");
    // A refund to the payment method: REFUNDED once the gateway confirms it.
    if (!result.toPaymentMethod) await updateOrderStatus(result.order.id, "REFUNDED", actor, "Wallet refunded");
  }
  if (result.toPaymentMethod) {
    // After commit — never for a change that could still roll back. Idempotent;
    // the aftercare and payments jobs retry it.
    const { sendRequestedOriginalRefunds } = await import("@/server/aftercare/refunds");
    await sendRequestedOriginalRefunds(result.order.id).catch((error) =>
      console.error("[finance] refund send failed for order", result.order.id, error),
    );
  }
  return result.adjustment;
}

// COD cash adjustments are system-recorded only (cod.ts), never entered by hand.
const ADJUSTMENT_PARTY: Record<
  Exclude<AdjustmentType, "REFUND_SHOP" | "REFUND_PLATFORM" | "COD_CASH_COLLECTED" | "COD_CASH_DEPOSITED">,
  FinancialParty
> = {
  SHOP_ADJUSTMENT: "SHOP",
  RIDER_ADJUSTMENT: "RIDER",
  DELIVERY_ADJUSTMENT: "RIDER",
  MARKETPLACE_ADJUSTMENT: "PLATFORM",
};

export interface AdjustmentInput {
  type: keyof typeof ADJUSTMENT_PARTY;
  shopId?: string | null;
  deliveryPartnerId?: string | null;
  orderNumber?: string | null;
  /** + owed to the shop/rider (or platform gain), − recovered (or platform cost). */
  amountPaise: number;
  reason: string;
  requestId: string;
}

/** Shop, rider (incl. delivery-related) or marketplace correction; flows into the next batch. */
export async function recordAdjustment(input: AdjustmentInput, actor: Actor): Promise<FinancialAdjustment> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw validationFailed("Give a reason for the adjustment.");
  if (!Number.isInteger(input.amountPaise) || input.amountPaise === 0) {
    throw validationFailed("Adjustment amount must be a non-zero number of paise.");
  }
  const party = ADJUSTMENT_PARTY[input.type];
  if (!party) throw validationFailed("Unknown adjustment type.");
  if (party === "SHOP" && !input.shopId) throw validationFailed("Choose the shop.");
  if (party === "RIDER" && !input.deliveryPartnerId) throw validationFailed("Choose the delivery partner.");

  const order = input.orderNumber
    ? await db.query.orders.findFirst({ where: eq(orders.orderNumber, input.orderNumber.trim()) })
    : null;
  if (input.orderNumber && !order) throw notFound("Order");

  const key = `adjustment:${input.type}:${input.requestId}`;
  return db.transaction(async (tx) => {
    const existing = await tx.query.financialAdjustments.findFirst({ where: eq(financialAdjustments.idempotencyKey, key) });
    if (existing) return existing;

    const [row] = await tx
      .insert(financialAdjustments)
      .values({
        type: input.type,
        party,
        status: party === "PLATFORM" ? "RECORDED" : "PENDING",
        shopId: party === "SHOP" ? input.shopId! : order?.shopId ?? null,
        deliveryPartnerId: party === "RIDER" ? input.deliveryPartnerId! : null,
        orderId: order?.id ?? null,
        amountPaise: input.amountPaise,
        reason,
        idempotencyKey: key,
        createdBy: actor.id,
      })
      .returning();

    const entityId = party === "SHOP" ? row.shopId : party === "RIDER" ? row.deliveryPartnerId : null;
    const base = { orderId: row.orderId, sourceType: "financial_adjustments", sourceId: row.id, entryType: "ADJUSTMENT" as const };
    await postLedger(
      party === "PLATFORM"
        ? [{ ...base, entityType: "PLATFORM", direction: "CREDIT", amountPaise: input.amountPaise, key: `adj:${row.id}:platform` }]
        : [
            { ...base, entityType: party, entityId, direction: "CREDIT", amountPaise: input.amountPaise, key: `adj:${row.id}:party` },
            { ...base, entityType: "PLATFORM", direction: "DEBIT", amountPaise: input.amountPaise, key: `adj:${row.id}:platform` },
          ],
      actor.id,
      tx,
    );

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_RECORDED,
        entityType: "financial_adjustment",
        entityId: row.id,
        newValue: { type: input.type, party, shopId: row.shopId, deliveryPartnerId: row.deliveryPartnerId, orderId: row.orderId, amountPaise: input.amountPaise, reason },
      },
      tx,
    );
    return row;
  });
}

/* ==================================================== weekly batches */

/** Monday of the week before the current one (the default week to settle). */
export function previousWeekStart(now: Date = new Date()): IsoDate {
  const today = todayIn(getEnv().APP_TIMEZONE, now);
  const thisMonday = addDays(today, -(isoWeekday(today) - 1));
  return addDays(thisMonday, -7);
}

/** Instant at which `date` begins in the app time zone. */
function startOf(date: IsoDate) {
  return sql`((${date})::date::timestamp AT TIME ZONE ${getEnv().APP_TIMEZONE})`;
}

function assertMonday(weekStart: string, when: "ENDED" | "STARTED"): { start: IsoDate; end: IsoDate } {
  if (!isCalendarDate(weekStart)) throw validationFailed("Enter the week's Monday as YYYY-MM-DD.", { fields: { weekStart: "Enter a real date." } });
  const start = weekStart;
  if (isoWeekday(start) !== 1) throw validationFailed("A settlement week starts on a Monday.");
  const end = addDays(start, 7);
  const today = todayIn(getEnv().APP_TIMEZONE);
  // TC-FLD-118: a shop is settled only for a finished week — this week's (or a
  // future) Monday would settle part of a week. A rider payout may cover the
  // week so far (COD cash is netted as it is collected), never a week that has
  // not begun.
  if (when === "ENDED" && end > today) {
    throw validationFailed("Only a finished week can be settled — choose the Monday of a week that has ended.", {
      fields: { weekStart: "This week has not ended yet." },
    });
  }
  if (when === "STARTED" && start > today) {
    throw validationFailed("This week has not started yet — choose this week's Monday or an earlier one.", {
      fields: { weekStart: "This week has not started yet." },
    });
  }
  return { start, end };
}

/**
 * PENDING shop settlements for the week starting `weekStart` (Monday): every
 * unsettled delivered order up to the week's end that has cleared the hold
 * and is not disputed / refund-pending, plus every pending shop adjustment.
 * Older unsettled items roll in. Safe to re-run.
 */
export async function prepareShopSettlements(weekStart: string, actor: SystemOrActor): Promise<ShopSettlement[]> {
  const { start, end } = assertMonday(weekStart, "ENDED");
  // batch-2026-10 WS-E: with automated payouts on (rule payouts), shops are paid
  // through payout cycles instead — a weekly batch too would pay twice.
  if ((await getRule("payouts")).enabled) {
    throw conflict("Automated payouts are on (rule payouts): shop settlements are prepared by the payout cycle, under Admin → Payouts.");
  }
  // docs/tax-register (0188): with payout deductions on, shops are paid only through the payout
  // cycle, which withholds TCS and TDS; the weekly settlement would pay them without.
  if (await payoutDeductionsOn()) {
    throw conflict("Payout deductions are on: shops are paid through the payout cycle (Admin → Payouts), which withholds TCS and TDS.");
  }
  const settlementRule = await getRule("settlement");
  // 0229 (docs/fee-pay-later-2026-11): the fee deductions of this run, told to their owners once it commits.
  let feeNotices: { shopId: string; amountPaise: number; payoutBeforePaise: number; label: string }[] = [];

  const created = await db.transaction(async (tx) => {
    const eligibleOrders = await tx
      .select({ financial: orderFinancials })
      .from(orderFinancials)
      .innerJoin(orders, eq(orderFinancials.orderId, orders.id))
      .where(
        and(
          isNull(orderFinancials.settlementId),
          lt(orderFinancials.deliveredAt, startOf(end)),
          lt(orderFinancials.deliveredAt, sql`now() - make_interval(days => ${settlementRule.holdDays})`),
          inArray(orders.status, ["DELIVERED", "REFUNDED"]),
        ),
      )
      .for("update", { of: orderFinancials });
    const eligibleAdjustments = await tx
      .select()
      .from(financialAdjustments)
      .where(
        and(
          eq(financialAdjustments.party, "SHOP"),
          eq(financialAdjustments.status, "PENDING"),
          isNull(financialAdjustments.settlementId),
          lt(financialAdjustments.createdAt, startOf(end)),
        ),
      )
      .for("update");

    const shopIds = new Set([
      ...eligibleOrders.map((r) => r.financial.shopId),
      ...eligibleAdjustments.map((a) => a.shopId!),
    ]);
    const created: ShopSettlement[] = [];
    // 0229: shops whose registration fee an administrator let them pay later — the settlement pays it first.
    const { feeRecoveriesDue, recordFeeRecovery, recoveryFrom } = await import("./fee-pay-later");
    const feesDue = await feeRecoveriesDue([...shopIds], tx);
    const notices: typeof feeNotices = [];
    for (const shopId of shopIds) {
      const lines = eligibleOrders.filter((r) => r.financial.shopId === shopId).map((r) => r.financial);
      const adjustments = eligibleAdjustments.filter((a) => a.shopId === shopId);
      const goodsPaise = lines.reduce((sum, l) => sum + l.goodsPaise, 0);
      // Commission still to withhold: none for orders that paid it from the shop wallet.
      const commissionPaise = lines.reduce((sum, l) => sum + (l.goodsPaise - l.shopPayablePaise), 0);
      const refundsPaise = adjustments.filter((a) => a.type === "REFUND_SHOP").reduce((sum, a) => sum + a.amountPaise, 0);
      const adjustmentsPaise = adjustments.filter((a) => a.type !== "REFUND_SHOP").reduce((sum, a) => sum + a.amountPaise, 0);
      if (lines.length === 0 && adjustments.length === 0) continue;
      const netBefore = goodsPaise - commissionPaise + refundsPaise + adjustmentsPaise;
      const feeDue = feesDue.get(shopId);
      // The fee is shown in the settlement's adjustments (−) and taken off its net payable.
      const feeRecovered = feeDue ? recoveryFrom(netBefore, feeDue.duePaise) : 0;

      const [settlement] = await tx
        .insert(shopSettlements)
        .values({
          shopId,
          periodStart: start,
          periodEnd: end,
          orderCount: lines.length,
          goodsPaise,
          commissionPaise,
          refundsPaise,
          adjustmentsPaise: adjustmentsPaise - feeRecovered,
          netPayablePaise: netBefore - feeRecovered,
          createdBy: actor.id,
        })
        .returning();
      if (feeDue && feeRecovered > 0) {
        const label = `the settlement for the week of ${start}`;
        await recordFeeRecovery(tx, { shopId, due: feeDue, amountPaise: feeRecovered, payoutBeforePaise: netBefore, sourceType: "SHOP_SETTLEMENT", sourceId: settlement.id, label });
        notices.push({ shopId, amountPaise: feeRecovered, payoutBeforePaise: netBefore, label });
      }
      if (lines.length > 0) {
        await tx
          .update(orderFinancials)
          .set({ settlementId: settlement.id })
          .where(inArray(orderFinancials.orderId, lines.map((l) => l.orderId)));
      }
      if (adjustments.length > 0) {
        await tx
          .update(financialAdjustments)
          .set({ settlementId: settlement.id, status: "SETTLED" })
          .where(inArray(financialAdjustments.id, adjustments.map((a) => a.id)));
      }
      await recordAudit(
        {
          actorId: actor.id,
          actorRole: actor.role,
          action: AUDIT_ACTIONS.SETTLEMENT_PREPARED,
          entityType: "shop_settlement",
          entityId: settlement.id,
          newValue: { shopId, periodStart: start, netPayablePaise: settlement.netPayablePaise, orders: lines.length },
        },
        tx,
      );
      created.push(settlement);
    }
    feeNotices = notices;
    return created;
  });
  if (feeNotices.length) await (await import("./fee-pay-later")).tellOwnersOfRecoveries(feeNotices);
  return created;
}

/**
 * PENDING rider payouts: unpaid earnings and pending rider/delivery adjustments before the week's end.
 * TC-COD-010: when the COD cash a rider still holds is more than they earned,
 * the net is negative — the payout is still prepared (so the netting is on
 * record) but held: it cannot be approved, processed or paid
 * (assertPayableNet), and it is listed in the financial exceptions for the
 * cash to be collected from the rider.
 */
export async function prepareRiderPayouts(weekStart: string, actor: SystemOrActor): Promise<RiderPayout[]> {
  const { start, end } = assertMonday(weekStart, "STARTED");
  // docs/tax-register (0188): TDS s.194C on weekly rider payouts (rule riderPayouts).
  const deduct = await payoutDeductionsOn();
  const riderRule = deduct ? await getRule("riderPayouts") : null;
  if (riderRule?.tdsEnabled) {
    const { ruleFieldsApproved } = await import("@/server/tax-register/changes");
    holdUnlessApproved(await ruleFieldsApproved("riderPayouts", TAX_RULE_FIELDS.riderPayouts), "Rider TDS s.194C");
  }
  const { riderTdsFor } = await import("@/server/rider-wallet/transfers");

  return db.transaction(async (tx) => {
    const earnings = await tx
      .select()
      .from(deliveryPartnerEarnings)
      .where(and(isNull(deliveryPartnerEarnings.payoutId), lt(deliveryPartnerEarnings.createdAt, startOf(end))))
      .for("update");
    const adjustments = await tx
      .select()
      .from(financialAdjustments)
      .where(
        and(
          eq(financialAdjustments.party, "RIDER"),
          eq(financialAdjustments.status, "PENDING"),
          isNull(financialAdjustments.payoutId),
          lt(financialAdjustments.createdAt, startOf(end)),
        ),
      )
      .for("update");

    const partnerIds = new Set([...earnings.map((e) => e.deliveryPartnerId), ...adjustments.map((a) => a.deliveryPartnerId!)]);
    const created: RiderPayout[] = [];
    for (const partnerId of partnerIds) {
      const mine = earnings.filter((e) => e.deliveryPartnerId === partnerId);
      const myAdjustments = adjustments.filter((a) => a.deliveryPartnerId === partnerId);
      const grossPaise = mine.reduce((sum, e) => sum + e.totalPaise, 0);
      const adjustmentsPaise = myAdjustments.reduce((sum, a) => sum + a.amountPaise, 0);
      const before = grossPaise + adjustmentsPaise;
      const tds = riderRule?.tdsEnabled && before > 0 ? await riderTdsFor(tx, partnerId, before, 0, riderRule) : null;
      const tdsPaise = tds?.tdsPaise ?? 0;
      const [payout] = await tx
        .insert(riderPayouts)
        .values({
          deliveryPartnerId: partnerId,
          periodStart: start,
          periodEnd: end,
          earningsCount: mine.length,
          grossPaise,
          adjustmentsPaise,
          tdsPaise,
          tdsRateBp: tdsPaise > 0 ? tds!.rateBp : null,
          amountPaise: before - tdsPaise,
          createdBy: actor.id,
        })
        .returning();
      if (mine.length > 0) {
        await tx
          .update(deliveryPartnerEarnings)
          .set({ payoutId: payout.id })
          .where(inArray(deliveryPartnerEarnings.id, mine.map((e) => e.id)));
      }
      if (myAdjustments.length > 0) {
        await tx
          .update(financialAdjustments)
          .set({ payoutId: payout.id, status: "SETTLED" })
          .where(inArray(financialAdjustments.id, myAdjustments.map((a) => a.id)));
      }
      await recordAudit(
        {
          actorId: actor.id,
          actorRole: actor.role,
          action: AUDIT_ACTIONS.RIDER_PAYOUT_PREPARED,
          entityType: "rider_payout",
          entityId: payout.id,
          newValue: {
            deliveryPartnerId: partnerId,
            amountPaise: payout.amountPaise,
            ...(tdsPaise > 0 ? { tdsPaise, tdsRateBp: tds!.rateBp, tdsBasis: tds!.basis } : {}),
            earnings: mine.length,
            ...(payout.amountPaise < 0 ? { held: "negative net: the rider owes the platform" } : {}),
          },
        },
        tx,
      );
      created.push(payout);
    }
    return created;
  });
}

export type BatchAction = "approve" | "process" | "pay" | "fail" | "reverse" | "cancel";

const BATCH_STEPS: Record<BatchAction, { from: PayoutStatus[]; to: PayoutStatus }> = {
  approve: { from: ["PENDING"], to: "ELIGIBLE" },
  process: { from: ["ELIGIBLE", "FAILED"], to: "PROCESSING" },
  pay: { from: ["PROCESSING"], to: "PAID" },
  fail: { from: ["PROCESSING"], to: "FAILED" },
  reverse: { from: ["PAID"], to: "REVERSED" },
  cancel: { from: ["PENDING", "ELIGIBLE"], to: "CANCELLED" },
};

function stepFields(action: BatchAction, actor: Actor, note: string | undefined) {
  const now = new Date();
  switch (action) {
    case "approve":
      return { approvedBy: actor.id, approvedAt: now };
    case "process":
      return { processingAt: now, failureReason: null };
    case "pay":
      return { paidBy: actor.id, paidAt: now, paymentReference: note };
    case "fail":
      return { failedAt: now, failureReason: note };
    case "reverse":
      return { reversedAt: now, failureReason: note };
    default:
      return {};
  }
}

/**
 * TC-COD-010: a settlement or payout whose net is negative (the shop / rider
 * owes the platform — e.g. COD cash held is more than the week's earnings) is
 * held. Nothing negative may be approved, sent to the bank or marked paid;
 * collect the amount, or cancel the batch to carry it into the next one.
 */
function assertPayableNet(action: BatchAction, netPaise: number, what: "settlement" | "payout") {
  if (netPaise >= 0 || (action !== "approve" && action !== "process" && action !== "pay")) return;
  throw conflict(
    `This ${what} is negative (${formatPaise(netPaise)}): the ${what === "payout" ? "rider" : "shop"} owes the platform, so nothing can be paid. ` +
      `Collect the amount, or cancel the ${what} to carry it into the next week.`,
  );
}

function assertNote(action: BatchAction, note: string | undefined) {
  if (action === "pay" && !note) throw validationFailed("Enter the bank / UTR reference of the payment.");
  if ((action === "fail" || action === "reverse") && !note) throw validationFailed("Say why the bank rejected or reversed it.");
}

/**
 * Settlement lifecycle (Part D/F). PAID posts the payout to the journal;
 * CANCELLED/REVERSED release the orders and adjustments so the next batch
 * picks them up (a reversal also posts a REVERSAL entry).
 */
export async function decideShopSettlement(
  settlementId: string,
  action: BatchAction,
  actor: Actor,
  noteOrReference?: string,
): Promise<ShopSettlement> {
  const note = noteOrReference?.trim() || undefined;
  assertNote(action, note);
  const step = BATCH_STEPS[action];

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(shopSettlements).where(eq(shopSettlements.id, settlementId)).for("update");
    if (!current) throw notFound("Settlement");
    // 0120: a shop registered with "upload documents later" is not paid out before its GSTIN / PAN is verified.
    if (action === "approve" || action === "process" || action === "pay") {
      const held = await payoutHoldReason(current.shopId, tx);
      if (held) throw conflict(held, { reason: "PAYOUT_HELD" });
    }
    if (!step.from.includes(current.status)) {
      throw conflict(`A ${current.status.toLowerCase()} settlement cannot move to ${step.to.toLowerCase()}.`);
    }
    assertPayableNet(action, current.netPayablePaise, "settlement");
    const [updated] = await tx
      .update(shopSettlements)
      .set({ status: step.to, ...stepFields(action, actor, note), updatedAt: new Date() })
      .where(eq(shopSettlements.id, settlementId))
      .returning();

    if (action === "cancel" || action === "reverse") {
      await tx.update(orderFinancials).set({ settlementId: null }).where(eq(orderFinancials.settlementId, settlementId));
      await tx
        .update(financialAdjustments)
        .set({ settlementId: null, status: "PENDING" })
        .where(eq(financialAdjustments.settlementId, settlementId));
    }
    const base = { sourceType: "shop_settlements", sourceId: settlementId, entityType: "SHOP" as const, entityId: current.shopId };
    if (action === "pay") {
      await postLedger(
        [{ ...base, entryType: "SHOP_SETTLEMENT", direction: "DEBIT", amountPaise: current.netPayablePaise, reference: note, key: `settlement:${settlementId}:paid` }],
        actor.id,
        tx,
      );
      const [shopRow] = await tx.select({ name: shops.name }).from(shops).where(eq(shops.id, current.shopId));
      await queuePosting(shopSettlementPosting({ id: settlementId, shopName: shopRow?.name ?? "shop", netPayablePaise: current.netPayablePaise, commissionPaise: current.commissionPaise, paidAt: new Date(), reference: note ?? null }), tx);
    }
    if (action === "reverse") {
      await postLedger(
        [{ ...base, entryType: "REVERSAL", direction: "CREDIT", amountPaise: current.netPayablePaise, reference: current.paymentReference, key: `settlement:${settlementId}:reversed` }],
        actor.id,
        tx,
      );
    }
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SETTLEMENT_STATUS_CHANGED,
        entityType: "shop_settlement",
        entityId: settlementId,
        previousValue: { status: current.status },
        newValue: { status: step.to, note: note ?? null },
      },
      tx,
    );
    return updated;
  });
}

export async function decideRiderPayout(
  payoutId: string,
  action: BatchAction,
  actor: Actor,
  noteOrReference?: string,
): Promise<RiderPayout> {
  const note = noteOrReference?.trim() || undefined;
  assertNote(action, note);
  const step = BATCH_STEPS[action];

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(riderPayouts).where(eq(riderPayouts.id, payoutId)).for("update");
    if (!current) throw notFound("Payout");
    if (!step.from.includes(current.status)) {
      throw conflict(`A ${current.status.toLowerCase()} payout cannot move to ${step.to.toLowerCase()}.`);
    }
    assertPayableNet(action, current.amountPaise, "payout");
    const [updated] = await tx
      .update(riderPayouts)
      .set({ status: step.to, ...stepFields(action, actor, note), updatedAt: new Date() })
      .where(eq(riderPayouts.id, payoutId))
      .returning();

    if (action === "cancel" || action === "reverse") {
      await tx.update(deliveryPartnerEarnings).set({ payoutId: null }).where(eq(deliveryPartnerEarnings.payoutId, payoutId));
      await tx
        .update(financialAdjustments)
        .set({ payoutId: null, status: "PENDING" })
        .where(eq(financialAdjustments.payoutId, payoutId));
    }
    const base = { sourceType: "rider_payouts", sourceId: payoutId, entityType: "RIDER" as const, entityId: current.deliveryPartnerId };
    if (action === "pay") {
      await postLedger(
        [{ ...base, entryType: "RIDER_PAYOUT", direction: "DEBIT", amountPaise: current.amountPaise, reference: note, key: `payout:${payoutId}:paid` }],
        actor.id,
        tx,
      );
      const [partnerRow] = await tx.select({ name: deliveryPartners.fullName }).from(deliveryPartners).where(eq(deliveryPartners.id, current.deliveryPartnerId));
      await queuePosting(riderPosting({ sourceType: "rider_payouts", id: payoutId, riderName: partnerRow?.name ?? "rider", grossPaise: current.amountPaise + current.tdsPaise, tdsPaise: current.tdsPaise, feePaise: 0, netPaise: current.amountPaise, paidAt: new Date(), reference: note ?? null }), tx);
    }
    if (action === "reverse") {
      await postLedger(
        [{ ...base, entryType: "REVERSAL", direction: "CREDIT", amountPaise: current.amountPaise, reference: current.paymentReference, key: `payout:${payoutId}:reversed` }],
        actor.id,
        tx,
      );
    }
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.RIDER_PAYOUT_STATUS_CHANGED,
        entityType: "rider_payout",
        entityId: payoutId,
        previousValue: { status: current.status },
        newValue: { status: step.to, note: note ?? null },
      },
      tx,
    );
    return updated;
  });
}

/* ========================================================= reporting */

export async function listShopSettlements(options: { shopId?: string; limit?: number } = {}) {
  return db
    .select({ settlement: shopSettlements, shopName: shops.name })
    .from(shopSettlements)
    .innerJoin(shops, eq(shopSettlements.shopId, shops.id))
    .where(options.shopId ? eq(shopSettlements.shopId, options.shopId) : undefined)
    .orderBy(desc(shopSettlements.createdAt))
    .limit(Math.min(options.limit ?? 100, 500));
}

export async function listRiderPayouts(options: { deliveryPartnerId?: string; limit?: number } = {}) {
  return db
    .select({ payout: riderPayouts, partnerName: deliveryPartners.fullName })
    .from(riderPayouts)
    .innerJoin(deliveryPartners, eq(riderPayouts.deliveryPartnerId, deliveryPartners.id))
    .where(options.deliveryPartnerId ? eq(riderPayouts.deliveryPartnerId, options.deliveryPartnerId) : undefined)
    .orderBy(desc(riderPayouts.createdAt))
    .limit(Math.min(options.limit ?? 100, 500));
}

/** A shop's delivered orders not yet in a settlement, and its pending adjustments. */
export async function getShopPendingPayable(shopId: string) {
  const [orderTotals] = await db
    .select({
      orders: sql<number>`count(*)::int`,
      goods: sql<number>`coalesce(sum(${orderFinancials.goodsPaise}), 0)::bigint`,
      // Withheld at settlement only — commission paid from the shop wallet is not.
      commission: sql<number>`coalesce(sum(${orderFinancials.goodsPaise} - ${orderFinancials.shopPayablePaise}), 0)::bigint`,
    })
    .from(orderFinancials)
    .where(and(eq(orderFinancials.shopId, shopId), isNull(orderFinancials.settlementId)));
  const [adjustmentTotals] = await db
    .select({
      refunds: sql<number>`coalesce(sum(${financialAdjustments.amountPaise}) filter (where ${financialAdjustments.type} = 'REFUND_SHOP'), 0)::bigint`,
      other: sql<number>`coalesce(sum(${financialAdjustments.amountPaise}) filter (where ${financialAdjustments.type} <> 'REFUND_SHOP'), 0)::bigint`,
    })
    .from(financialAdjustments)
    .where(
      and(
        eq(financialAdjustments.party, "SHOP"),
        eq(financialAdjustments.shopId, shopId),
        eq(financialAdjustments.status, "PENDING"),
      ),
    );
  const goods = Number(orderTotals.goods);
  const commission = Number(orderTotals.commission);
  const refunds = Number(adjustmentTotals.refunds);
  const adjustments = Number(adjustmentTotals.other);
  return {
    orders: orderTotals.orders,
    goodsPaise: goods,
    commissionPaise: commission,
    refundsPaise: refunds,
    adjustmentsPaise: adjustments,
    netPaise: goods - commission + refunds + adjustments,
  };
}

export async function listOrderFinancialsForShop(shopId: string, limit = 50) {
  return db
    .select({ financial: orderFinancials, orderNumber: orders.orderNumber, paymentMethod: orders.paymentMethod, settlementStatus: shopSettlements.status, delivery: orderDeliveryFees })
    .from(orderFinancials)
    .innerJoin(orders, eq(orderFinancials.orderId, orders.id))
    // docs/delivery-groups-2026-12: null for an order placed before the rule deliveryFees.
    .leftJoin(orderDeliveryFees, eq(orderDeliveryFees.orderId, orderFinancials.orderId))
    .leftJoin(shopSettlements, eq(orderFinancials.settlementId, shopSettlements.id))
    .where(eq(orderFinancials.shopId, shopId))
    .orderBy(desc(orderFinancials.deliveredAt))
    .limit(limit);
}

export async function listAdjustments(options: { shopId?: string; deliveryPartnerId?: string; limit?: number } = {}) {
  const conditions = [
    options.shopId ? and(eq(financialAdjustments.party, "SHOP"), eq(financialAdjustments.shopId, options.shopId)) : undefined,
    options.deliveryPartnerId ? eq(financialAdjustments.deliveryPartnerId, options.deliveryPartnerId) : undefined,
  ].filter(Boolean);
  return db
    .select({ adjustment: financialAdjustments, orderNumber: orders.orderNumber })
    .from(financialAdjustments)
    .leftJoin(orders, eq(financialAdjustments.orderId, orders.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(financialAdjustments.createdAt))
    .limit(Math.min(options.limit ?? 50, 500));
}

/** Rider view (Part E): each earning with its order, delivery and payout status; pending payable. */
export async function getRiderEarningsView(deliveryPartnerId: string, limit = 50) {
  const earnings = await db
    .select({
      earning: deliveryPartnerEarnings,
      orderNumber: orders.orderNumber,
      deliveryStatus: deliveryOrders.status,
      payoutStatus: riderPayouts.status,
    })
    .from(deliveryPartnerEarnings)
    // Left joins: a return-pickup earning has no delivery order of its own.
    .leftJoin(deliveryOrders, eq(deliveryPartnerEarnings.deliveryOrderId, deliveryOrders.id))
    .leftJoin(orders, eq(deliveryOrders.orderId, orders.id))
    .leftJoin(riderPayouts, eq(deliveryPartnerEarnings.payoutId, riderPayouts.id))
    .where(eq(deliveryPartnerEarnings.deliveryPartnerId, deliveryPartnerId))
    .orderBy(desc(deliveryPartnerEarnings.createdAt))
    .limit(limit);
  const [pendingEarnings] = await db
    .select({ total: sql<number>`coalesce(sum(${deliveryPartnerEarnings.totalPaise}), 0)::bigint` })
    .from(deliveryPartnerEarnings)
    .where(and(eq(deliveryPartnerEarnings.deliveryPartnerId, deliveryPartnerId), isNull(deliveryPartnerEarnings.payoutId)));
  const [pendingAdjustments] = await db
    .select({ total: sql<number>`coalesce(sum(${financialAdjustments.amountPaise}), 0)::bigint` })
    .from(financialAdjustments)
    .where(and(eq(financialAdjustments.deliveryPartnerId, deliveryPartnerId), eq(financialAdjustments.status, "PENDING")));
  return {
    earnings: earnings.map((e) => ({
      ...e.earning,
      orderNumber: e.orderNumber ?? "Return pickup",
      deliveryStatus: e.deliveryStatus ?? "RETURN_PICKUP",
      status: e.payoutStatus ?? "UNPAID",
    })),
    pendingEarningsPaise: Number(pendingEarnings.total),
    pendingAdjustmentsPaise: Number(pendingAdjustments.total),
  };
}

/** Admin: what each shop and each rider is currently owed (not yet batched). */
export async function getPayablesOverview() {
  const shopRows = await db
    .select({
      shopId: orderFinancials.shopId,
      shopName: shops.name,
      orders: sql<number>`count(*)::int`,
      payable: sql<number>`coalesce(sum(${orderFinancials.shopPayablePaise}), 0)::bigint`,
    })
    .from(orderFinancials)
    .innerJoin(shops, eq(orderFinancials.shopId, shops.id))
    .where(isNull(orderFinancials.settlementId))
    .groupBy(orderFinancials.shopId, shops.name);
  const riderRows = await db
    .select({
      deliveryPartnerId: deliveryPartnerEarnings.deliveryPartnerId,
      partnerName: deliveryPartners.fullName,
      deliveries: sql<number>`count(*)::int`,
      earnings: sql<number>`coalesce(sum(${deliveryPartnerEarnings.totalPaise}), 0)::bigint`,
    })
    .from(deliveryPartnerEarnings)
    .innerJoin(deliveryPartners, eq(deliveryPartnerEarnings.deliveryPartnerId, deliveryPartners.id))
    .where(isNull(deliveryPartnerEarnings.payoutId))
    .groupBy(deliveryPartnerEarnings.deliveryPartnerId, deliveryPartners.fullName);
  return {
    shops: shopRows.map((r) => ({ ...r, payable: Number(r.payable) })),
    riders: riderRows.map((r) => ({ ...r, earnings: Number(r.earnings) })),
  };
}

export interface FinanceSummary {
  from: IsoDate;
  to: IsoDate;
  deliveredOrders: number;
  gmvPaise: number;
  goodsPaise: number;
  discountPaise: number;
  commissionPaise: number;
  /** Customers' delivery fees plus shop-wallet delivery charges. */
  deliveryFeeRevenuePaise: number;
  riderCostPaise: number;
  refundsAfterDeliveryPaise: number;
  platformRefundCostPaise: number;
  /** All wallet refunds for orders in the window (cancellations, removed items, after delivery). */
  walletRefundsPaise: number;
  /** Gateway top-ups received (successful payments). */
  gatewayPaymentsPaise: number;
  /* docs/delivery-groups-2026-12 — delivered orders placed under the rule deliveryFees; all 0 without any. */
  /** Flat platform fees: GoKesari revenue, not in GMV. */
  platformFeePaise: number;
  /** Shop shares of GoKesari deliveries (max(0, actual − customer fee)). */
  shopDeliverySharePaise: number;
  /** Customer delivery fees that went to shops delivering themselves (settlement, or kept in cash on COD). */
  deliveryFeesToShopsPaise: number;
  /** Customer fee above the actual delivery cost. */
  deliveryMarginPaise: number;
  /** Courier fees of delivered orders (a rider's pay is in riderCostPaise). */
  courierCostPaise: number;
  /** 0256: GST on delivery fees paid by shops — owed to the government, so not in platformNetPaise. */
  shopDeliveryGstPaise: number;
  /** commission + delivery fees + platform fees + shares from settlement − fees passed to shops − rider and courier cost − discounts − platform-borne refunds. */
  platformNetPaise: number;
  paidOrders: number;
  paidOrderValuePaise: number;
  cancelledOrders: number;
}

/** Marketplace figures over [from, to) (Part J). */
export async function getFinanceSummary(fromDate: string, toDate: string): Promise<FinanceSummary> {
  const from = assertIsoDate(fromDate);
  const to = assertIsoDate(toDate);
  if (to <= from) throw validationFailed("The end date must be after the start date.");
  const inWindow = (column: Parameters<typeof gte>[0]) => and(gte(column, startOf(from)), lt(column, startOf(to)));

  const [delivered] = await db
    .select({
      count: sql<number>`count(*)::int`,
      gmv: sql<number>`coalesce(sum(${orderFinancials.gmvPaise}), 0)::bigint`,
      goods: sql<number>`coalesce(sum(${orderFinancials.goodsPaise}), 0)::bigint`,
      discount: sql<number>`coalesce(sum(${orderFinancials.discountPaise}), 0)::bigint`,
      commission: sql<number>`coalesce(sum(${orderFinancials.commissionPaise}), 0)::bigint`,
      // The customer's delivery fee plus the delivery charge a shop paid from its wallet.
      fees: sql<number>`coalesce(sum(${orderFinancials.deliveryFeePaise} + ${orderFinancials.shopDeliveryChargePaise}), 0)::bigint`,
    })
    .from(orderFinancials)
    .where(inWindow(orderFinancials.deliveredAt));
  const [group] = await db
    .select({
      platformFee: sql<number>`coalesce(sum(${orderDeliveryFees.platformFeePaise}), 0)::bigint`,
      share: sql<number>`coalesce(sum(${orderDeliveryFees.shopSharePaise}), 0)::bigint`,
      // The wallet part is already in `fees` (shop_delivery_charge_paise); this is the rest, withheld from settlement.
      shareFromSettlement: sql<number>`coalesce(sum(${orderDeliveryFees.shopSharePaise} - ${orderFinancials.shopDeliveryChargePaise}), 0)::bigint`,
      toShops: sql<number>`coalesce(sum(${orderDeliveryFees.customerDeliveryFeePaise}) filter (where ${orderDeliveryFees.deliveredBy} = 'SHOP'), 0)::bigint`,
      margin: sql<number>`coalesce(sum(${orderDeliveryFees.gokesariDeliveryMarginPaise}), 0)::bigint`,
      // GST passed on (0256): the shops' part, and the part already inside the customers' fees. Neither is revenue.
      shopGst: sql<number>`coalesce(sum(${orderDeliveryFees.shopDeliveryGstPaise}), 0)::bigint`,
      feeGst: sql<number>`coalesce(sum(${orderDeliveryFees.deliveryGstPaise} - ${orderDeliveryFees.shopDeliveryGstPaise}), 0)::bigint`,
      courier: sql<number>`coalesce(sum(${orderDeliveryFees.actualDeliveryCostPaise}) filter (where ${orderDeliveryFees.deliveredBy} = 'COURIER'), 0)::bigint`,
    })
    .from(orderDeliveryFees)
    .innerJoin(orderFinancials, eq(orderFinancials.orderId, orderDeliveryFees.orderId))
    .where(and(inWindow(orderFinancials.deliveredAt), sql`${orderDeliveryFees.settledAt} is not null`));
  const [riders] = await db
    .select({ cost: sql<number>`coalesce(sum(${deliveryPartnerEarnings.totalPaise}), 0)::bigint` })
    .from(deliveryPartnerEarnings)
    .where(inWindow(deliveryPartnerEarnings.createdAt));
  const [adjustments] = await db
    .select({
      refunds: sql<number>`coalesce(sum(${financialAdjustments.customerRefundPaise}), 0)::bigint`,
      platformRefunds: sql<number>`coalesce(sum(${financialAdjustments.customerRefundPaise}) filter (where ${financialAdjustments.type} = 'REFUND_PLATFORM'), 0)::bigint`,
    })
    .from(financialAdjustments)
    .where(inWindow(financialAdjustments.createdAt));
  const [walletRefunds] = await db
    .select({ total: sql<number>`coalesce(sum(${walletTransactions.amountPaise}), 0)::bigint` })
    .from(walletTransactions)
    .where(and(eq(walletTransactions.type, "REFUND"), sql`${walletTransactions.orderId} is not null`, inWindow(walletTransactions.createdAt)));
  const [gateway] = await db
    .select({ total: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::bigint` })
    .from(payments)
    .where(and(eq(payments.status, "SUCCESS"), inWindow(payments.createdAt)));
  const [paid] = await db
    .select({
      count: sql<number>`count(*)::int`,
      value: sql<number>`coalesce(sum(${orders.totalPaise} + ${orders.refundedPaise}), 0)::bigint`,
      cancelled: sql<number>`count(*) filter (where ${orders.status} in ('CANCELLED', 'REFUNDED'))::int`,
    })
    .from(orders)
    .where(inWindow(orders.paidAt));

  const commission = Number(delivered.commission);
  const fees = Number(delivered.fees);
  const riderCost = Number(riders.cost);
  const discount = Number(delivered.discount);
  const platformRefund = Number(adjustments.platformRefunds);
  return {
    from,
    to,
    deliveredOrders: delivered.count,
    gmvPaise: Number(delivered.gmv),
    goodsPaise: Number(delivered.goods),
    discountPaise: discount,
    commissionPaise: commission,
    deliveryFeeRevenuePaise: fees,
    riderCostPaise: riderCost,
    refundsAfterDeliveryPaise: Number(adjustments.refunds),
    platformRefundCostPaise: platformRefund,
    walletRefundsPaise: Number(walletRefunds.total),
    gatewayPaymentsPaise: Number(gateway.total),
    platformFeePaise: Number(group.platformFee),
    shopDeliverySharePaise: Number(group.share),
    deliveryFeesToShopsPaise: Number(group.toShops),
    deliveryMarginPaise: Number(group.margin),
    courierCostPaise: Number(group.courier),
    shopDeliveryGstPaise: Number(group.shopGst),
    platformNetPaise:
      commission + fees + Number(group.platformFee) + Number(group.shareFromSettlement) - Number(group.toShops) - Number(group.feeGst) - riderCost - Number(group.courier) - discount - platformRefund,
    paidOrders: paid.count,
    paidOrderValuePaise: Number(paid.value),
    cancelledOrders: paid.cancelled,
  };
}

/* ==================================================== reconciliation */

interface CheckResult {
  entityType: ReconciliationEntity;
  entityId: string;
  reference: string;
  checkType: string;
  expectedPaise: number | null;
  actualPaise: number | null;
  status: Exclude<ReconciliationStatus, "RECONCILED">;
  detail: string | null;
}

/**
 * An outer query's column inside a correlated subquery, written fully
 * qualified. Drizzle renders a single-table select's columns bare, so a bare
 * "id" in `where "order_id" = "id"` binds to the subquery's own table and
 * every check read 0 (TC-PAY-032 / TC-COD-011).
 */
function outer(column: AnyPgColumn): SQL {
  return sql.raw(`"${getTableName(column.table)}"."${column.name}"`);
}

/** Intent statuses in which the gateway holds (or held) the customer's money. */
const CAPTURED_INTENT_STATUSES = sql.raw(`('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')`);

/**
 * TC-PAY-032: what an order paid online still holds at the gateway — the
 * captured payment (the order's own ORDER intent, or its share of the
 * ORDER_GROUP intent of a multi-shop cart: the order's total at capture)
 * less every refund to the original method that is sent or on its way
 * (payment_refunds PENDING / SUCCESS, and an aftercare refund still REQUESTED
 * that has not reached payment_refunds yet).
 */
function onlineNetFor(order: typeof orders): SQL<number> {
  const id = outer(order.id);
  const groupId = outer(order.orderGroupId);
  const share = sql`(${outer(order.totalPaise)} + ${outer(order.refundedPaise)})`;
  return sql<number>`(coalesce((select sum(case when pi.purpose = 'ORDER' then pi.amount_paise else least(pi.amount_paise, ${share}) end)
      from ${paymentIntents} pi
      where pi.status in ${CAPTURED_INTENT_STATUSES}
        and ((pi.purpose = 'ORDER' and pi.reference_id = ${id})
          or (pi.purpose = 'ORDER_GROUP' and pi.reference_id = ${groupId}
            and coalesce(pi.metadata -> 'orderIds', '[]'::jsonb) @> to_jsonb(${id}::text)))), 0)
    - coalesce((select sum(pr.amount_paise) from ${paymentRefunds} pr join ${paymentIntents} pri on pri.id = pr.intent_id
      where pr.status in ('PENDING', 'SUCCESS')
        and (pr.order_id = ${id} or (pr.order_id is null and pri.purpose = 'ORDER' and pri.reference_id = ${id}))), 0)
    - coalesce((select sum(r.amount_paise) from ${orderRefunds} r
      where r.order_id = ${id} and r.method = 'ORIGINAL' and r.status = 'REQUESTED'
        and not exists (select 1 from ${paymentRefunds} sent where sent.idempotency_key = 'order-refund:' || r.id::text)), 0))::bigint`;
}

/**
 * Money held for each order against what the order holds — the ORDER_PAYMENT check of the reconciliation,
 * for the payout cycle (rule payouts.matchReceived): wallet net charge + cash collected + online payment
 * less refunds, against the order total (0 once cancelled or refunded). An order never paid expects its total.
 */
export async function moneyHeldForOrders(orderIds: string[], client: DbClient = db): Promise<Map<string, { expectedPaise: number; receivedPaise: number }>> {
  if (!orderIds.length) return new Map();
  const rows = await client
    .select({ id: orders.id, status: orders.status, totalPaise: orders.totalPaise, held: moneyHeldFor() })
    .from(orders)
    .where(inArray(orders.id, orderIds));
  return new Map(
    rows.map((o) => [o.id, { expectedPaise: o.status === "CANCELLED" || o.status === "REFUNDED" || o.status === "REFUND_PENDING" ? 0 : o.totalPaise, receivedPaise: Number(o.held) }]),
  );
}

/** Wallet net charge plus COD cash plus what an online payment still holds (TC-PAY-032), for the order row queried. */
function moneyHeldFor(): SQL<number> {
  return sql<number>`(coalesce((select -sum(${walletTransactions.amountPaise}) from ${walletTransactions}
      where ${walletTransactions.orderId} = ${outer(orders.id)} and ${walletTransactions.status} = 'COMPLETED'), 0)
    + coalesce((select -sum(${financialAdjustments.amountPaise}) from ${financialAdjustments}
      where ${financialAdjustments.orderId} = ${outer(orders.id)} and ${financialAdjustments.type} = 'COD_CASH_COLLECTED'), 0)
    + ${onlineNetFor(orders)})::bigint`;
}

function compare(expected: number, actual: number): CheckResult["status"] {
  if (actual === expected) return "MATCHED";
  if (actual === 0 && expected !== 0) return "UNMATCHED";
  if (actual > 0 && actual < expected) return "PARTIAL";
  return "EXCEPTION";
}

/**
 * GS-031 / Part H: runs every check for [from, to) and upserts one record
 * per (entity, check). A record someone marked RECONCILED stays RECONCILED
 * unless the figures later agree (then MATCHED). Checks:
 *  ORDER   ORDER_PAYMENT      — money taken for the order (wallet net charge + cash
 *                               collected + online payment net of refunds) = what
 *                               the order still holds (0 once cancelled / refunded)
 *  ORDER   DELIVERED_SNAPSHOT — delivered orders have a financial snapshot
 *  PAYMENT GATEWAY_CREDIT     — successful gateway payment credited exactly once
 *  PAYMENT GATEWAY_PENDING    — gateway payment stuck in CREATED/PENDING > 30 min
 *  RIDER   EARNING_PRESENT    — completed/failed/after-pickup deliveries have an earning
 *  SETTLEMENT / PAYOUT TOTAL  — batch totals still equal their linked lines
 */
export async function runReconciliation(fromDate: string, toDate: string, actor: SystemOrActor) {
  const from = assertIsoDate(fromDate);
  const to = assertIsoDate(toDate);
  const inWindow = (column: Parameters<typeof gte>[0]) => and(gte(column, startOf(from)), lt(column, startOf(to)));
  const results: CheckResult[] = [];

  const paidOrders = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      totalPaise: orders.totalPaise,
      walletNet: sql<number>`coalesce((select -sum(${walletTransactions.amountPaise}) from ${walletTransactions}
        where ${walletTransactions.orderId} = ${outer(orders.id)} and ${walletTransactions.status} = 'COMPLETED'), 0)::bigint`,
      // GS-030: cash collected at the door for a COD order.
      codCash: sql<number>`coalesce((select -sum(${financialAdjustments.amountPaise}) from ${financialAdjustments}
        where ${financialAdjustments.orderId} = ${outer(orders.id)} and ${financialAdjustments.type} = 'COD_CASH_COLLECTED'), 0)::bigint`,
      onlineNet: onlineNetFor(orders),
      hasSnapshot: sql<boolean>`exists(select 1 from ${orderFinancials} where ${orderFinancials.orderId} = ${outer(orders.id)})`,
    })
    .from(orders)
    .where(inWindow(orders.paidAt));
  for (const o of paidOrders) {
    // REFUND_PENDING: the refund to the original method is on its way (counted as gone below).
    const expected = o.status === "CANCELLED" || o.status === "REFUNDED" || o.status === "REFUND_PENDING" ? 0 : o.totalPaise;
    // Wallet net charge plus COD cash (a COD refund is a wallet credit, so it nets here too)
    // plus what an online payment still holds (TC-PAY-032).
    const actual = Number(o.walletNet) + Number(o.codCash) + Number(o.onlineNet);
    results.push({
      entityType: "ORDER",
      entityId: o.id,
      reference: o.orderNumber,
      checkType: "ORDER_PAYMENT",
      expectedPaise: expected,
      actualPaise: actual,
      status: compare(expected, actual),
      detail: actual === expected ? null : `Order is ${o.status}; the money taken (wallet, cash collected, online payment less refunds) differs from what the order holds.`,
    });
    if (o.status === "DELIVERED") {
      results.push({
        entityType: "ORDER",
        entityId: o.id,
        reference: o.orderNumber,
        checkType: "DELIVERED_SNAPSHOT",
        expectedPaise: null,
        actualPaise: null,
        status: o.hasSnapshot ? "MATCHED" : "EXCEPTION",
        detail: o.hasSnapshot ? null : "Delivered but no settlement snapshot (delivered before the finance ledger, or the hook failed).",
      });
    }
  }

  const gatewayPayments = await db
    .select({
      id: payments.id,
      gatewayOrderId: payments.gatewayOrderId,
      status: payments.status,
      amountPaise: payments.amountPaise,
      createdAt: payments.createdAt,
      // A shop wallet recharge credits the shop's wallet instead of the customer's.
      credited: sql<number>`(coalesce((select sum(${walletTransactions.amountPaise}) from ${walletTransactions}
        where ${walletTransactions.paymentId} = ${outer(payments.id)} and ${walletTransactions.type} = 'TOP_UP'), 0)
        + coalesce((select sum(${shopWalletTransactions.amountPaise}) from ${shopWalletTransactions}
        where ${shopWalletTransactions.paymentId} = ${outer(payments.id)} and ${shopWalletTransactions.type} = 'TOP_UP'), 0))::bigint`,
    })
    .from(payments)
    .where(inWindow(payments.createdAt));
  for (const p of gatewayPayments) {
    const credited = Number(p.credited);
    if (p.status === "SUCCESS") {
      results.push({
        entityType: "PAYMENT",
        entityId: p.id,
        reference: p.gatewayOrderId,
        checkType: "GATEWAY_CREDIT",
        expectedPaise: p.amountPaise,
        actualPaise: credited,
        status: compare(p.amountPaise, credited),
        detail:
          credited === p.amountPaise
            ? null
            : credited > p.amountPaise
              ? "Wallet credited more than the gateway amount (duplicate credit?)."
              : "Gateway reports success but the wallet credit is missing or short.",
      });
    } else if ((p.status === "CREATED" || p.status === "PENDING") && p.createdAt.getTime() < Date.now() - 30 * 60_000) {
      results.push({
        entityType: "PAYMENT",
        entityId: p.id,
        reference: p.gatewayOrderId,
        checkType: "GATEWAY_PENDING",
        expectedPaise: p.amountPaise,
        actualPaise: credited,
        status: credited > 0 ? "EXCEPTION" : "UNMATCHED",
        detail: "Gateway payment still pending after 30 minutes — check the gateway dashboard.",
      });
    }
  }

  const deliveries = await db
    .select({
      id: deliveryOrders.id,
      orderNumber: orders.orderNumber,
      status: deliveryOrders.status,
      hasEarning: sql<boolean>`exists(select 1 from ${deliveryPartnerEarnings} where ${deliveryPartnerEarnings.deliveryOrderId} = ${deliveryOrders.id})`,
    })
    .from(deliveryOrders)
    .innerJoin(orders, eq(deliveryOrders.orderId, orders.id))
    .where(
      and(
        inWindow(deliveryOrders.updatedAt),
        or(
          inArray(deliveryOrders.status, ["DELIVERED", "FAILED"]),
          and(eq(deliveryOrders.status, "CANCELLED"), sql`${deliveryOrders.pickedUpAt} is not null`),
        ),
      ),
    );
  for (const d of deliveries) {
    results.push({
      entityType: "RIDER",
      entityId: d.id,
      reference: d.orderNumber,
      checkType: "EARNING_PRESENT",
      expectedPaise: null,
      actualPaise: null,
      status: d.hasEarning ? "MATCHED" : "UNMATCHED",
      detail: d.hasEarning ? null : `Delivery ${d.status.toLowerCase()} but the rider has no earning recorded.`,
    });
  }

  const settlements = await db
    .select({
      id: shopSettlements.id,
      net: shopSettlements.netPayablePaise,
      lines: sql<number>`coalesce((select sum(${orderFinancials.shopPayablePaise}) from ${orderFinancials}
        where ${orderFinancials.settlementId} = ${outer(shopSettlements.id)}), 0)::bigint`,
      adjustments: sql<number>`coalesce((select sum(${financialAdjustments.amountPaise}) from ${financialAdjustments}
        where ${financialAdjustments.settlementId} = ${outer(shopSettlements.id)}), 0)::bigint`,
    })
    .from(shopSettlements)
    .where(and(inArray(shopSettlements.status, ["PENDING", "ELIGIBLE", "PROCESSING", "PAID"]), inWindow(shopSettlements.createdAt)));
  for (const s of settlements) {
    const actual = Number(s.lines) + Number(s.adjustments);
    results.push({
      entityType: "SETTLEMENT",
      entityId: s.id,
      reference: s.id,
      checkType: "SETTLEMENT_TOTAL",
      expectedPaise: s.net,
      actualPaise: actual,
      status: actual === s.net ? "MATCHED" : "EXCEPTION",
      detail: actual === s.net ? null : "Settlement total no longer matches its orders and adjustments.",
    });
  }

  const payouts = await db
    .select({
      id: riderPayouts.id,
      amount: riderPayouts.amountPaise,
      earnings: sql<number>`coalesce((select sum(${deliveryPartnerEarnings.totalPaise}) from ${deliveryPartnerEarnings}
        where ${deliveryPartnerEarnings.payoutId} = ${outer(riderPayouts.id)}), 0)::bigint`,
      adjustments: sql<number>`coalesce((select sum(${financialAdjustments.amountPaise}) from ${financialAdjustments}
        where ${financialAdjustments.payoutId} = ${outer(riderPayouts.id)}), 0)::bigint`,
    })
    .from(riderPayouts)
    .where(and(inArray(riderPayouts.status, ["PENDING", "ELIGIBLE", "PROCESSING", "PAID"]), inWindow(riderPayouts.createdAt)));
  for (const p of payouts) {
    const actual = Number(p.earnings) + Number(p.adjustments);
    results.push({
      entityType: "PAYOUT",
      entityId: p.id,
      reference: p.id,
      checkType: "PAYOUT_TOTAL",
      expectedPaise: p.amount,
      actualPaise: actual,
      status: actual === p.amount ? "MATCHED" : "EXCEPTION",
      detail: actual === p.amount ? null : "Payout total no longer matches its earnings and adjustments.",
    });
  }

  for (const r of results) {
    await db
      .insert(reconciliationRecords)
      .values({ ...r, lastCheckedAt: new Date() })
      .onConflictDoUpdate({
        target: [reconciliationRecords.entityType, reconciliationRecords.entityId, reconciliationRecords.checkType],
        set: {
          reference: r.reference,
          expectedPaise: r.expectedPaise,
          actualPaise: r.actualPaise,
          detail: r.detail,
          lastCheckedAt: new Date(),
          // A person's RECONCILED decision survives re-runs until the figures agree.
          status: sql`case when ${reconciliationRecords.status} = 'RECONCILED' and ${r.status} <> 'MATCHED'
            then 'RECONCILED'::reconciliation_status else ${r.status}::reconciliation_status end`,
        },
      });
  }

  const counts = results.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.RECONCILIATION_RUN,
    entityType: "reconciliation",
    newValue: { from, to, checked: results.length, counts },
  });
  return { from, to, checked: results.length, counts };
}

export async function listReconciliationRecords(options: {
  statuses?: ReconciliationStatus[];
  entityTypes?: ReconciliationEntity[];
  limit?: number;
} = {}) {
  const conditions = [
    options.statuses?.length ? inArray(reconciliationRecords.status, options.statuses) : undefined,
    options.entityTypes?.length ? inArray(reconciliationRecords.entityType, options.entityTypes) : undefined,
  ].filter(Boolean);
  return db
    .select()
    .from(reconciliationRecords)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(reconciliationRecords.lastCheckedAt))
    .limit(Math.min(options.limit ?? 200, 1000));
}

export async function countReconciliationByStatus(entityTypes?: ReconciliationEntity[]): Promise<Record<string, number>> {
  const rows = await db
    .select({ status: reconciliationRecords.status, count: sql<number>`count(*)::int` })
    .from(reconciliationRecords)
    .where(entityTypes?.length ? inArray(reconciliationRecords.entityType, entityTypes) : undefined)
    .groupBy(reconciliationRecords.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

/** A person investigated and closed a reconciliation record. */
export async function resolveReconciliationRecord(
  id: string,
  note: string,
  actor: Actor,
  allowedEntities?: ReconciliationEntity[],
) {
  const trimmed = note.trim();
  if (trimmed.length < 5) throw validationFailed("Record what was found and done.");
  const [current] = await db.select().from(reconciliationRecords).where(eq(reconciliationRecords.id, id));
  if (!current || (allowedEntities && !allowedEntities.includes(current.entityType))) {
    throw notFound("Reconciliation record");
  }
  if (current.status === "MATCHED" || current.status === "RECONCILED") {
    throw conflict("This record does not need resolving.");
  }
  const [updated] = await db
    .update(reconciliationRecords)
    .set({ status: "RECONCILED", resolvedBy: actor.id, resolvedAt: new Date(), resolutionNote: trimmed })
    .where(eq(reconciliationRecords.id, id))
    .returning();
  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.RECONCILIATION_RESOLVED,
    entityType: "reconciliation_record",
    entityId: id,
    previousValue: { status: current.status },
    newValue: { status: "RECONCILED", note: trimmed },
  });
  return updated;
}

/* ================================================ exception queues */

/** Entity types an operator may see in reconciliation (no settlement/payout totals). */
export const OPERATOR_RECONCILIATION_ENTITIES: ReconciliationEntity[] = ["ORDER", "PAYMENT", "RIDER"];

/**
 * Part K/O: operational financial exceptions. `scope: "operator"` leaves out
 * settlement and payout batches (admin-only money); the rest is operational.
 * Batches with a negative net (held, TC-COD-010) are listed with the failed ones.
 */
export async function listFinancialExceptions(scope: "operator" | "admin") {
  const since = sql`now() - interval '14 days'`;
  const [failedPayments, pendingPayments, refundAttention, recentCancellations, deliveryAdjustments, reconciliation] =
    await Promise.all([
      db
        .select({ id: payments.id, reference: payments.gatewayOrderId, amountPaise: payments.amountPaise, reason: payments.failureReason, at: payments.updatedAt })
        .from(payments)
        .where(and(eq(payments.status, "FAILED"), gte(payments.updatedAt, since)))
        .orderBy(desc(payments.updatedAt))
        .limit(50),
      db
        .select({ id: payments.id, reference: payments.gatewayOrderId, amountPaise: payments.amountPaise, at: payments.createdAt })
        .from(payments)
        .where(and(inArray(payments.status, ["CREATED", "PENDING"]), lt(payments.createdAt, sql`now() - interval '30 minutes'`), gte(payments.createdAt, since)))
        .orderBy(desc(payments.createdAt))
        .limit(50),
      db
        .select({ id: orders.id, orderNumber: orders.orderNumber, status: orders.status, totalPaise: orders.totalPaise, at: orders.updatedAt })
        .from(orders)
        .where(inArray(orders.status, ["REFUND_PENDING", "FAILED", "RETURNED", "DISPUTED", "PAYMENT_FAILED", "WALLET_INSUFFICIENT"]))
        .orderBy(desc(orders.updatedAt))
        .limit(100),
      db
        .select({ id: orders.id, orderNumber: orders.orderNumber, status: orders.status, refundedPaise: orders.refundedPaise, reason: orders.cancellationReason, at: orders.updatedAt })
        .from(orders)
        .where(and(inArray(orders.status, ["CANCELLED", "REFUNDED"]), gte(orders.updatedAt, since)))
        .orderBy(desc(orders.updatedAt))
        .limit(50),
      db
        .select({ adjustment: financialAdjustments, orderNumber: orders.orderNumber })
        .from(financialAdjustments)
        .leftJoin(orders, eq(financialAdjustments.orderId, orders.id))
        .where(and(inArray(financialAdjustments.type, ["DELIVERY_ADJUSTMENT", "RIDER_ADJUSTMENT"]), gte(financialAdjustments.createdAt, since)))
        .orderBy(desc(financialAdjustments.createdAt))
        .limit(50),
      listReconciliationRecords({
        statuses: ["UNMATCHED", "PARTIAL", "EXCEPTION"],
        entityTypes: scope === "operator" ? OPERATOR_RECONCILIATION_ENTITIES : undefined,
        limit: 200,
      }),
    ]);

  const batchProblems =
    scope === "admin"
      ? {
          settlements: await db
            .select({ settlement: shopSettlements, shopName: shops.name })
            .from(shopSettlements)
            .innerJoin(shops, eq(shopSettlements.shopId, shops.id))
            .where(inArray(shopSettlements.status, ["FAILED", "REVERSED"]))
            .orderBy(desc(shopSettlements.updatedAt))
            .limit(50),
          payouts: await db
            .select({ payout: riderPayouts, partnerName: deliveryPartners.fullName })
            .from(riderPayouts)
            .innerJoin(deliveryPartners, eq(riderPayouts.deliveryPartnerId, deliveryPartners.id))
            .where(inArray(riderPayouts.status, ["FAILED", "REVERSED"]))
            .orderBy(desc(riderPayouts.updatedAt))
            .limit(50),
          // TC-COD-010: held batches — a negative net is owed to the platform and is never paid out.
          negativePayouts: await db
            .select({ payout: riderPayouts, partnerName: deliveryPartners.fullName })
            .from(riderPayouts)
            .innerJoin(deliveryPartners, eq(riderPayouts.deliveryPartnerId, deliveryPartners.id))
            .where(and(lt(riderPayouts.amountPaise, 0), inArray(riderPayouts.status, ["PENDING", "ELIGIBLE", "PROCESSING", "FAILED"])))
            .orderBy(desc(riderPayouts.createdAt))
            .limit(50),
          negativeSettlements: await db
            .select({ settlement: shopSettlements, shopName: shops.name })
            .from(shopSettlements)
            .innerJoin(shops, eq(shopSettlements.shopId, shops.id))
            .where(and(lt(shopSettlements.netPayablePaise, 0), inArray(shopSettlements.status, ["PENDING", "ELIGIBLE", "PROCESSING", "FAILED"])))
            .orderBy(desc(shopSettlements.createdAt))
            .limit(50),
          // Delivered well past the hold period but still in no settlement ("settlement missing").
          unsettled: await db
            .select({ orderId: orderFinancials.orderId, orderNumber: orders.orderNumber, shopName: shops.name, deliveredAt: orderFinancials.deliveredAt })
            .from(orderFinancials)
            .innerJoin(orders, eq(orderFinancials.orderId, orders.id))
            .innerJoin(shops, eq(orderFinancials.shopId, shops.id))
            .where(and(isNull(orderFinancials.settlementId), lt(orderFinancials.deliveredAt, sql`now() - make_interval(days => ${(await getRule("settlement")).missingAlertDays})`)))
            .limit(100),
        }
      : null;

  return {
    failedPayments,
    pendingPayments,
    refundAttention,
    recentCancellations,
    deliveryAdjustments: deliveryAdjustments.map((d) => ({ ...d.adjustment, orderNumber: d.orderNumber })),
    reconciliation,
    batchProblems,
  };
}

/* ===================================================== traceability */

/**
 * Everything money-related for one order (Part A/L): payment (wallet debit,
 * method WALLET, ledger id as reference; or, for an order paid online, the
 * gateway payment — TC-PAY-026), all wallet entries (payment, refunds), every
 * online payment attempt with its status history and refunds, the delivered
 * snapshot, adjustments, journal entries, the settlement it went into, the
 * rider's earning, reconciliation results.
 */
export async function getOrderFinancialTrace(orderNumber: string) {
  const order = await db.query.orders.findFirst({ where: eq(orders.orderNumber, orderNumber.trim()) });
  if (!order) throw notFound("Order");
  const [walletEntries, snapshot, adjustments, delivery, ledger, recon, onlinePayments] = await Promise.all([
    db.select().from(walletTransactions).where(eq(walletTransactions.orderId, order.id)).orderBy(walletTransactions.createdAt),
    db.query.orderFinancials.findFirst({ where: eq(orderFinancials.orderId, order.id) }),
    db.select().from(financialAdjustments).where(eq(financialAdjustments.orderId, order.id)),
    db.query.deliveryOrders.findFirst({ where: eq(deliveryOrders.orderId, order.id) }),
    listLedgerEntries({ orderId: order.id }),
    db.select().from(reconciliationRecords).where(eq(reconciliationRecords.entityId, order.id)),
    onlinePaymentsForOrder(order),
  ]);
  const settlement = snapshot?.settlementId
    ? await db.query.shopSettlements.findFirst({ where: eq(shopSettlements.id, snapshot.settlementId) })
    : null;
  const riderEarning = delivery
    ? await db.query.deliveryPartnerEarnings.findFirst({ where: eq(deliveryPartnerEarnings.deliveryOrderId, delivery.id) })
    : null;
  const debit = walletEntries.find((w) => w.amountPaise < 0);
  // TC-PAY-026: an order paid online has no wallet debit; its payment is the captured attempt (else the latest one).
  const online = onlinePayments.find((p) => (CAPTURED_STATUSES as readonly string[]).includes(p.status)) ?? onlinePayments.at(-1) ?? null;
  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      customerId: order.userId,
      shopId: order.shopId,
      source: order.source,
      status: order.status,
      subtotalPaise: order.subtotalPaise,
      deliveryFeePaise: order.deliveryFeePaise,
      totalPaise: order.totalPaise,
      refundedPaise: order.refundedPaise,
      paidAt: order.paidAt,
    },
    payment: debit
      ? {
          method: "WALLET" as const,
          reference: debit.id,
          status: debit.status as string,
          amountPaise: -debit.amountPaise,
          promotionalPaise: -debit.promotionalAmountPaise,
          paidAt: debit.createdAt,
        }
      : online
        ? {
            method: "ONLINE" as const,
            reference: online.gatewayPaymentId ?? online.gatewayOrderId ?? online.merchantOrderId,
            status: online.status as string,
            amountPaise: online.amountPaise,
            promotionalPaise: 0,
            paidAt: online.capturedAt,
            intentId: online.id,
            gateway: online.gateway,
            refundedPaise: online.refundedPaise,
          }
        : null,
    walletEntries: walletEntries.map((w) => ({
      id: w.id,
      type: w.type,
      amountPaise: w.amountPaise,
      description: w.description,
      createdAt: w.createdAt,
    })),
    onlinePayments,
    snapshot: snapshot ?? null,
    adjustments,
    ledger,
    reconciliation: recon,
    settlement: settlement
      ? { id: settlement.id, status: settlement.status, periodStart: settlement.periodStart, paymentReference: settlement.paymentReference }
      : null,
    riderEarning: riderEarning ? { totalPaise: riderEarning.totalPaise, payoutId: riderEarning.payoutId } : null,
  };
}

const CAPTURED_STATUSES = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

/**
 * TC-PAY-026: every gateway payment attempt for an order — its own ORDER
 * intents and the multi-shop ORDER_GROUP intents that covered it — oldest
 * first, each with its status history (payment_intent_events) and refunds.
 * Gateway references only; no card or UPI details are ever stored.
 */
async function onlinePaymentsForOrder(order: { id: string; orderGroupId: string | null }) {
  const intents = await db
    .select()
    .from(paymentIntents)
    .where(
      or(
        and(eq(paymentIntents.purpose, "ORDER"), eq(paymentIntents.referenceId, order.id)),
        order.orderGroupId
          ? and(eq(paymentIntents.purpose, "ORDER_GROUP"), eq(paymentIntents.referenceId, order.orderGroupId))
          : undefined,
      ),
    )
    .orderBy(paymentIntents.createdAt);
  // A group attempt lists the orders it was opened for; one that does not name this order did not pay it.
  const mine = intents.filter((i) => {
    const ids = (i.metadata as { orderIds?: unknown } | null)?.orderIds;
    return i.purpose === "ORDER" || !Array.isArray(ids) || ids.includes(order.id);
  });
  if (mine.length === 0) return [];
  const ids = mine.map((i) => i.id);
  const [events, refunds] = await Promise.all([
    db.select().from(paymentIntentEvents).where(inArray(paymentIntentEvents.intentId, ids)).orderBy(paymentIntentEvents.createdAt),
    db.select().from(paymentRefunds).where(inArray(paymentRefunds.intentId, ids)).orderBy(paymentRefunds.createdAt),
  ]);
  return mine.map((i) => ({
    id: i.id,
    purpose: i.purpose,
    gateway: i.gateway,
    status: i.status,
    /** PAY-SM: RECONCILED / CHARGEBACK, or null while not confirmed. */
    settlementState: i.settlementState,
    amountPaise: i.amountPaise,
    refundedPaise: i.refundedPaise,
    method: i.method,
    merchantOrderId: i.merchantOrderId,
    gatewayOrderId: i.gatewayOrderId,
    gatewayPaymentId: i.gatewayPaymentId,
    failureReason: i.failureReason,
    createdAt: i.createdAt,
    capturedAt: i.capturedAt,
    events: events
      .filter((e) => e.intentId === i.id)
      .map((e) => ({ fromStatus: e.fromStatus, toStatus: e.toStatus, source: e.source, note: e.note, at: e.createdAt })),
    refunds: refunds
      .filter((r) => r.intentId === i.id && (r.orderId == null || r.orderId === order.id))
      .map((r) => ({
        id: r.id,
        amountPaise: r.amountPaise,
        status: r.status,
        reason: r.reason,
        gatewayRefundId: r.gatewayRefundId,
        createdAt: r.createdAt,
        settledAt: r.settledAt,
      })),
  }));
}
