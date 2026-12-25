/**
 * Order service (requirements §17, §22–§23, §41).
 *
 * Checkout is the second financial hot path after the wallet. Its guarantees:
 *
 *  - **Server-authoritative pricing.** Prices, quantities and totals are read
 *    from the database at checkout time. Nothing monetary is accepted from the
 *    client (§47).
 *  - **Atomicity.** Order creation, stock consumption and the wallet debit all
 *    happen in ONE transaction. A failure at any step leaves no order and no
 *    deduction.
 *  - **Idempotency.** A caller-supplied request id is folded into the wallet
 *    transaction key, so a double-submitted checkout returns the original order
 *    instead of charging twice.
 *  - **Per-shop split.** A cart spanning several shops becomes one order per
 *    shop, each paid for independently (§17).
 *  - **The cart.** Each shop's order is made from the shop's cart lines as they
 *    are under the cart's lock, and exactly those lines leave the cart: a unit
 *    added while checkout runs is ordered or stays in the cart, never dropped.
 */
import { nameWithPack } from "@/lib/pack-options";
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull, like, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { addDays, isCalendarDate, type IsoDate } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { conflict, forbidden, invalidTransition, notFound, validationFailed } from "@/lib/errors";
import { canTransition } from "@/lib/state-machines";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { formatPaise, formatQuantity, lineTotalPaise, sumPaise } from "@/lib/money";
import { milliToStockUnits, quantityToMilli } from "@/lib/stock-quantity";
import { deliveryHoursSummary, formatShopTime, isDeliveryOpenNow, isShopOpenNow, nextDeliveryAt, nextOpeningAt } from "@/lib/shop-hours";
import { db, type DbClient } from "@/server/db";
import { together } from "@/server/db/together";
import {
  addresses,
  deliveryOrders,
  deliveryPartners,
  orderItems,
  orderStatusHistory,
  orders,
  productCategories,
  products,
  shopProducts,
  shops,
  users,
  walletTransactions,
  type DeliveryWindow,
  type Order,
  type OrderItemFulfilment,
  type OrderStatus,
  type OrderType,
  type PaymentMethod,
  type Shop,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { loadFeeContext, quotedFees, recordOrderFees, repriceFees, type QuotedFees } from "./delivery-groups";
import { computeDeliveryFee, getCart, lockCartLinesForShop, removeCartLines, type CartLine, type LockedCartLine } from "./cart";
import { consumeOnlineStock, loadPurchasableShopProduct, restockOnline } from "./catalogue";
import { COD_LIMITS, assertCodAllowedForOrder, getCodEligibility, recordCodCollection } from "./cod";
import { creditDeliveryEarnings } from "./delivery-earnings";
import { DELIVERY_WINDOW_MINUTES, getFeasibleDeliveryWindows, type DeliveryWindowFeasibility } from "./delivery-feasibility";
import { reserveSlot, slotFullError } from "./delivery-slots";
import { reserveScheduledSlot } from "./scheduled-slots";
import { acceptByFor } from "./shop-acceptance";
import { getOrCreateOrderGroup, referencesForGroups } from "./order-groups";
import { guestTrackingLinkFor } from "@/server/guest-checkout/tracking";
import { quoteCoupon, redeemCouponForOrder } from "./coupons";
import { getLiveOffers, priceWithOffers } from "./shop-offers";
import { rewardReferralOnDelivery } from "./customer-referrals";
import { checkTradingOnDelivery } from "@/server/dealers/tiered";
import { rewardShopReferralOnDelivery } from "./shop-referrals";
import { getRule } from "./settings";
import { notifyOpenStockAlerts } from "./inventory-alerts";
import { postRetainedDeliveryFee, recordOrderFinancials } from "./finance";
import { assertShopMayAcceptOrders, chargeShopWalletForDeliveredOrder, type OrderWalletCharge } from "./shop-wallet";
import { shopServiceability, societyPartnerShopIds, withWalletGate } from "./serviceability";
import { assertShopMayProgress } from "./shop-suspension-guard";
import { assertFulfilmentAllowsStatus } from "./fulfilment-guards";
import { assertLegalDocsAllowOrders } from "./legal-documents";
import { assertSellerUndertakingAllowsOrders } from "./seller-undertaking";
import { assertIdentityVerifiedForCheckout, assertShopIdentityAllowsOrders } from "./identity-verification";
import { assertSignupReferralForFirstOrder } from "./customer-signup-referrals";
import { resolveAddressSociety } from "./societies";
import { NOTIFICATION_TYPES, notify } from "./notifications";
import type { EmailDetailRow } from "@/server/notifications/templates";
import { emitEvent } from "@/server/events/emit";
import { onOrderDelivered } from "@/server/integrations/hooks";
import { orderEventFor, type OrderEventPayload } from "@/server/events/catalog";
import { applyWalletMutation, refundOriginalDebit } from "./wallet";
import { checkRiskForUser } from "./risk";
import { afterPackingCancellationOpen } from "@/server/aftercare/cancellation-fee"; // batch-2026-10 WS-C
import { afterPackingCancellationRule, cancellationRule } from "@/server/flows/wave2-rules"; // docs/flows-v3/wave2.md
import {
  SELF_CANCEL_BEFORE_PACKING,
  SELF_CANCEL_MESSAGES,
  customerCancellableStatuses,
  selfCancelBlock,
} from "@/lib/order-cancellation";
import { executeCancellationRefund, planCancellationRefund } from "@/server/aftercare/refunds"; // batch-2026-10 WS-C
import { chargesGst, listingsMissingTaxData } from "@/server/gst/tax-data-check";
import { resolveListingTaxClasses } from "@/server/gst/product-rates";
import { orderTaxSnapshot } from "@/server/tax/order-snapshot";
import { registeredGstin } from "./invoices";
import { isFeatureEnabledForShop } from "./feature-flags";
import { assertSuppliesAllowed, resolveBuyerGstin, type BuyerGstin } from "@/server/tax/checkout";
import { recordOrderStatusEvent } from "@/server/events/order-status-record";
import { onboardingV2Enabled } from "@/server/onboarding-v2/roles";

/**
 * A delivery assignment is still "in play" — offered, accepted, or already
 * picked up — and needs explicit handling if the order it belongs to gets
 * cancelled. Deliberately a narrower, order-cancellation-scoped concept from
 * delivery-assignment.ts's own ACTIVE_ASSIGNMENT_STATUSES (partner
 * busy-checking) — not imported from there, to avoid a circular import
 * (delivery-assignment.ts already imports updateOrderStatus from this file).
 */
const ACTIVE_DELIVERY_ORDER_STATUSES = ["OFFERED", "ACCEPTED", "PICKED_UP"] as const;

/* ------------------------------------------------------- state machine */

// The order state machine lives in the shared registry (lib/state-machines.ts)
// so the event layer and this service read the same table.
export { canTransition };

/**
 * Whether the customer has already been charged at each status. A Record,
 * not a hand-kept array, so adding a status to the enum fails to compile
 * until it is classified here (the D8 implementation note: a missed entry
 * made cancelOrder skip the refund of a paid order).
 */
const IS_PAID_STATUS: Record<OrderStatus, boolean> = {
  PENDING: false,
  WALLET_INSUFFICIENT: false,
  PAYMENT_FAILED: false,
  CONFIRMED: true,
  ACCEPTED: true,
  PREPARING: true,
  READY: true,
  ASSIGNED: true,
  PICKED_UP: true,
  OUT_FOR_DELIVERY: true,
  FAILED: true,
  RETURNED: true,
  DELIVERED: true,
  DISPUTED: true,
  CANCELLED: false,
  REFUND_PENDING: false,
  REFUNDED: false,
};
const PAID_STATUSES: readonly OrderStatus[] = (Object.keys(IS_PAID_STATUS) as OrderStatus[]).filter(
  (status) => IS_PAID_STATUS[status],
);

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  ACCEPTED: "Accepted by shop",
  PREPARING: "Preparing",
  READY: "Ready",
  ASSIGNED: "Rider assigned",
  PICKED_UP: "Picked up",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  FAILED: "Delivery failed",
  RETURNED: "Returned to shop",
  DISPUTED: "Disputed",
  CANCELLED: "Cancelled",
  PAYMENT_FAILED: "Payment failed",
  WALLET_INSUFFICIENT: "Awaiting wallet top-up",
  REFUND_PENDING: "Refund pending",
  REFUNDED: "Refunded",
};

/* ------------------------------------------------------------ checkout */

export interface CheckoutInput {
  /** The cart total the customer was looking at; a different delivery price is shown again instead of charged (rule deliveryFees). */
  expectedCartTotalPaise?: number | null;
  userId: string;
  addressId?: string | null;
  /**
   * Stable id for this checkout attempt, supplied by the client. Re-submitting
   * the same id returns the original orders instead of charging again.
   */
  requestId: string;
  notes?: string | null;
  /**
   * Requested delivery window per shop (cart spans several shops → one order
   * each). Re-validated against live feasibility at order-creation time — a
   * client's earlier selection is a hint, never trusted outright, since a
   * rider may have gone offline between browsing and paying (§21: never
   * promise a window the system can't actually back).
   */
  deliveryWindows?: Record<string, DeliveryWindow>;
  /**
   * GS-027: shopId → chosen time slot ("YYYY-MM-DD@HH:MM") for a SCHEDULED
   * delivery. Re-checked (hours, cut-off, places left) under a lock when the
   * order is created; a slot that filled up refuses the checkout.
   */
  scheduledSlots?: Record<string, string>;
  /** PERSONAL (default) or B2B. B2B also needs `buyerShopId` and `actorRole`. */
  orderType?: OrderType;
  /** B2B only: the approved shop, owned by the user, that is buying. */
  buyerShopId?: string | null;
  /** The caller's role — B2B is refused unless it holds ORDER_PLACE_B2B. */
  actorRole?: UserRole;
  /** WALLET (default) or COD — cash on delivery, within the COD limits (GS-030). */
  paymentMethod?: PaymentMethod;
  /** Owner 27-Nov-2026: no delivery address because the customer collects the order from the shop. */
  pickupAtShop?: boolean;
  /**
   * Shops the customer has been warned are closed right now and chose to order
   * from anyway. A closed shop NOT listed here refuses the checkout — the
   * warning is enforced server-side, not just shown.
   */
  acknowledgeClosedShopIds?: string[];
  /** F7: an order-level coupon code. Validated and priced on the server. */
  couponCode?: string | null;
  /**
   * Billing v2 (docs/billing §4.4): the customer's own GSTIN, so the shop's
   * invoice is B2B. Personal orders only, and only while billing_v2 is on.
   */
  buyerGstin?: string | null;
  /**
   * docs/onboarding-v2-2026-11 (flag onboarding_v2): a personal order to a shop that delivers may be placed
   * without an address — the customer gives the delivery location right after payment. Such orders carry
   * address_pending_since and rider dispatch waits for it. Ignored unless the flag is on.
   */
  addressAfterPayment?: boolean;
  /**
   * With `addressAfterPayment`: the best location known before payment (the location the customer chose — device
   * GPS / map — or a saved address; the route passes getCustomerLocation()). Every delivering shop must serve it,
   * exactly as GS-026 checks an address, so no paid order is left with a shop that cannot deliver to the customer.
   */
  addressLaterLocation?: { pincode: string | null; latitude: number | null; longitude: number | null; state?: string | null } | null;
}

export interface CheckoutResult {
  orders: Order[];
  deduplicated: boolean;
  /** F6: one reference for a multi-shop checkout (null when off or single-shop). */
  parentReference?: string | null;
}

/** A settled promise: lets reads start together while their errors are still raised in a fixed order. */
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
function settled<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}
function unwrap<T>(r: Settled<T>): T {
  if (!r.ok) throw r.error;
  return r.value;
}

/**
 * GAP-019: where a checkout spends its time. Silent unless the whole checkout is slow (see
 * CHECKOUT_SLOW_LOG_MS), then one log line with each step's milliseconds — the profile the far database needs.
 */
function checkoutTimer(): (step: string, finish?: boolean) => void {
  const started = Date.now();
  let last = started;
  const steps: string[] = [];
  return (step, finish = false) => {
    const now = Date.now();
    steps.push(`${step}=${now - last}ms`);
    last = now;
    const threshold = Number(process.env.CHECKOUT_SLOW_LOG_MS ?? 5000);
    if (finish && now - started >= threshold) console.warn(`[checkout] slow: ${now - started}ms (${steps.join(", ")})`);
  };
}

export async function checkout(input: CheckoutInput): Promise<CheckoutResult> {
  if (!input.requestId?.trim()) {
    throw validationFailed("A checkout request id is required.");
  }

  // Replay check comes FIRST, before the empty-cart guard. A successful
  // checkout clears the cart, so a double-submitted request would otherwise be
  // told its cart is empty even though its order went through.
  const replayed = await findOrdersForRequest(input.userId, input.requestId);
  if (replayed.length > 0) {
    const refs = await referencesForGroups(replayed.map((o) => o.orderGroupId));
    const parentReference = replayed.map((o) => (o.orderGroupId ? refs.get(o.orderGroupId) : null)).find(Boolean) ?? null;
    return { orders: replayed, deduplicated: true, ...(parentReference ? { parentReference } : {}) };
  }

  const lap = checkoutTimer();
  const orderType: OrderType = input.orderType ?? "PERSONAL";
  // docs/onboarding-v2-2026-11: the delivery address is asked after payment (flag re-checked here, not trusted).
  const addressLater =
    input.addressAfterPayment === true && orderType === "PERSONAL" && !input.addressId && (await onboardingV2Enabled());

  // GAP-019: these reads do not depend on each other, so they run together instead of one round trip after
  // another (the database is far from the web server). Their errors are still raised in the old order below.
  const referralCheck = settled(
    orderType === "PERSONAL" ? assertSignupReferralForFirstOrder(input.userId) : Promise.resolve(),
  );
  const buyerShopCheck = settled(orderType === "B2B" ? resolveBuyerShop(input) : Promise.resolve(null));
  const cartRead = settled(getCart(input.userId));
  const buyerRead = settled(
    db.select({ phoneE164: users.phoneE164 }).from(users).where(eq(users.id, input.userId)),
  );

  // Mandatory referral code (rule customerSignupReferral.required): a new customer's first order needs one.
  unwrap(await referralCheck);
  // docs/identity-verification-2026-11 (customers switch, identity_verification_customers_enabled): a verified identity before the first order.
  await assertIdentityVerifiedForCheckout(input.userId);
  const buyerShopId = unwrap(await buyerShopCheck);
  if (orderType === "PERSONAL" && input.buyerShopId) {
    throw validationFailed("A personal order cannot be placed for a shop.");
  }

  const cart = unwrap(await cartRead);
  if (cart.groups.length === 0) {
    throw validationFailed("Your cart is empty.");
  }

  // The delivery partner (or the shop, for a pickup) must be able to call the buyer.
  const [buyer] = unwrap(await buyerRead);
  lap("checks");
  // docs/test-site-auth-relax-2026-12: on the test site (rule testSiteAuthRelax) the mobile is optional, so an
  // account without one may order; never on gokesari.com (testAuthRelaxed() is false there).
  if (!buyer?.phoneE164 && !(await import("@/server/otp/test-auth-relax").then((m) => m.testAuthRelaxed()))) {
    throw validationFailed(
      "Add your mobile number in My Profile before placing an order — the delivery partner needs it to reach you.",
      { missing: "mobile" },
    );
  }
  if (buyerShopId && cart.groups.some((g) => g.shop.id === buyerShopId)) {
    throw validationFailed("A shop cannot place a business order with itself.");
  }

  const purchasableGroups = cart.groups.filter((g) =>
    g.lines.some((l) => l.purchasable),
  );
  if (purchasableGroups.length === 0) {
    throw conflict(
      "None of the items in your cart can be ordered online right now.",
    );
  }

  // Closed shops: the customer must have confirmed they are happy to wait. A
  // confirmed order is placed normally and flagged, so the shop is alerted at
  // once and again when it opens (see shop-opening.ts).
  const closedShops = new Map<string, Date | null>();
  const acknowledged = new Set(input.acknowledgeClosedShopIds ?? []);
  const unconfirmed: string[] = [];
  const checkedAt = new Date();
  // One read of every shop in the cart, used by the checks below (GAP-019).
  const cartShopRows = await db
    .select()
    .from(shops)
    .where(inArray(shops.id, purchasableGroups.map((g) => g.shop.id)));
  const cartShopById = new Map(cartShopRows.map((r) => [r.id, r]));
  for (const group of purchasableGroups) {
    const shopRow = cartShopById.get(group.shop.id);
    if (!shopRow || isShopOpenNow(shopRow, checkedAt)) continue;
    closedShops.set(shopRow.id, nextOpeningAt(shopRow, checkedAt));
    if (!acknowledged.has(shopRow.id)) unconfirmed.push(shopRow.name);
  }
  if (unconfirmed.length > 0) {
    throw conflict(
      `${unconfirmed.join(", ")} ${unconfirmed.length === 1 ? "is" : "are"} closed right now. Confirm you want to continue — your order may be processed once the shop opens.`,
    );
  }

  const addressWithSociety = input.addressId
    ? await loadAddressSnapshot(input.userId, input.addressId)
    : null;
  // Society of the delivery address — only while the customer is still an
  // active member of a verified society (society rider rules, security, visibility).
  const orderSocietyId = addressWithSociety
    ? await resolveAddressSociety(input.userId, addressWithSociety.societyId ?? null)
    : null;
  const addressSnapshot = addressWithSociety
    ? (({ societyId: _societyId, ...rest }) => {
        void _societyId;
        return rest;
      })(addressWithSociety)
    : null;

  // docs/onboarding-v2-2026-11: an order whose address follows payment is checked against the best location known
  // now. None known while a shop of the cart delivers: ask for one first (the cart opens the location picker).
  const laterLocation = addressLater && !addressSnapshot ? (input.addressLaterLocation ?? null) : null;
  if (addressLater && !addressSnapshot && !laterLocation?.pincode && (laterLocation?.latitude == null || laterLocation?.longitude == null)) {
    if (purchasableGroups.some((g) => cartShopById.get(g.shop.id)?.deliveryAvailable)) {
      throw validationFailed("Set your delivery location (GPS or map) so we can check the shop delivers there.", { missing: "location" });
    }
  }
  if (laterLocation) {
    const location = {
      label: "checkout",
      pincode: laterLocation.pincode,
      latitude: laterLocation.latitude,
      longitude: laterLocation.longitude,
      source: "ADDRESS" as const,
      addressId: null,
      societyId: null,
    };
    for (const group of purchasableGroups) {
      const shopRow = cartShopById.get(group.shop.id);
      if (!shopRow?.deliveryAvailable) continue;
      const check = shopServiceability(shopRow, location);
      if (!check.deliversHere) {
        throw validationFailed(`${shopRow.name} does not deliver to your location. ${check.reason ?? ""}`.trim(), { missing: "location" });
      }
    }
  }

  // GS-026: never take payment for a delivery the shop cannot make. Checked
  // per shop against the chosen address (radius, PIN, or society partner
  // shop). Orders without an address (pickup) are unchanged.
  if (addressSnapshot) {
    const partners = await societyPartnerShopIds(orderSocietyId);
    const location = {
      label: "checkout",
      pincode: addressSnapshot.pincode,
      latitude: addressSnapshot.latitude ? Number(addressSnapshot.latitude) : null,
      longitude: addressSnapshot.longitude ? Number(addressSnapshot.longitude) : null,
      source: "ADDRESS" as const,
      addressId: input.addressId ?? null,
      societyId: orderSocietyId,
    };
    for (const group of purchasableGroups) {
      const shopRow = cartShopById.get(group.shop.id);
      if (!shopRow?.deliveryAvailable || partners.has(shopRow.id)) continue;
      const check = shopServiceability(shopRow, location);
      if (!check.deliversHere) {
        throw validationFailed(`${shopRow.name} does not deliver to this address. ${check.reason ?? ""}`.trim());
      }
    }
  }

  // Billing v2 (docs/billing §3.3, §4.4): supplies the shop may not make are
  // refused before payment, and the customer's GSTIN is checked. Off: unchanged.
  let buyerGstin: BuyerGstin | null = null;
  // A flag limited to pilot districts covers only the shops there (QA D-110); a buyer GSTIN needs every shop of the cart covered.
  const cartShops = purchasableGroups.map((g) => cartShopById.get(g.shop.id)).filter((r): r is NonNullable<typeof r> => Boolean(r));
  const covered = await Promise.all(cartShops.map((r) => isFeatureEnabledForShop("billing_v2", r)));
  const billingShops = cartShops.filter((_, i) => covered[i]);
  const billingV2 = billingShops.length > 0;
  if (input.buyerGstin?.trim() && !(billingV2 && billingShops.length === cartShops.length)) throw validationFailed("A GSTIN on the order is not available yet.");
  if (billingV2) {
    const addressState = input.addressId
      ? (await db.select({ state: addresses.state }).from(addresses).where(eq(addresses.id, input.addressId)))[0]?.state ?? null
      : null;
    await assertSuppliesAllowed(
      billingShops,
      addressSnapshot
        ? { state: addressState, pincode: addressSnapshot.pincode }
        : laterLocation?.pincode
          ? { state: laterLocation.state ?? null, pincode: laterLocation.pincode } // docs/onboarding-v2-2026-11
          : null,
    );
    if (input.buyerGstin?.trim()) {
      if (orderType !== "PERSONAL") throw validationFailed("A business order uses the buying shop's GSTIN.");
      buyerGstin = await resolveBuyerGstin(input.buyerGstin, { id: input.userId });
    }
  }

  // A paused shop takes no new orders at all, and a delivered order must meet
  // the shop's minimum value (pickup orders are exempt from the minimum).
  // A shop whose prepaid wallet is below the minimum is paused too (rule
  // shopWallet): it could not accept the order, so it is never placed.
  {
    const groupShops = await withWalletGate(cartShopRows);
    // A personal order from a shop that delivers needs a saved delivery address.
    // Business orders and shops that only offer pickup are unchanged.
    if (orderType === "PERSONAL" && !addressSnapshot && !addressLater && !input.pickupAtShop && groupShops.some((s) => s.deliveryAvailable)) {
      throw validationFailed("Add a delivery address before placing this order.", { missing: "address" });
    }
    // Each shop's legal-document check is started now and read in order below (GAP-019).
    const legalChecks = new Map(
      groupShops.filter((s) => !s.ordersPaused).map((s) => [s.id, settled(assertLegalDocsAllowOrders(s.id))]),
    );
    for (const group of purchasableGroups) {
      const shopRow = groupShops.find((s) => s.id === group.shop.id);
      if (!shopRow) continue;
      if (shopRow.ordersPaused) {
        throw conflict(`${shopRow.name} is not taking new orders right now.`);
      }
      // Mandatory legal documents: a shop past its grace period takes no orders until it uploads them.
      unwrap((await legalChecks.get(shopRow.id)) ?? { ok: true, value: undefined });
      // docs/identity-verification-2026-11: a shop whose owner is past the identity grace period takes no new orders.
      await assertShopIdentityAllowsOrders(shopRow.id);
      assertMinimumOrder(shopRow, group.subtotalPaise, addressSnapshot != null || (addressLater && shopRow.deliveryAvailable));
      // Owner 08-Dec-2026: outside the shop's delivery hours a delivery order is refused; pickup still works, and a
      // scheduled delivery with a chosen time is checked against the same hours when its slot is booked.
      const deliveredOrder = !input.pickupAtShop && shopRow.deliveryAvailable && (addressSnapshot != null || addressLater);
      const scheduledTime = input.deliveryWindows?.[shopRow.id] === "SCHEDULED" && Boolean(input.scheduledSlots?.[shopRow.id]);
      if (deliveredOrder && !scheduledTime && !isDeliveryOpenNow(shopRow, checkedAt)) {
        const next = nextDeliveryAt(shopRow, checkedAt);
        throw conflict(
          `${shopRow.name} delivers only at set times (${deliveryHoursSummary(shopRow, checkedAt) ?? "none today"}). ` +
            `Pick the order up from the shop${next ? `, or order for delivery from ${formatShopTime(next)}` : ""}.`,
          { deliveryClosedShopId: shopRow.id },
        );
      }
    }
  }

  // Rule invoicing.missingTaxData = BLOCK: a GST-registered shop's line with no HSN or GST rate is not sold.
  if ((await getRule("invoicing")).missingTaxData === "BLOCK") {
    for (const group of purchasableGroups) {
      const shopRow = cartShopById.get(group.shop.id);
      if (!shopRow || !chargesGst(shopRow)) continue;
      const missing = await listingsMissingTaxData(group.lines.filter((l) => l.purchasable).map((l) => l.shopProductId));
      if (missing.size > 0) {
        const names = group.lines.filter((l) => missing.has(l.shopProductId)).map((l) => l.productName);
        throw conflict(
          `${shopRow.name} cannot sell ${names.join(", ")} online yet: the shop has not set the GST details for ${names.length === 1 ? "it" : "them"}. Remove ${names.length === 1 ? "it" : "them"} to continue.`,
          { missingTaxData: [...missing] },
        );
      }
    }
  }

  // GS-030: cash on delivery — personal orders to a delivery address, for a
  // customer within the COD limits. Shop opt-in and amount are checked per order.
  const paymentMethod: PaymentMethod = input.paymentMethod ?? "WALLET";
  // batch-2026-10 WS-A: "Pay online" only through startOnlineCheckout (server/payments/order-payments.ts),
  // and only while rule onlinePayments is on.
  if (paymentMethod === "ONLINE") {
    if (!(await getRule("onlinePayments")).enabled) throw conflict("Online payment is not available. Please pay from your wallet or choose cash on delivery.");
    if (orderType !== "PERSONAL") throw validationFailed("Business orders are paid from the wallet.");
  }
  let codMaxOrderPaise: number = COD_LIMITS.maxOrderPaise;
  if (paymentMethod === "COD") {
    if (orderType !== "PERSONAL") throw validationFailed("Business orders are paid from the wallet.");
    // Owner 27-Nov-2026: cash on delivery needs the delivery address first, or the customer picks the order up
    // from the shop; never "address later" (no order waiting for its address).
    if (!addressSnapshot && !input.pickupAtShop) {
      throw validationFailed("Choose a delivery address, or pick the order up from the shop, to pay cash on delivery.", { missing: "address" });
    }
    const eligibility = await getCodEligibility(input.userId);
    if (!eligibility.allowed) throw conflict(eligibility.reason ?? "Cash on delivery is not available.");
    codMaxOrderPaise = eligibility.maxOrderPaise;
    const codOrdersAllowed = eligibility.maxOpenOrders - eligibility.openOrders;
    if (purchasableGroups.length > codOrdersAllowed) {
      throw conflict(
        `Cash on delivery allows ${codOrdersAllowed} more open order${codOrdersAllowed === 1 ? "" : "s"} — this cart would create ${purchasableGroups.length}. Pay from your wallet instead.`,
      );
    }
  }

  const created: Order[] = [];
  let anyDeduplicated = false;

  // F7: price the coupon over the whole order (every shop together), split
  // across shops by goods value. Re-checked under a lock in each order below.
  const couponQuote = input.couponCode?.trim()
    ? await quoteCoupon(
        input.couponCode,
        input.userId,
        input.requestId,
        purchasableGroups.map((g) => ({ shopId: g.shop.id, goodsPaise: g.subtotalPaise })),
      )
    : null;

  // docs/delivery-groups-2026-12: the fees, from the customer's quote for this place. Asked here because a small order's
  // actual delivery cost may come from a delivery partner, which must not happen inside the order's transaction.
  const feeQuotes = new Map<string, QuotedFees>();
  const feeCtx = await loadFeeContext(purchasableGroups.map((g) => g.shop.id));
  if (feeCtx.enabled) {
    const drop = addressSnapshot
      ? { latitude: addressSnapshot.latitude ? Number(addressSnapshot.latitude) : null, longitude: addressSnapshot.longitude ? Number(addressSnapshot.longitude) : null, pincode: addressSnapshot.pincode, city: addressSnapshot.city }
      : { latitude: laterLocation?.latitude ?? null, longitude: laterLocation?.longitude ?? null, pincode: laterLocation?.pincode ?? null };
    let totalPaise = 0;
    for (const group of purchasableGroups) {
      const delivers = Boolean(cartShopById.get(group.shop.id)?.deliveryAvailable) && !input.pickupAtShop;
      const quote = await quotedFees(input.userId, group.shop.id, delivers, group.subtotalPaise, { lock: true, ctx: feeCtx, drop: delivers ? drop : null });
      if (!quote) continue;
      // Owner, 23-Dec-2026: a delivery is priced from the map point; without one the order is not placed (as with the
      // address-later checkout above): the customer sets the location, or chooses pickup at the shop.
      if (delivers && quote.pending) {
        throw validationFailed("This delivery address has no map location. Edit the address and set its location on the map (GPS or pin) so we can work out the delivery charge, or choose pickup at the shop.", { missing: "location" });
      }
      feeQuotes.set(group.shop.id, quote);
      totalPaise += group.subtotalPaise + quote.deliveryFeePaise + quote.platformFeePaise;
    }
    if (input.expectedCartTotalPaise != null && !input.pickupAtShop && feeQuotes.size === purchasableGroups.length && totalPaise !== input.expectedCartTotalPaise) {
      throw conflict(`The total is now ${formatPaise(totalPaise)}: the delivery charge or your cart changed. Check it and place the order again.`, { priceChanged: true, totalPaise });
    }
  }

  // F6: a cart spanning several shops gets one parent reference over all its orders.
  // batch-2026-10 WS-A: an online payment covers every shop's order at once, so it always needs the group.
  const orderGroup =
    purchasableGroups.length > 1 && (paymentMethod === "ONLINE" || (await getRule("parentOrders")).enabled)
      ? await getOrCreateOrderGroup(input.userId, input.requestId)
      : null;

  // docs/guest-checkout-2026-11: null unless guest_checkout_enabled is on and the account was made by guest checkout.
  const guestTrackLink = await guestTrackingLinkFor(input.userId);

  // One transaction per shop: a problem with one shop's order must not roll back
  // a sibling shop's successful order.
  for (const group of purchasableGroups) {
    const idempotencyKey = `checkout:${input.userId}:${input.requestId}:${group.shop.id}`;

    // Fast path: this shop's order was already placed under this request id
    // (found by its checkout key; older wallet orders by their debit).
    const [priorOrder, priorTxn] = await Promise.all([
      db.query.orders.findFirst({ where: eq(orders.checkoutKey, idempotencyKey) }),
      db.query.walletTransactions.findFirst({ where: eq(walletTransactions.idempotencyKey, idempotencyKey) }),
    ]);
    if (priorOrder) {
      created.push(priorOrder);
      anyDeduplicated = true;
      continue;
    }
    if (priorTxn?.orderId) {
      const existing = await db.query.orders.findFirst({
        where: eq(orders.id, priorTxn.orderId),
      });
      if (existing) {
        created.push(existing);
        anyDeduplicated = true;
        continue;
      }
    }

    // F5: with slot capacity on, every delivered order is booked into a slot,
    // so one placed without a chosen window gets the best open one.
    const slotsOn = addressSnapshot != null && (await getRule("deliverySlots")).enabled && (await shopDelivers(group.shop.id));
    const requestedWindow = input.deliveryWindows?.[group.shop.id] ?? (slotsOn ? "EXPRESS_30" : undefined);
    // GS-027: a scheduled delivery with a chosen time is booked into that slot
    // below; every other choice ("deliver now", scheduled without a time) is
    // resolved exactly as before.
    const chosenSlotKey =
      requestedWindow === "SCHEDULED" && addressSnapshot != null ? input.scheduledSlots?.[group.shop.id] : undefined;
    if (chosenSlotKey && !(await shopDelivers(group.shop.id))) {
      throw validationFailed(`${group.shop.name} does not deliver, so a delivery time cannot be chosen.`);
    }
    const resolvedWindow = chosenSlotKey
      ? { deliveryWindow: "SCHEDULED" as DeliveryWindow, promisedByAt: null, feasibility: null }
      : requestedWindow
        ? await resolvePromisedWindow(group.shop.id, requestedWindow)
        : { deliveryWindow: null, promisedByAt: null, feasibility: null };
    let { deliveryWindow, promisedByAt } = resolvedWindow;
    let deliverySlotKey: string | null = null;
    let scheduledSlot: { start: Date; end: Date; date: string } | null = null;
    const acceptBy = await acceptByFor(new Date(), closedShops.get(group.shop.id) ?? null);

    // Tax snapshot (migration 0185): each listing's GST classification, read before the
    // transaction so it holds no lock longer; a line added to the cart meanwhile is read inside.
    const [invoicingRule, taxClasses] = await Promise.all([
      getRule("invoicing"),
      resolveListingTaxClasses(group.lines.filter((l) => l.purchasable).map((l) => l.shopProductId)),
    ]);

    lap("before-order");
    const placed = await db.transaction(async (tx) => {
      // The cart's lock first, before any slot, coupon, stock or wallet lock. Its other holders
      // (an add, a quantity change, a purchase list's send, another checkout) take none of those
      // before it, so none can deadlock with this. Then this shop's lines as they are now: the
      // order is made from them and exactly they leave the cart below. An add since the cart was
      // read above is ordered with them; one from now on waits for this transaction and stays.
      const inCart = await lockCartLinesForShop(input.userId, group.shop.id, tx);
      // Under the cart's lock, these reads go out together (one round trip; the
      // database still runs them in order). A double submit of this request that
      // held the lock before us has placed the order.
      const [placedMeanwhile, shopOffersLive, [shopRow]] = await together([
        tx.query.orders.findFirst({ where: eq(orders.checkoutKey, idempotencyKey) }),
        getLiveOffers([group.shop.id], new Date(), tx),
        tx.select().from(shops).where(eq(shops.id, group.shop.id)),
      ]);
      if (placedMeanwhile) return { order: placedMeanwhile, deduplicated: true as const };
      if (inCart.length === 0) {
        throw conflict(
          `Nothing from ${group.shop.name} is in your cart any more — it changed while this order was being placed. Check your cart and your orders.`,
        );
      }

      const lines: {
        shopProductId: string;
        productName: string;
        packKey: string | null;
        packLabel: string | null;
        unit: string;
        unitPricePaise: number;
        quantityUnits: number;
        quantityMilli: number;
        lineTotalPaise: number;
        mrpPaise: number | null;
      }[] = [];

      // Re-validate and re-price every line inside the transaction. The cart
      // view is a hint; this is the authority. Every line is read at once.
      const toOrder = cartLinesToOrder(group.lines, inCart);
      const loadedLines = await together(
        toOrder.map((line) => loadPurchasableShopProduct(line.shopProductId, line.quantity, tx, line.packKey)),
      );
      for (const [i, line] of toOrder.entries()) {
        const loaded = loadedLines[i];
        const quantityMilli = quantityToMilli(line.quantity, loaded.product.unitSizeMilli);
        // F8: a live shop offer lowers the unit price (the same pricing as the cart).
        const unitPricePaise =
          priceWithOffers(
            loaded.unitPricePaise,
            { shopId: group.shop.id, shopProductId: loaded.shopProduct.id, categoryId: loaded.product.categoryId },
            shopOffersLive,
          ).unitPricePaise ?? loaded.unitPricePaise;
        lines.push({
          shopProductId: loaded.shopProduct.id,
          // docs/food-pack-sizes-2026-12: the pack is part of the name everywhere the order is shown.
          productName: nameWithPack(loaded.product.name, loaded.pack),
          packKey: loaded.pack?.key ?? null,
          packLabel: loaded.pack?.label ?? null,
          unit: loaded.product.unit,
          unitPricePaise,
          quantityUnits: line.quantity,
          quantityMilli,
          lineTotalPaise: lineTotalPaise(unitPricePaise, quantityMilli),
          mrpPaise: loaded.pack ? (loaded.pack.mrpPaise ?? null) : (loaded.product.mrpPaise ?? null),
        });
      }

      if (lines.length === 0) {
        throw conflict("These items are no longer available online.");
      }

      const subtotalPaise = sumPaise(lines.map((l) => l.lineTotalPaise));
      // Again on the lines ordered: the cart may have changed since the check above.
      assertMinimumOrder(shopRow, subtotalPaise, addressSnapshot != null || (addressLater && shopRow.deliveryAvailable));
      // docs/delivery-groups-2026-12: with the rule `deliveryFees` on, the fees are the shop's group fee by order value (0 on pickup)
      // plus the platform fee, from the customer's locked quote; off → the old per-shop fee, no platform fee.
      const feeQuote = feeQuotes.get(group.shop.id);
      const newFees = feeQuote ? repriceFees(feeQuote, shopRow.deliveryAvailable && !input.pickupAtShop, subtotalPaise, feeQuote.quotePlatformFeePaise) : null;
      if (newFees?.pending) {
        // The cart shrank into the small-order slab after the price above was asked.
        throw conflict("Your cart changed while this order was being placed. Check the delivery charge and place the order again.", { priceChanged: true });
      }
      const deliveryFeePaise = newFees ? newFees.deliveryFeePaise : computeDeliveryFee(shopRow, subtotalPaise);
      const platformFeePaise = newFees ? newFees.platformFeePaise : 0;
      // Prices INCLUDE GST. orders.tax_paise is tax charged on top of them and stays 0 — never put
      // the included GST there or into the total (it would charge GST twice). The included GST is
      // recorded separately below (taxIncludedPaise), for the e-mail, the invoice and the TCS base.
      const addedTaxPaise = 0;
      const couponShare = couponQuote?.shares.find((sh) => sh.shopId === group.shop.id)?.discountPaise ?? 0;
      const discountPaise = Math.min(couponShare, subtotalPaise);
      const totalPaise = subtotalPaise + deliveryFeePaise + platformFeePaise - discountPaise;

      // Tax snapshot: the GST included in each line, split the way the shop's invoice splits it.
      const unresolved = lines.map((l) => l.shopProductId).filter((id) => !taxClasses.has(id));
      if (unresolved.length > 0) {
        for (const [id, cls] of await resolveListingTaxClasses(unresolved, new Date(), tx)) taxClasses.set(id, cls);
      }
      const taxSnapshot = orderTaxSnapshot(
        lines.map((l) => ({ lineTotalPaise: l.lineTotalPaise, cls: taxClasses.get(l.shopProductId) })),
        // INTRA / INTER changes only how the tax divides (CGST + SGST or IGST), not the amounts recorded.
        { chargesGst: chargesGst(shopRow) && (await registeredGstin(shopRow, tx)) != null, applyCess: invoicingRule.applyCess, supply: "INTRA" },
      );
      if (paymentMethod === "COD") assertCodAllowedForOrder(shopRow, totalPaise, codMaxOrderPaise, Boolean(input.pickupAtShop));

      // GS-027: the customer's chosen time slot, re-checked under the day's lock.
      if (chosenSlotKey) {
        const booked = await reserveScheduledSlot(tx, group.shop.id, chosenSlotKey);
        deliverySlotKey = booked.slotKey;
        promisedByAt = booked.end;
        scheduledSlot = booked;
      } else if (slotsOn) {
        // F5: book a place in the window's current slot under a lock; if it filled
        // up since the customer looked, move to the next open window, else refuse.
        const feasibility = resolvedWindow.feasibility;
        if (!deliveryWindow && feasibility?.full && Object.values(feasibility.full).some(Boolean)) {
          throw slotFullError(shopRow.name);
        }
        if (deliveryWindow) {
          const order = [deliveryWindow, ...WINDOW_PREFERENCE.filter((w) => w !== deliveryWindow && feasibility?.[w])];
          let booked = false;
          for (const w of order) {
            const slot = await reserveSlot(tx, group.shop.id, w);
            if (!slot) continue;
            if (w !== deliveryWindow) {
              deliveryWindow = w;
              promisedByAt = w === "SCHEDULED" ? null : new Date(Date.now() + DELIVERY_WINDOW_MINUTES[w] * 60_000);
            }
            deliverySlotKey = slot.slotKey;
            booked = true;
            break;
          }
          if (!booked) throw slotFullError(shopRow.name);
        }
      }

      // The order's id is made here so its lines can be written in the same round trip.
      const orderId = randomUUID();
      const [[orderRow]] = await together([
        tx
          .insert(orders)
          .values({
            id: orderId,
            orderNumber: generateOrderNumber(),
            userId: input.userId,
            shopId: group.shop.id,
            addressId: input.addressId ?? null,
            deliveryAddressSnapshot: addressSnapshot,
            // docs/onboarding-v2-2026-11: a delivery order waiting for the address the customer gives after payment.
            ...(addressLater && !addressSnapshot && shopRow.deliveryAvailable ? { addressPendingSince: new Date() } : {}),
            status: "PENDING",
            source: "DIRECT",
            orderType,
            buyerShopId,
            buyerGstin: buyerGstin?.gstin ?? null,
            buyerLegalName: buyerGstin?.legalName ?? null,
            buyerGstinStatus: buyerGstin?.status ?? null,
            paymentMethod,
            placedWhileClosed: closedShops.has(group.shop.id),
            expectedOpenAt: closedShops.get(group.shop.id) ?? null,
            checkoutKey: idempotencyKey,
            societyId: orderSocietyId,
            subtotalPaise,
            deliveryFeePaise,
            taxPaise: addedTaxPaise,
            taxIncludedPaise: taxSnapshot.taxIncludedPaise,
            totalPaise,
            deliveryWindow,
            promisedByAt,
            deliverySlotKey,
            scheduledSlotStart: scheduledSlot?.start ?? null,
            scheduledSlotEnd: scheduledSlot?.end ?? null,
            deliveryDate: scheduledSlot?.date ?? null,
            orderGroupId: orderGroup?.id ?? null,
            discountPaise,
            couponCode: couponQuote ? couponQuote.code : null,
            notes: input.notes ?? null,
          })
          .returning(),
        tx.insert(orderItems).values(
          lines.map((l, i) => ({
            orderId,
            shopProductId: l.shopProductId,
            productNameSnapshot: l.productName,
            unitSnapshot: l.unit,
            packKey: l.packKey,
            packLabel: l.packLabel,
            unitPricePaise: l.unitPricePaise,
            quantityMilli: l.quantityMilli,
            lineTotalPaise: l.lineTotalPaise,
            mrpPaise: l.mrpPaise,
            ...taxSnapshot.lines[i],
          })),
        ),
      ]);

      if (newFees) await recordOrderFees(tx, { orderId: orderRow.id, shopId: group.shop.id, itemValuePaise: subtotalPaise, fees: newFees });

      if (couponQuote) {
        await redeemCouponForOrder(tx, {
          couponId: couponQuote.couponId,
          userId: input.userId,
          requestId: input.requestId,
          orderId: orderRow.id,
          sharePaise: discountPaise,
          orderGoodsPaise: subtotalPaise,
        });
      }

      // Every line's stock together, in line order: the rows are locked in that order, as before.
      await together(
        lines.map((l) => consumeOnlineStock(l.shopProductId, l.quantityUnits, "Online order", tx, orderRow.id)),
      );

      // Charge the wallet. Throws INSUFFICIENT_BALANCE, which rolls the whole
      // transaction back — no order, no stock consumed, no deduction (§23).
      // A COD order is confirmed unpaid; it is paid when the cash is collected.
      if (paymentMethod === "WALLET") {
        await applyWalletMutation(
          {
            userId: input.userId,
            amountPaise: totalPaise,
            type: "PRODUCT_PURCHASE",
            idempotencyKey,
            description: `Order ${orderRow.orderNumber} — ${shopRow.name}`,
            orderId: orderRow.id,
          },
          tx,
        );
      }

      // batch-2026-10 WS-A: an online-paid order waits in PENDING (stock held, cart
      // cleared) until the gateway captures the payment; confirmation, its event and
      // the notices then come from server/payments/order-payments.ts.
      if (paymentMethod === "ONLINE") {
        await removeCartLines(inCart.map((l) => l.id), tx);
        return { order: orderRow, shopOwnerId: shopRow.ownerId, deduplicated: false as const };
      }

      // The order's remaining writes do not depend on each other's results, so they go out
      // together (one round trip each step instead of one per statement). The database still
      // runs them in this order, inside this transaction; if one fails, all roll back.
      const opensAt = closedShops.get(group.shop.id);
      const [[confirmed]] = await together([
        tx
          .update(orders)
          .set({
            status: "CONFIRMED",
            paidAt: paymentMethod === "WALLET" ? new Date() : null,
            // NEW-007: the shop's accept-by time (null while the rule is off).
            acceptByAt: acceptBy,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, orderRow.id))
          .returning(),
        tx.insert(orderStatusHistory).values({
          orderId: orderRow.id,
          previousStatus: "PENDING",
          newStatus: "CONFIRMED",
          changedBy: input.userId,
          note: paymentMethod === "WALLET" ? "Paid from wallet" : "Cash on delivery",
        }),
        recordAudit(
          {
            actorId: input.userId,
            action: AUDIT_ACTIONS.ORDER_PLACED,
            entityType: "order",
            entityId: orderRow.id,
            newValue: { orderNumber: orderRow.orderNumber, totalPaise, paymentMethod },
          },
          tx,
        ),
        // Event layer: the placed order on the event log. The customer and shop
        // notifications below stay where they are (they depend on opening hours).
        emitEvent(
          {
            type: "order.placed",
            subjectId: orderRow.id,
            orderId: orderRow.id,
            transition: { from: "PENDING", to: "CONFIRMED" },
            actor: { id: input.userId, role: input.actorRole ?? "CUSTOMER" },
            payload: {
              orderId: orderRow.id,
              orderNumber: orderRow.orderNumber,
              buyerId: input.userId,
              shopOwnerId: shopRow.ownerId,
              shopName: shopRow.name,
            },
          },
          tx,
        ),
        // DEF-02 (docs/gokesari-audit/GOKESARI_AUDIT_FINDINGS.md): a paid order
        // previously notified nobody. The customer learns it's confirmed; the
        // shop learns it has a new order to prepare — there was no "new order"
        // notification type at all before this.
        notify(
          {
            userId: input.userId,
            type: NOTIFICATION_TYPES.ORDER_CONFIRMED,
            title: "Order confirmed",
            body: `Your order ${orderRow.orderNumber} from ${shopRow.name} is confirmed.`,
            // docs/guest-checkout-2026-11: a guest-created account's e-mail links to tracking without sign-in.
            actionUrl: guestTrackLink ? guestTrackLink({ orderId: orderRow.id, orderGroupId: orderGroup?.id ?? null }) : `/orders`,
            // Module 6: Hindi / Marathi for a customer who chose it; English text above unchanged.
            vars: { orderNumber: orderRow.orderNumber, shopName: shopRow.name },
            lang: "auto",
            // TC-SPI-004: the e-mail lists what was ordered and what it costs.
            emailDetail: orderConfirmedEmailRows({
              lines: lines.map((l) => ({ name: l.productName, unit: l.unit, quantityMilli: l.quantityMilli, lineTotalPaise: l.lineTotalPaise })),
              deliveryFeePaise,
              taxIncludedPaise: taxSnapshot.taxIncludedPaise,
              discountPaise,
              totalPaise,
              paymentMethod,
            }),
          },
          tx,
        ),
        ...(closedShops.has(group.shop.id)
          ? [
              // Alert 1 of 2: immediately, even though the shop is closed. Alert 2
              // goes out once when the shop opens (sendShopOpeningAlerts).
              notify(
                {
                  userId: shopRow.ownerId,
                  type: NOTIFICATION_TYPES.SHOP_ORDER_WHILE_CLOSED,
                  title: "New order while your shop is closed",
                  body: `Order ${orderRow.orderNumber} — ${lines.length} item${lines.length === 1 ? "" : "s"}, ₹${(totalPaise / 100).toFixed(2)}${paymentMethod === "COD" ? " (cash on delivery)" : ""} — was placed while your shop is closed. The customer chose to wait; you will get another alert when your shop opens.`,
                  actionUrl: "/shop/orders",
                },
                tx,
              ),
              notify(
                {
                  userId: input.userId,
                  type: NOTIFICATION_TYPES.ORDER_QUEUED_SHOP_CLOSED,
                  title: "Order placed — shop is closed now",
                  body: `Your order ${orderRow.orderNumber} was sent to ${shopRow.name}. The shop is closed right now, so it may be processed once it opens${opensAt ? ` (${formatShopTime(opensAt)})` : ""}.`,
                  actionUrl: "/orders",
                },
                tx,
              ),
            ]
          : [
              notify(
                {
                  userId: shopRow.ownerId,
                  type: NOTIFICATION_TYPES.SHOP_NEW_ORDER,
                  title: "New order",
                  body: `Order ${orderRow.orderNumber} — ${lines.length} item${lines.length === 1 ? "" : "s"}, ₹${(totalPaise / 100).toFixed(2)}${paymentMethod === "COD" ? " (cash on delivery)" : ""}.`,
                  actionUrl: "/shop/orders",
                },
                tx,
              ),
            ]),
        removeCartLines(inCart.map((l) => l.id), tx),
      ]);
      return { order: confirmed, shopOwnerId: shopRow.ownerId, deduplicated: false as const };
    });

    lap("order");
    created.push(placed.order);
    if (placed.deduplicated) {
      anyDeduplicated = true;
      continue;
    }
    // Deliberately AFTER the transaction commits, using bare db — a failed
    // notification must never roll back a paid order (see
    // notifyOpenStockAlerts's own doc comment). Safe to call unconditionally:
    // it dedupes per alert id, so it never re-notifies about one already sent.
    await notifyOpenStockAlerts(group.shop.id, placed.shopOwnerId);
  }

  // Event layer: the per-order risk rules run now, at placement, not at the next
  // hourly scan. After commit and never throwing — a check must not block an order.
  if (created.length > 0) await checkRiskForUser(input.userId, "ORDER_PLACED");
  lap("done", true);

  return { orders: created, deduplicated: anyDeduplicated, ...(orderGroup ? { parentReference: orderGroup.reference } : {}) };
}

/**
 * Validates a B2B checkout's buying shop: the caller's role must allow B2B,
 * and the shop must be theirs (an admin may buy for any shop) and APPROVED.
 */
async function resolveBuyerShop(input: CheckoutInput): Promise<string> {
  if (!input.actorRole || !can(input.actorRole, PERMISSIONS.ORDER_PLACE_B2B)) {
    throw forbidden("Your account cannot place business orders.");
  }
  if (!input.buyerShopId) {
    throw validationFailed("Choose the shop this business order is for.");
  }
  const shop = await db.query.shops.findFirst({ where: eq(shops.id, input.buyerShopId) });
  if (!shop || (shop.ownerId !== input.userId && input.actorRole !== "ADMIN")) {
    throw forbidden("You can only place business orders for your own shop.");
  }
  if (shop.status !== "APPROVED" || shop.deletedAt) {
    throw conflict("Only an approved shop can place business orders.");
  }
  return shop.id;
}

/**
 * The shop's lines to order, from its lines under the cart's lock, in the
 * order the cart showed them. A line that could not be bought online when the
 * cart was read, and is unchanged since, is left out (it still leaves the cart
 * with the rest, as before). Every other line is ordered — one added or changed
 * since included, and refused like any line if it cannot be bought now.
 */
function cartLinesToOrder(read: CartLine[], inCart: LockedCartLine[]): LockedCartLine[] {
  const position = new Map(read.map((l, i) => [l.cartItemId, i]));
  const unorderable = new Set(read.filter((l) => !l.purchasable).map((l) => `${l.cartItemId}:${l.quantity}`));
  return inCart
    .filter((l) => !unorderable.has(`${l.id}:${l.quantity}`))
    .sort((a, b) => (position.get(a.id) ?? read.length) - (position.get(b.id) ?? read.length));
}

/** A delivered order must meet the shop's minimum order value; a pickup order is exempt. */
function assertMinimumOrder(
  shop: Pick<Shop, "name" | "deliveryAvailable" | "minOrderPaise">,
  subtotalPaise: number,
  delivered: boolean,
): void {
  if (delivered && shop.deliveryAvailable && subtotalPaise < shop.minOrderPaise) {
    throw validationFailed(
      `${shop.name} needs a minimum order of ₹${(shop.minOrderPaise / 100).toFixed(0)}; your items come to ₹${(subtotalPaise / 100).toFixed(0)}.`,
    );
  }
}

/* --------------------------------------------------------- transitions */

/**
 * What a status or fulfilment action answers with: the order's new state.
 * The row itself carries the customer's delivery address, ids and checkout
 * key, which the shop or operator acting on it never needs back.
 */
/**
 * TC-SPI-004 (N11): the rows of the order-confirmed e-mail — each line (name,
 * quantity, amount), the delivery fee, any discount and the total. Exported
 * for the online-payment confirmation (server/payments/order-payments.ts).
 */
export function orderConfirmedEmailRows(order: {
  lines: { name: string; unit: string; quantityMilli: number; lineTotalPaise: number }[];
  deliveryFeePaise: number;
  /** GST included in the prices (orders.tax_included_paise): shown under the total, never added to it. */
  taxIncludedPaise?: number | null;
  discountPaise: number;
  totalPaise: number;
  paymentMethod: string;
}): EmailDetailRow[] {
  return [
    ...order.lines.map((l) => ({ label: `${l.name} × ${formatQuantity(l.quantityMilli, l.unit)}`, value: formatPaise(l.lineTotalPaise) })),
    { label: "Delivery fee", value: order.deliveryFeePaise > 0 ? formatPaise(order.deliveryFeePaise) : "Free" },
    ...(order.discountPaise > 0 ? [{ label: "Discount", value: `−${formatPaise(order.discountPaise)}` }] : []),
    {
      label: order.paymentMethod === "COD" ? "Total (pay in cash on delivery)" : order.paymentMethod === "WALLET" ? "Total (paid from wallet)" : "Total",
      value: formatPaise(order.totalPaise),
    },
    // Only when every line's rate was known; the amount is already inside the prices above.
    ...(order.taxIncludedPaise != null && order.taxIncludedPaise > 0 ? [{ label: "Prices include GST", value: `incl. GST ${formatPaise(order.taxIncludedPaise)}` }] : []),
  ];
}

export function toOrderStatusView(order: Order): Pick<Order, "id" | "orderNumber" | "status"> {
  return { id: order.id, orderNumber: order.orderNumber, status: order.status };
}

export async function updateOrderStatus(
  orderId: string,
  newStatus: OrderStatus,
  actor: { id: string; role: UserRole },
  note?: string,
  client?: DbClient,
  /** Event layer: extra facts for the order event's notifications (e.g. the rider's name). */
  event?: Pick<OrderEventPayload, "riderUserId" | "riderName" | "shopRiderName" | "reason">,
): Promise<Order> {
  const run = async (tx: DbClient): Promise<Order> => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update");
    if (!order) throw notFound("Order");

    if (!canTransition(order.status, newStatus)) {
      throw invalidTransition(
        ORDER_STATUS_LABELS[order.status],
        ORDER_STATUS_LABELS[newStatus],
      );
    }
    // Suspended shops cannot take new orders or move orders under review.
    await assertShopMayProgress(tx, order, newStatus, actor);
    // OTP-confirmed delivery: while a rider holds the order, only the rider's
    // own flow (the customer's delivery code) or operations' confirmation
    // (markDelivered / confirmDeliveryByOperator, which mark the delivery
    // DELIVERED first) can complete it — not a plain status change.
    if (newStatus === "DELIVERED") {
      const [riderHolding] = await tx
        .select({ id: deliveryOrders.id })
        .from(deliveryOrders)
        .where(and(eq(deliveryOrders.orderId, orderId), inArray(deliveryOrders.status, ["ACCEPTED", "PICKED_UP"])));
      if (riderHolding) {
        throw conflict(
          "A rider is delivering this order. It is completed when the customer gives the rider their delivery code, or by operations.",
        );
      }
      // A reattempt after a failed GoKesari drop (FAILED → OUT_FOR_DELIVERY) has no rider
      // holding it, so the check above lets it through: with delivery codes required, only
      // operations may complete it, never a plain status change by the shop.
      if (!riderHolding && order.status === "OUT_FOR_DELIVERY" && actor.role !== "ADMIN" && actor.role !== "OPERATOR") {
        const [failedDrop] = await tx
          .select({ id: deliveryOrders.id })
          .from(deliveryOrders)
          .where(and(eq(deliveryOrders.orderId, orderId), eq(deliveryOrders.status, "FAILED")))
          .limit(1);
        if (failedDrop && (await getRule("deliveryOtp")).required) {
          throw conflict(
            "This is a second delivery attempt after a failed one. It is completed by operations once the customer confirms with their delivery code.",
          );
        }
      }
    }
    // Fulfilment options: pickup / own-delivery orders complete only with the customer's code.
    await assertFulfilmentAllowsStatus(tx, order, newStatus);
    // Shop wallet: a shop below its minimum balance cannot take on a new order
    // (CONFIRMED → ACCEPTED, or straight to PREPARING) until it recharges.
    if (order.status === "CONFIRMED" && (newStatus === "ACCEPTED" || newStatus === "PREPARING")) {
      await assertShopMayAcceptOrders(order.shopId, tx);
      await assertLegalDocsAllowOrders(order.shopId);
      // docs/seller-undertaking-2026-11: no NEW order until the owner accepts the fresh-goods undertaking (flag on).
      await assertSellerUndertakingAllowsOrders(order.shopId);
      // docs/identity-verification-2026-11: the owner's identity, after the grace period (which starts here if not yet).
      await assertShopIdentityAllowsOrders(order.shopId, { startGrace: true });
      // docs/seller-agreements-2026-11: no NEW order once the grace period to sign the shop's agreements has passed (flag on).
      await (await import("@/server/legal-agreements/requirements")).assertAgreementsAllowOrders(order.shopId);
    }

    const [updated] = await tx
      .update(orders)
      .set({
        status: newStatus,
        updatedAt: new Date(),
        ...(newStatus === "CANCELLED" ? { cancellationReason: note ?? null } : {}),
        ...(newStatus === "ACCEPTED" ? { acceptedAt: new Date() } : {}),
        ...(newStatus === "READY" ? { packedAt: order.packedAt ?? new Date() } : {}),
      })
      .where(eq(orders.id, orderId))
      .returning();

    await tx.insert(orderStatusHistory).values({
      orderId,
      previousStatus: order.status,
      newStatus,
      changedBy: actor.id,
      note: note ?? null,
    });

    // GS-030: a cash-on-delivery order becomes paid when it is delivered —
    // before the finance snapshot, which only covers paid orders.
    if (newStatus === "DELIVERED" && order.paymentMethod === "COD") {
      await recordCodCollection(order, actor.id, tx);
    }
    // Slice 6: snapshot the order's GMV / commission / shop payable the moment
    // it is delivered, in the same transaction (idempotent). Shop wallet: the
    // commission and delivery charge are debited from the shop's wallet here
    // too — completion and charge commit together, once per order.
    let walletCharge: OrderWalletCharge | null = null;
    if (newStatus === "DELIVERED") {
      await recordOrderFinancials(orderId, tx);
      walletCharge = await chargeShopWalletForDeliveredOrder(orderId, actor, tx);
      // F11: a referred customer's first delivered order rewards both sides.
      // Under a savepoint, so a problem here can never block the delivery.
      await tx
        .transaction((sp) => rewardReferralOnDelivery(orderId, sp))
        .catch((error) => {
          console.error("[referrals] reward check failed for order", orderId, error);
        });
      // docs/dealer-programme TIERED: the shop's TRADING milestone (N delivered orders within D days of
      // activation) pays part 2 and the overrides; shop-refers-shop rewards the referring shop once the
      // referred one has its first delivery. Savepoints, so a problem here can never block the delivery.
      for (const [label, hook] of [
        ["dealer trading", checkTradingOnDelivery],
        ["shop referral", rewardShopReferralOnDelivery],
      ] as const) {
        await tx
          .transaction((sp) => hook(orderId, sp))
          .catch((error) => {
            console.error(`[${label}] check failed for order`, orderId, error);
          });
      }
      // NEW-007: the shop's invoice is issued at delivery (rule invoicing).
      // Its own savepoint, so a problem here never blocks the delivery.
      // Module 2: also sent to the shop's accounting software / e-invoiced.
      await onOrderDelivered(orderId, order.shopId, tx).catch((error) => {
        console.error("[invoices] issue failed for order", orderId, error);
      });
    }
    // Phase 2: invite the customer to rate the shop and rider (GS-059/060).
    if (newStatus === "DELIVERED") {
      await notify(
        {
          userId: order.userId,
          type: NOTIFICATION_TYPES.RATING_REQUESTED,
          title: "How was your order?",
          body: `Rate order ${order.orderNumber} — your rating helps other customers and the shop.`,
          actionUrl: "/orders",
          dedupeKey: `rating-requested:${orderId}`,
        },
        tx,
      );
    }

    // batch-2026-10 WS-E (rule invoiceDelivery): an invoiced order that ends
    // refunded gets a credit note for whatever its refunds did not credit.
    // Own savepoint inside; a problem here never blocks the status change.
    if (newStatus === "REFUNDED") {
      const { creditNoteOnOrderReversal } = await import("@/server/invoicing/delivery");
      await creditNoteOnOrderReversal(orderId, actor.id, tx).catch((error) =>
        console.error("[credit-notes] reversal note failed for order", orderId, error),
      );
    }

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.ORDER_STATUS_CHANGED,
        entityType: "order",
        entityId: orderId,
        previousValue: { status: order.status },
        newValue: { status: newStatus, note },
      },
      tx,
    );

    // Event layer: every order status change is one event — checked against
    // the order state machine, logged in domain_events, and the customer and
    // shop told now (catalog.ts decides who hears what). Covers a direct
    // shop/operator change and the rider flow in delivery-assignment.ts alike,
    // since both come through this function (DEF-02).
    const [shop] = await tx
      .select({ ownerId: shops.ownerId, name: shops.name })
      .from(shops)
      .where(eq(shops.id, order.shopId));
    await emitEvent(
      {
        type: orderEventFor(newStatus),
        subjectId: orderId,
        orderId,
        transition: { from: order.status, to: newStatus },
        actor,
        payload: {
          orderId,
          orderNumber: order.orderNumber,
          buyerId: order.userId,
          shopOwnerId: shop?.ownerId ?? null,
          shopName: shop?.name ?? "the shop",
          reassigned: newStatus === "READY" && order.status === "ASSIGNED",
          reason: note ?? null,
          walletCharge,
          ...event,
        },
      },
      tx,
    );

    // Gig worker flow (feature 11): a confirmed delivery completes the order in the same
    // transaction; the confirmations are queued and sent once it commits.
    if (newStatus === "DELIVERED") {
      const completed = await completeDeliveredOrder(tx, updated, shop ?? null);
      if (completed) return completed;
    }

    return updated;
  };
  return client ? run(client) : db.transaction(run);
}

/**
 * Marks a delivered order Completed (`completed_at`; the status stays
 * DELIVERED) and tells the customer and the shop, in the app and — per rule
 * orderCompletion — by push and SMS. Once per order. Null when the rule is
 * off or the order was already completed.
 */
async function completeDeliveredOrder(
  tx: DbClient,
  order: Order,
  shop: { ownerId: string; name: string } | null,
): Promise<Order | null> {
  const rule = await getRule("orderCompletion");
  if (!rule.enabled) return null;
  const [completed] = await tx
    .update(orders)
    .set({ completedAt: new Date() })
    .where(and(eq(orders.id, order.id), eq(orders.status, "DELIVERED"), isNull(orders.completedAt)))
    .returning();
  if (!completed) return null;
  const completionChannels: ("PUSH" | "SMS")[] = [...(rule.push ? (["PUSH"] as const) : []), ...(rule.sms ? (["SMS"] as const) : [])];
  await emitEvent(
    {
      type: "order.completed",
      subjectId: order.id,
      orderId: order.id,
      actor: { id: null, role: null },
      payload: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        buyerId: order.userId,
        shopOwnerId: shop?.ownerId ?? null,
        shopName: shop?.name ?? "the shop",
        completionChannels,
      },
      idempotencyKey: `order-completed:${order.id}`,
    },
    tx,
  );
  return completed;
}

export interface CancelOrderOptions {
  /**
   * NEW-007: cancel only if the order is still in this status (checked under
   * the row lock) — the acceptance-timeout sweep uses it so a shop accepting
   * at the same moment always wins.
   */
  onlyIfStatus?: OrderStatus;
  /**
   * True when the actor is the customer cancelling their OWN order through
   * self-service (as opposed to a shop/operator acting with privilege).
   * Governs D10, the resolved cancellation policy — see
   * docs/gokesari-audit/GOKESARI_AUDIT_FINDINGS.md DEF-08:
   *
   *   CONFIRMED            -> self-cancel allowed, full refund
   *   PREPARING / READY    -> self-cancel BLOCKED (shop/operator only)
   *   OUT_FOR_DELIVERY     -> self-cancel allowed again, GOODS-ONLY refund
   *                           (delivery fee kept); rider still paid
   *
   * Extension for the statuses added in Slice 3/4 (same reasoning, pending
   * the user's confirmation): ACCEPTED and ASSIGNED behave like PREPARING /
   * READY (blocked); PICKED_UP behaves like OUT_FOR_DELIVERY (goods only);
   * FAILED / RETURNED / DISPUTED are handled by the shop or an operator.
   *
   * Shop/operator-initiated cancellation (this option false or omitted) is
   * unrestricted and always a full refund at every status, exactly as
   * before this option existed.
   */
  selfService?: boolean;
  /**
   * batch-2026-10 WS-C (F6.2.3): where the customer chose to have the refund
   * go. Omitted = the original wallet refund, unchanged (unless the order was
   * paid online or is cancelled after packing — see aftercare/refunds.ts).
   */
  refundMethod?: "WALLET" | "ORIGINAL";
  /** batch-2026-10 WS-C: the refund the customer was shown; refused if it changed. */
  expectedRefundPaise?: number;
}

/**
 * Cancels an order and refunds the wallet when it had already been paid.
 * The refund is idempotent on the order id, so a repeated cancel cannot pay out
 * twice (§48). Also restores the stock checkout() consumed (DEF-01) and, if a
 * delivery was already in progress, cancels that assignment and settles the
 * rider's earnings per D10 (DEF-08) — see CancelOrderOptions above.
 */
export async function cancelOrder(
  orderId: string,
  /** null = the system (e.g. the shop-acceptance timeout), recorded without a user. */
  actor: { id: string; role: UserRole } | null,
  reason: string,
  options: CancelOrderOptions = {},
): Promise<Order> {
  const result = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update");
    if (!order) throw notFound("Order");

    if (options.onlyIfStatus && order.status !== options.onlyIfStatus) {
      throw conflict(`This order is now ${ORDER_STATUS_LABELS[order.status].toLowerCase()} and was not cancelled.`);
    }
    if (!canTransition(order.status, "CANCELLED")) {
      throw invalidTransition(ORDER_STATUS_LABELS[order.status], "Cancelled");
    }
    // batch-2026-10 WS-A: an online-paid order — refused while a payment attempt is open;
    // a failed / expired attempt has already put the stock back.
    const onlinePolicy =
      order.paymentMethod === "ONLINE"
        ? await (await import("@/server/payments/order-payments")).onlineCancelPolicy(order, tx)
        : null;

    // D10: a customer cancelling their own order is blocked while the shop is
    // actively assembling it — there is no clean undo for picked/packed work,
    // so only the shop or an operator may cancel from here. Does not apply to
    // a shop/operator-privileged cancel, which stays unrestricted.
    // Rule `cancellation.customerMayCancelUntil` = PREPARING opens ACCEPTED and
    // PREPARING (before packing) to the customer too, with the same full refund.
    const beforePacking = SELF_CANCEL_BEFORE_PACKING.includes(order.status);
    // docs/onboarding-v2-2026-11: an order still waiting for the delivery location the customer gives after payment
    // (only ever set with the flag on) can always be cancelled by its customer for a full refund — whatever the
    // shop has done — since without a location it can never be delivered. NULL on every other order: unchanged.
    const addressPending = order.addressPendingSince != null;
    const { customerMayCancelUntil } = await cancellationRule(); // docs/flows-v3/wave2.md (flag flow_f16)
    const customerCancelBeforePacking =
      Boolean(options.selfService) && beforePacking && customerMayCancelUntil === "PREPARING";
    // batch-2026-10 WS-C (F6.1.3): with rule afterPackingCancellation on, the
    // customer may also cancel a packed order (READY / ASSIGNED) for a fee.
    // Off (the default): exactly the original D10 block below.
    const customerCancelAfterPacking =
      Boolean(options.selfService) && !addressPending && (await afterPackingCancellationOpen(order.status));
    // TC-ORD-008: the one D10 rule (lib/order-cancellation.ts) that My Orders
    // and the cancellation quote read too.
    const block = options.selfService && !addressPending
      ? selfCancelBlock(order.status, {
          customerMayCancelUntil,
          afterPackingEnabled: (await afterPackingCancellationRule()).enabled,
        })
      : null;
    if (block === "BEING_PREPARED" || block === "CONTACT_SUPPORT") throw conflict(SELF_CANCEL_MESSAGES[block]);

    const wasPaid = PAID_STATUSES.includes(order.status) && order.paidAt != null;
    // D10: self-cancelling a dispatched order refunds the goods only — the
    // shop and rider have already done the work of picking, packing and
    // dispatching it, so the delivery fee is kept. Every other case (any
    // shop/operator cancel, or a self-cancel before dispatch) still refunds
    // the full total, unchanged from before.
    const goodsOnlyRefund =
      Boolean(options.selfService) &&
      (order.status === "OUT_FOR_DELIVERY" || order.status === "PICKED_UP");

    // The status change and the reads below go out together (one round trip):
    // none needs another's result.
    const [[updated], , items, [activeDelivery], [shopRow]] = await together([
      tx
        .update(orders)
        .set({
          status: "CANCELLED",
          cancellationReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId))
        .returning(),
      tx.insert(orderStatusHistory).values({
        orderId,
        previousStatus: order.status,
        newStatus: "CANCELLED",
        changedBy: actor?.id ?? null,
        note: reason,
      }),
      tx
        .select({
          shopProductId: orderItems.shopProductId,
          quantityMilli: orderItems.quantityMilli,
          fulfilmentStatus: orderItems.fulfilmentStatus,
          substituteShopProductId: orderItems.substituteShopProductId,
          substituteQuantityMilli: orderItems.substituteQuantityMilli,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId)),
      tx
        .select()
        .from(deliveryOrders)
        .where(and(eq(deliveryOrders.orderId, orderId), inArray(deliveryOrders.status, ACTIVE_DELIVERY_ORDER_STATUSES))),
      tx.select({ ownerId: shops.ownerId, name: shops.name }).from(shops).where(eq(shops.id, order.shopId)),
    ]);

    // DEF-01: every cancellation restores the stock checkout() consumed —
    // previously nothing did, so a cancelled order permanently lost the unit.
    // Restocked regardless of payment status or who cancelled: checkout()
    // consumes stock unconditionally when the order is created, so its
    // reversal is unconditional too. quantityMilli / unitSizeMilli recovers
    // the sellable units restockOnline expects (it was computed the other way
    // around at checkout: quantityMilli = quantity * unitSizeMilli) — whole for
    // packaged goods, exactly for loose ones (D-95).
    //
    // Slice 3: a REMOVED line is not restocked (the shop reported it
    // unavailable, so there is nothing to put back), and a SUBSTITUTED line
    // restocks the substitute that was actually taken from stock.
    const restockLines = items
      .filter((i) => i.fulfilmentStatus !== "REMOVED")
      .map((i) =>
        i.fulfilmentStatus === "SUBSTITUTED" && i.substituteShopProductId && i.substituteQuantityMilli
          ? { shopProductId: i.substituteShopProductId, quantityMilli: i.substituteQuantityMilli }
          : { shopProductId: i.shopProductId, quantityMilli: i.quantityMilli },
      );
    const unitSizes =
      restockLines.length > 0
        ? await tx
            .select({ id: shopProducts.id, unitSizeMilli: products.unitSizeMilli, kind: products.kind, trackInventory: shopProducts.trackInventory })
            .from(shopProducts)
            .innerJoin(products, eq(shopProducts.productId, products.id))
            .where(inArray(shopProducts.id, restockLines.map((l) => l.shopProductId)))
        : [];
    const productById = new Map(unitSizes.map((u) => [u.id, u]));
    const lines = restockLines.map((l) => ({
      ...l,
      unitSizeMilli: productById.get(l.shopProductId)?.unitSizeMilli ?? 1000,
      kind: productById.get(l.shopProductId)?.kind ?? ("PACKAGED" as const),
    }));
    // D-172: a listing that does not track stock was never taken from stock, so nothing goes back.
    for (const line of onlinePolicy?.stockAlreadyReleased ? [] : lines.filter((l) => productById.get(l.shopProductId)?.trackInventory !== false)) {
      const quantityUnits = milliToStockUnits(line.quantityMilli, line.unitSizeMilli, line.kind);
      if (quantityUnits > 0) {
        await restockOnline(
          line.shopProductId,
          quantityUnits,
          `Order ${order.orderNumber} cancelled`,
          actor?.id ?? null,
          tx,
        );
      }
    }

    // DEF-08/DEF-04: an in-progress delivery is explicitly cancelled here —
    // previously nothing touched delivery_orders on an order cancel, so the
    // rider's assignment was orphaned (stuck "busy" forever, and their
    // eventual markDelivered would throw, unpaid). The rider still earns for
    // a trip they already picked up, per D10 — creditDeliveryEarnings now
    // allows a CANCELLED-after-pickup assignment as well as a DELIVERED one.
    let cancelledRiderUserId: string | null = null;
    if (activeDelivery) {
      const wasPickedUp = activeDelivery.pickedUpAt != null;
      const [rider] = await tx
        .select({ userId: deliveryPartners.userId })
        .from(deliveryPartners)
        .where(eq(deliveryPartners.id, activeDelivery.deliveryPartnerId));
      cancelledRiderUserId = rider?.userId ?? null;
      await tx
        .update(deliveryOrders)
        .set({
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: `Order cancelled: ${reason}`,
          // The customer's delivery code dies with the delivery.
          deliveryOtpHash: null,
          deliveryOtp: null,
          updatedAt: new Date(),
        })
        .where(eq(deliveryOrders.id, activeDelivery.id));
      if (wasPickedUp) {
        await creditDeliveryEarnings(activeDelivery.id, tx);
      }
    }
    // TC-DSP-011: the rider search ends with the order (it stayed SEARCHING before).
    // Imported lazily: delivery-assignment.ts imports this module.
    const { closeRiderSearchForCancelledOrder } = await import("./delivery-assignment");

    // Event layer: the cancellation as one event. The customer hears when
    // someone else cancelled (DEF-02); the shop when support did, or the
    // customer after the shop had started (D6); a rider who had the order is
    // told to stop. A customer cancelling their own order is not told about it.
    //
    // batch-2026-10 WS-C (F6.1.3 / F6.2.3): an after-packing cancel, a
    // customer's refund choice, or an order paid online is refunded through
    // the aftercare path (itemised deductions, wallet or original method,
    // refund timeline). Every other cancellation continues below, unchanged.
    // The rider search, the event and the refund plan do not depend on each
    // other: they go out together.
    const [, , aftercare] = await together([
      closeRiderSearchForCancelledOrder(orderId, tx),
      emitEvent(
        {
          type: "order.cancelled",
          subjectId: orderId,
          orderId,
          transition: { from: order.status, to: "CANCELLED" },
          actor: actor ?? { id: null, role: null },
          payload: {
            orderId,
            orderNumber: order.orderNumber,
            buyerId: order.userId,
            shopOwnerId: shopRow?.ownerId ?? null,
            shopName: shopRow?.name ?? "the shop",
            riderUserId: cancelledRiderUserId,
            reason,
            cancelledBy: !actor
              ? "SYSTEM"
              : actor.id === order.userId
                ? "CUSTOMER"
                : actor.role === "OPERATOR" || actor.role === "ADMIN"
                  ? "SUPPORT"
                  : "SHOP",
            beforePacking: customerCancelBeforePacking,
            // docs/onboarding-v2-2026-11: the shop already has the order, so it is told of any cancel.
            ...(addressPending ? { addressPending: true } : {}),
          },
        },
        tx,
      ),
      planCancellationRefund(tx, order, {
        selfService: Boolean(options.selfService),
        afterPacking: customerCancelAfterPacking,
        refundMethod: options.refundMethod,
        expectedRefundPaise: options.expectedRefundPaise,
      }),
    ]);
    if (aftercare) {
      const status = await executeCancellationRefund(tx, order, aftercare, { actor, reason });
      return { ...updated, status };
    }

    // Removed / cheaper-substituted lines were already refunded and deducted
    // from totalPaise/subtotalPaise, so these always reflect what is still held.
    const refundAmountPaise = goodsOnlyRefund ? order.subtotalPaise : order.totalPaise;
    // batch-2026-10 WS-A: paid online → refund to the original method (not the wallet).
    if (onlinePolicy && wasPaid && refundAmountPaise > 0) {
      const { refundCancelledOnlineOrder } = await import("@/server/payments/order-payments");
      if (await refundCancelledOnlineOrder(order, refundAmountPaise, goodsOnlyRefund, actor, tx)) {
        return { ...updated, status: "REFUND_PENDING" as OrderStatus };
      }
    }
    if (wasPaid && refundAmountPaise > 0) {
      // Preserves the original customer-funded / promotional split (§29) —
      // does not simply credit a lump customer-funded sum, which would
      // silently convert any promotional credit the order used into real,
      // withdrawable-feeling money. A goods-only refund restores the same
      // proportion of the promotional split as the amount being refunded.
      await refundOriginalDebit(
        {
          userId: order.userId,
          referenceType: "orderId",
          referenceId: order.id,
          idempotencyKey: `refund:order:${order.id}`,
          description: goodsOnlyRefund
            ? `Goods refund for cancelled order ${order.orderNumber} (delivery fee retained — order was already dispatched)`
            : `Refund for cancelled order ${order.orderNumber}`,
          createdBy: actor?.id ?? null,
          amountPaise: refundAmountPaise,
        },
        tx,
      );
      // D10: the delivery fee that was NOT refunded is platform revenue.
      if (goodsOnlyRefund) await postRetainedDeliveryFee(order, tx);
      // REFUNDED is the closest existing status for a goods-only refund too —
      // there is no PARTIALLY_REFUNDED state yet (tracked under decision D8
      // in the roadmap). cancellationReason above already records that the
      // delivery fee was retained.
      await tx
        .update(orders)
        .set({ status: "REFUNDED", updatedAt: new Date() })
        .where(eq(orders.id, orderId));
      await tx.insert(orderStatusHistory).values({
        orderId,
        previousStatus: "CANCELLED",
        newStatus: "REFUNDED",
        changedBy: actor?.id ?? null,
        note: goodsOnlyRefund ? "Wallet refunded (goods only; delivery fee retained)" : "Wallet refunded",
      });
      await recordOrderStatusEvent(tx, orderId, "CANCELLED", "REFUNDED", actor, goodsOnlyRefund ? "Wallet refunded (goods only)" : "Wallet refunded");
      return { ...updated, status: "REFUNDED" as OrderStatus };
    }

    return updated;
  });
  // docs/hdms-2026-11: a delivery partner booked for the order is cancelled with the partner once the
  // cancellation has committed (an outside call never runs inside the transaction). Never throws.
  {
    const { cancelLiveBookingForCancelledOrder } = await import("@/server/delivery/bookings");
    const order = result as { userId?: string };
    await cancelLiveBookingForCancelledOrder(
      orderId,
      !actor ? "SYSTEM" : actor.id === order.userId ? "CUSTOMER" : actor.role === "ADMIN" || actor.role === "OPERATOR" ? "ADMIN" : "SHOP",
      reason,
    );
  }
  // Batch integration (WS-A × WS-C): a refund to the original payment method is
  // sent to the gateway as soon as the cancellation has committed, whoever
  // cancelled (shop, operator or customer). Idempotent; the payments-reconcile
  // job and the aftercare sweep retry it if this attempt fails.
  if (result.status === "REFUND_PENDING") {
    const { sendRequestedOriginalRefunds } = await import("@/server/aftercare/refunds");
    await sendRequestedOriginalRefunds(orderId).catch((error) =>
      console.error("[refunds] immediate send failed for order", orderId, error),
    );
  }
  // docs/flows-v3/wave2.md (flag flow_f20): one part of a multi-shop checkout cancelled by the shop, support or the
  // system — the customer is offered to cancel the rest. After commit; never throws; nothing while the flag is off.
  if (result.orderGroupId) {
    const { notifyGroupPartCancelled } = await import("@/server/flows/f20-multishop");
    await notifyGroupPartCancelled(orderId, actor?.id === result.userId);
  }
  return result;
}

/* ---------------------------------------------------------- retrieval */

export interface OrderDetail extends Order {
  items: {
    id: string;
    shopProductId: string;
    productNameSnapshot: string;
    unitSnapshot: string;
    unitPricePaise: number;
    quantityMilli: number;
    lineTotalPaise: number;
    /** D-91: the product's MRP when it was sold; null when it had none. */
    mrpPaise: number | null;
    fulfilmentStatus: OrderItemFulfilment;
    substituteNameSnapshot: string | null;
    substituteUnitSnapshot: string | null;
    substituteQuantityMilli: number | null;
    substituteLineTotalPaise: number | null;
    fulfilmentNote: string | null;
  }[];
  shopName: string;
  shopSlug: string;
}

export async function getOrder(orderId: string): Promise<OrderDetail | undefined> {
  const [row] = await db
    .select({ order: orders, shopName: shops.name, shopSlug: shops.slug })
    .from(orders)
    .innerJoin(shops, eq(orders.shopId, shops.id))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!row) return undefined;

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));

  return {
    ...row.order,
    shopName: row.shopName,
    shopSlug: row.shopSlug,
    items,
  };
}

/** C3: placed directly and not yet delivered, cancelled or refunded. */
const OPEN_ORDER_STATUSES: readonly OrderStatus[] = [
  "CONFIRMED",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "ASSIGNED",
  "PICKED_UP",
  "OUT_FOR_DELIVERY",
];

export interface OpenOrderForCheckout {
  id: string;
  orderNumber: string;
  shopId: string;
  shopName: string;
  orderType: OrderType;
  status: OrderStatus;
  statusLabel: string;
  totalPaise: number;
  createdAt: Date;
  /** The customer may cancel it themselves now (D10 + rule cancellation); otherwise they contact the shop. */
  customerMayCancel: boolean;
}

/**
 * C3 (rule openOrderCheck): the customer's open orders to show before they
 * pay for a new one. Empty when the rule is off. Subscription orders are left
 * out — they recur by design.
 */
export async function listOpenOrdersForCheckout(
  userId: string,
  cartShopIds: readonly string[],
): Promise<OpenOrderForCheckout[]> {
  const rule = await getRule("openOrderCheck");
  if (!rule.enabled) return [];
  if (rule.scope === "SAME_SHOP" && cartShopIds.length === 0) return [];
  // TC-ORD-008: the same D10 rule as cancelOrder (lib/order-cancellation.ts).
  const cancellable = customerCancellableStatuses({
    customerMayCancelUntil: (await cancellationRule()).customerMayCancelUntil,
    afterPackingEnabled: (await afterPackingCancellationRule()).enabled,
  });
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      shopId: orders.shopId,
      shopName: shops.name,
      orderType: orders.orderType,
      status: orders.status,
      totalPaise: orders.totalPaise,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .innerJoin(shops, eq(orders.shopId, shops.id))
    .where(
      and(
        eq(orders.userId, userId),
        eq(orders.source, "DIRECT"),
        inArray(orders.status, [...OPEN_ORDER_STATUSES]),
        ...(rule.scope === "SAME_SHOP" ? [inArray(orders.shopId, [...cartShopIds])] : []),
      ),
    )
    .orderBy(desc(orders.createdAt))
    .limit(10);
  return rows.map((r) => ({
    ...r,
    statusLabel: ORDER_STATUS_LABELS[r.status],
    customerMayCancel: cancellable.includes(r.status),
  }));
}

export async function listOrdersForUser(
  userId: string,
  options: { limit?: number; offset?: number; orderType?: OrderType } = {},
): Promise<OrderDetail[]> {
  const rows = await db
    .select({ order: orders, shopName: shops.name, shopSlug: shops.slug })
    .from(orders)
    .innerJoin(shops, eq(orders.shopId, shops.id))
    .where(
      options.orderType
        ? and(eq(orders.userId, userId), eq(orders.orderType, options.orderType))
        : eq(orders.userId, userId),
    )
    .orderBy(desc(orders.createdAt))
    .limit(Math.min(options.limit ?? 25, 100))
    .offset(options.offset ?? 0);

  return attachItems(rows);
}

export async function listOrdersForShop(
  shopId: string,
  options: {
    status?: OrderStatus;
    source?: "DIRECT" | "SUBSCRIPTION";
    limit?: number;
  } = {},
): Promise<OrderDetail[]> {
  const rows = await db
    .select({ order: orders, shopName: shops.name, shopSlug: shops.slug })
    .from(orders)
    .innerJoin(shops, eq(orders.shopId, shops.id))
    .where(
      and(
        eq(orders.shopId, shopId),
        options.status ? eq(orders.status, options.status) : undefined,
        options.source ? eq(orders.source, options.source) : undefined,
      ),
    )
    .orderBy(desc(orders.createdAt))
    .limit(Math.min(options.limit ?? 50, 200));

  return attachItems(rows);
}

/**
 * Owner 25-Dec-2026 (reprint any order): the shop's orders whose number contains `query` (letters and digits only,
 * upper case, as normaliseOrderQuery gives it), searched over the shop's whole history, not only the latest 100
 * the order board loads. Newest first, at most `limit`.
 */
export async function searchShopOrdersByNumber(shopId: string, query: string, limit = 20): Promise<OrderDetail[]> {
  const q = query.replace(/[^0-9A-Z]/g, "");
  if (!q) return [];
  const rows = await db
    .select({ order: orders, shopName: shops.name, shopSlug: shops.slug })
    .from(orders)
    .innerJoin(shops, eq(orders.shopId, shops.id))
    .where(and(eq(orders.shopId, shopId), sql`upper(regexp_replace(${orders.orderNumber}, '[^0-9A-Za-z]', '', 'g')) like ${`%${q}%`}`))
    .orderBy(desc(orders.createdAt))
    .limit(Math.min(Math.max(limit, 1), 50));
  return attachItems(rows);
}

async function attachItems(
  rows: { order: Order; shopName: string; shopSlug: string }[],
): Promise<OrderDetail[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.order.id);
  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, ids));

  const byOrder = new Map<string, typeof items>();
  for (const item of items) {
    const list = byOrder.get(item.orderId) ?? [];
    list.push(item);
    byOrder.set(item.orderId, list);
  }

  return rows.map((r) => ({
    ...r.order,
    shopName: r.shopName,
    shopSlug: r.shopSlug,
    items: byOrder.get(r.order.id) ?? [],
  }));
}

/* ------------------------------------------------------------ helpers */

/**
 * Finds orders already placed under a checkout request id.
 *
 * Wallet transaction keys are `checkout:<userId>:<requestId>:<shopId>`, so a
 * prefix match recovers every per-shop order belonging to one attempt.
 */
async function findOrdersForRequest(
  userId: string,
  requestId: string,
): Promise<Order[]> {
  const prefix = `checkout:${userId}:${requestId}:`;
  const priorTxns = await db
    .select({ orderId: walletTransactions.orderId })
    .from(walletTransactions)
    .where(like(walletTransactions.idempotencyKey, `${prefix}%`));
  // COD orders have no wallet debit — they are found by their checkout key.
  const keyed = await db
    .select({ id: orders.id })
    .from(orders)
    .where(like(orders.checkoutKey, `${prefix}%`));

  const orderIds = [
    ...new Set([
      ...priorTxns.map((t) => t.orderId).filter((id): id is string => id !== null),
      ...keyed.map((o) => o.id),
    ]),
  ];
  if (orderIds.length === 0) return [];

  return db.select().from(orders).where(inArray(orders.id, orderIds));
}

/** Human-readable, collision-resistant. The unique index is the real guard. */
export function generateOrderNumber(now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  const random = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `DB-${stamp}-${random}`;
}

/**
 * Re-checks a requested delivery window against live feasibility at the
 * moment of payment — never trusts the client's earlier selection outright,
 * since a rider may have gone offline between browsing and paying. Falls
 * back to the best still-feasible window rather than failing checkout over
 * a transient rider-availability gap.
 */
async function resolvePromisedWindow(
  shopId: string,
  requested: DeliveryWindow,
): Promise<{ deliveryWindow: DeliveryWindow | null; promisedByAt: Date | null; feasibility: DeliveryWindowFeasibility }> {
  const feasibility = await getFeasibleDeliveryWindows(shopId);
  const actual: DeliveryWindow | null = feasibility[requested]
    ? requested
    : feasibility.EXPRESS_30
      ? "EXPRESS_30"
      : feasibility.STANDARD_60
        ? "STANDARD_60"
        : feasibility.SCHEDULED
          ? "SCHEDULED"
          : null;

  if (!actual || actual === "SCHEDULED") {
    return { deliveryWindow: actual, promisedByAt: null, feasibility };
  }
  const minutes = DELIVERY_WINDOW_MINUTES[actual];
  return { deliveryWindow: actual, promisedByAt: new Date(Date.now() + minutes * 60_000), feasibility };
}

const WINDOW_PREFERENCE: DeliveryWindow[] = ["EXPRESS_30", "STANDARD_60", "SCHEDULED"];

async function shopDelivers(shopId: string): Promise<boolean> {
  const [row] = await db.select({ deliveryAvailable: shops.deliveryAvailable }).from(shops).where(eq(shops.id, shopId));
  return row?.deliveryAvailable ?? false;
}

async function loadAddressSnapshot(
  userId: string,
  addressId: string,
): Promise<{
  line1: string;
  line2?: string | null;
  area?: string | null;
  city: string;
  pincode: string;
  latitude?: string | null;
  longitude?: string | null;
  landmark?: string | null;
  deliveryInstructions?: string | null;
  societyId?: string | null;
} | null> {
  // A deleted address cannot be delivered to (TC-FLD-025).
  const address = await db.query.addresses.findFirst({
    where: and(eq(addresses.id, addressId), eq(addresses.userId, userId), isNull(addresses.deletedAt)),
  });
  if (!address) throw notFound("Address");
  return {
    line1: address.line1,
    line2: address.line2,
    area: address.area,
    city: address.city,
    pincode: address.pincode,
    latitude: address.latitude,
    longitude: address.longitude,
    landmark: address.landmark,
    deliveryInstructions: address.deliveryInstructions,
    societyId: address.societyId,
  };
}

/** Categorised product mix for a shop's order — used by the shop dashboard. */
export async function orderDepartments(orderId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ department: productCategories.department })
    .from(orderItems)
    .innerJoin(shopProducts, eq(orderItems.shopProductId, shopProducts.id))
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(eq(orderItems.orderId, orderId));
  return rows.map((r) => r.department);
}

export interface MonitoredOrder {
  id: string;
  orderNumber: string;
  shopName: string;
  customerName: string | null;
  status: OrderStatus;
  totalPaise: number;
  createdAt: Date;
  riderName: string | null;
  deliveryStatus: string | null;
  /** GA-005: set when the rider carries this order in a batched trip. */
  tripId?: string | null;
  /** NEW-007: links for a delivered order. */
  invoiceUrl?: string | null;
  proofPhotoUrl?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A filter day (YYYY-MM-DD), or undefined for a missing or impossible date. */
function parseDay(value: string | undefined): IsoDate | undefined {
  return value && isCalendarDate(value) ? value : undefined;
}

/**
 * TC-ADM-004: the instant a business day starts in APP_TIMEZONE (IST), as
 * analytics.ts bounds its windows — `new Date("2026-10-24")` is UTC midnight,
 * so an order placed at 01:30 IST was listed under the day before.
 */
function businessDayStart(day: IsoDate): SQL {
  return sql`((${day})::date::timestamp at time zone ${getEnv().APP_TIMEZONE})`;
}

/** Staff order-monitoring list. Filters come from the URL, so bad values are ignored rather than thrown. */
export async function listOrdersForMonitoring(filters: {
  status?: string;
  shopId?: string;
  dateFrom?: string;
  dateTo?: string;
  /** QA D-141: rows to skip and to return (default: the first 100). */
  offset?: number;
  limit?: number;
}): Promise<MonitoredOrder[]> {
  const conditions = [];

  if (filters.status && filters.status in ORDER_STATUS_LABELS) {
    conditions.push(eq(orders.status, filters.status as OrderStatus));
  }
  if (filters.shopId && UUID_RE.test(filters.shopId)) {
    conditions.push(eq(orders.shopId, filters.shopId));
  }
  // Whole business days: from the start of dateFrom to the start of the day after dateTo.
  const dateFrom = parseDay(filters.dateFrom);
  if (dateFrom) conditions.push(sql`${orders.createdAt} >= ${businessDayStart(dateFrom)}`);
  const dateTo = parseDay(filters.dateTo);
  if (dateTo) conditions.push(sql`${orders.createdAt} < ${businessDayStart(addDays(dateTo, 1))}`);

  const riderUser = alias(users, "rider_user");

  return db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      shopName: shops.name,
      customerName: users.name,
      status: orders.status,
      totalPaise: orders.totalPaise,
      createdAt: orders.createdAt,
      riderName: riderUser.name,
      deliveryStatus: deliveryOrders.status,
      tripId: deliveryOrders.tripId,
    })
    .from(orders)
    .innerJoin(shops, eq(orders.shopId, shops.id))
    .innerJoin(users, eq(orders.userId, users.id))
    // Only the live assignment — rejected/cancelled offers would duplicate rows.
    .leftJoin(
      deliveryOrders,
      and(
        eq(deliveryOrders.orderId, orders.id),
        inArray(deliveryOrders.status, ["OFFERED", "ACCEPTED", "PICKED_UP", "DELIVERED", "FAILED"]),
      ),
    )
    .leftJoin(deliveryPartners, eq(deliveryOrders.deliveryPartnerId, deliveryPartners.id))
    .leftJoin(riderUser, eq(deliveryPartners.userId, riderUser.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(Math.min(Math.max(Math.floor(filters.limit ?? 100), 1), 500))
    .offset(Math.max(Math.floor(filters.offset ?? 0), 0));
}

export function orderStatusOptions(): Array<{ value: string; label: string }> {
  return Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => ({ value, label }));
}

export async function listShopOptions(): Promise<Array<{ id: string; name: string }>> {
  return db.select({ id: shops.id, name: shops.name }).from(shops).orderBy(shops.name).limit(500);
}
