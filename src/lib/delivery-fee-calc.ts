/**
 * Delivery groups + shop share + platform fee — the pure money rules (docs/delivery-groups-2026-12).
 * No database, no clock except what is passed in, so every rule is unit-tested.
 * All amounts are paise (integers). Times are instants; show them in IST.
 *
 * Customer pays:  items + delivery fee (by the order's value and the trip's cost, see feeSlab; 0 on pickup)
 *                 + platform fee (₹5 flat on every order — owner 23-Dec-2026; a % of the items only if the rule sets one)
 *                 + tax on top (0 today: prices include GST).
 * Shop also pays: commission on the items (its "platform charge", 2% by default) + its share of the trip; never shown
 *                 to the customer.
 * Shop pays (GoKesari delivery only): share = max(0, actual delivery cost − customer delivery fee), at most its cap
 *   (slab SHARED, owner 23-Dec-2026: up to 5% of the items for grocery, 15% for food).
 *   actual < fee  → the difference is GoKesari's delivery margin (ledgered).
 * GST on delivery (owner 17-Dec-2026, when recovered): the GST GoKesari owes on the customer's fee counts as a cost of
 *   the trip, so the shop pays max(0, actual + GST − fee). On a small order the customer's price already includes it.
 * Commission is on ITEM value only. The platform fee is GoKesari revenue, never shared.
 */

export type FulfilmentChoice = "PICKUP" | "SHOP_DELIVERY" | "GOKESARI_DELIVERY";
export type PaymentMethodKind = "ONLINE" | "COD";

export const QUOTE_LOCK_MINUTES_DEFAULT = 15;
export const PLATFORM_FEE_PAISE_DEFAULT = 500;

/* ------------------------------------------------------------ fee by order value (owner 16-Dec-2026) */

export interface FeeRates {
  flatFeePaise: number;
  /** Items up to this: the customer pays the actual delivery cost. null = no such slab. */
  smallOrderMaxPaise: number | null;
  /** Items above this: free for the customer, the shop pays the whole cost. null = never free. */
  freeAbovePaise: number | null;
  /**
   * Owner 23-Dec-2026: above the small-order limit the shop pays the trip up to this share of the items' value (basis
   * points: 500 = 5%) and the customer pays the rest. null = the older flat fee / free steps instead.
   * Optional so a quote locked before 0259 still reads.
   */
  shopCapBp?: number | null;
  /** When above 0, the platform fee is the higher of the rule's minimum and this share of the items (200 = 2%); 0 = flat. Locked with the quote. */
  platformFeeBp?: number;
}
/**
 * ACTUAL customer pays the trip · SHARED the shop pays up to its cap, the customer the rest · FLAT customer pays the
 * flat fee, the shop the rest · FREE the shop pays it all.
 */
export type FeeSlab = "ACTUAL" | "FLAT" | "FREE" | "SHARED";

/** Each limit belongs to the lower slab: with ₹199.99 as the small-order limit, ₹200 is the first order the shop shares. */
export function feeSlab(itemsPaise: number, rates: FeeRates): FeeSlab {
  if (rates.smallOrderMaxPaise != null && itemsPaise <= rates.smallOrderMaxPaise) return "ACTUAL";
  if (rates.shopCapBp != null) return "SHARED";
  if (rates.freeAbovePaise != null && itemsPaise > rates.freeAbovePaise) return "FREE";
  return "FLAT";
}

/** The most the shop pays towards the trip on a SHARED order. */
export const shopCapPaise = (itemsPaise: number, capBp: number): number => Math.round((whole(itemsPaise, "itemsPaise") * capBp) / 10_000);

/** The platform fee: the higher of the minimum and the share of the items. */
export const platformFeeFor = (itemsPaise: number, minimumPaise: number, bp = 0): number =>
  Math.max(minimumPaise, Math.round((whole(itemsPaise, "itemsPaise") * bp) / 10_000));

/**
 * The customer's delivery fee; null while the trip has no price yet (no address chosen) and the fee depends on it
 * (ACTUAL, SHARED).
 */
export function customerDeliveryFee(itemsPaise: number, rates: FeeRates, actualCostPaise: number | null): { slab: FeeSlab; feePaise: number | null } {
  const slab = feeSlab(itemsPaise, rates);
  if (slab === "ACTUAL") return { slab, feePaise: actualCostPaise };
  if (slab === "SHARED") return { slab, feePaise: actualCostPaise == null ? null : Math.max(0, actualCostPaise - shopCapPaise(itemsPaise, rates.shopCapBp!)) };
  return { slab, feePaise: slab === "FREE" ? 0 : rates.flatFeePaise };
}

const pct = (bp: number) => `${(bp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;

/** One line for the shop page and admin, e.g. "by distance: the actual cost below ₹200; from ₹200 the shop pays up to 5% of the order". */
export function describeFeeRates(rates: FeeRates): string {
  const r = (p: number) => `₹${(p / 100).toLocaleString("en-IN")}`;
  const small = rates.smallOrderMaxPaise != null ? `the actual cost below ${r(rates.smallOrderMaxPaise + 1)}` : null;
  if (rates.shopCapBp != null) {
    return `by distance: ${[small, `${small ? `from ${r((rates.smallOrderMaxPaise ?? 0) + 1)} ` : ""}the shop pays up to ${pct(rates.shopCapBp)} of the order, you pay the rest`].filter(Boolean).join("; ")}`;
  }
  return [
    r(rates.flatFeePaise),
    ...(rates.smallOrderMaxPaise != null ? [`actual delivery cost on orders up to ${r(rates.smallOrderMaxPaise)}`] : []),
    ...(rates.freeAbovePaise != null ? [`free above ${r(rates.freeAbovePaise)}`] : []),
  ].join(", ");
}

export interface CustomerChargeInput {
  itemsPaise: number;
  /** Customer takes the order from the shop: no delivery fee. */
  pickup: boolean;
  /** customer_flat_fee of the shop's delivery group. */
  groupFeePaise: number;
  platformFeePaise: number;
  /** Tax charged on top of the item prices (the existing logic keeps it 0: prices include GST). */
  addedTaxPaise?: number;
  discountPaise?: number;
}

export interface CustomerCharges {
  itemsPaise: number;
  deliveryFeePaise: number;
  platformFeePaise: number;
  taxPaise: number;
  discountPaise: number;
  grandTotalPaise: number;
}

function whole(n: number, name: string): number {
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) throw new RangeError(`${name} must be a whole number of paise, 0 or more`);
  return n;
}

export function customerCharges(input: CustomerChargeInput): CustomerCharges {
  const itemsPaise = whole(input.itemsPaise, "itemsPaise");
  const deliveryFeePaise = input.pickup ? 0 : whole(input.groupFeePaise, "groupFeePaise");
  const platformFeePaise = whole(input.platformFeePaise, "platformFeePaise");
  const taxPaise = whole(input.addedTaxPaise ?? 0, "addedTaxPaise");
  const discountPaise = Math.min(whole(input.discountPaise ?? 0, "discountPaise"), itemsPaise);
  return {
    itemsPaise,
    deliveryFeePaise,
    platformFeePaise,
    taxPaise,
    discountPaise,
    grandTotalPaise: itemsPaise + deliveryFeePaise + platformFeePaise + taxPaise - discountPaise,
  };
}

/* ------------------------------------------------------------ quote lock */

export interface LockedQuote extends CustomerCharges {
  lockedAt: number; // ms since epoch
  expiresAt: number;
  groupId: string | null;
}

/** The customer keeps the locked amounts for `lockMinutes`, whatever the admin changes meanwhile. */
export function lockQuote(charges: CustomerCharges, groupId: string | null, now: Date, lockMinutes = QUOTE_LOCK_MINUTES_DEFAULT): LockedQuote {
  const lockedAt = now.getTime();
  return { ...charges, groupId, lockedAt, expiresAt: lockedAt + lockMinutes * 60_000 };
}

export const isQuoteLive = (q: Pick<LockedQuote, "expiresAt">, now: Date): boolean => now.getTime() < q.expiresAt;

/** The amounts to charge: the locked quote while it is live, else the fresh calculation. */
export function amountsToCharge(locked: LockedQuote | null, fresh: CustomerCharges, now: Date): CustomerCharges {
  if (locked && isQuoteLive(locked, now)) {
    return {
      itemsPaise: locked.itemsPaise,
      deliveryFeePaise: locked.deliveryFeePaise,
      platformFeePaise: locked.platformFeePaise,
      taxPaise: locked.taxPaise,
      discountPaise: locked.discountPaise,
      grandTotalPaise: locked.grandTotalPaise,
    };
  }
  return fresh;
}

/* ------------------------------------------------------------ shop share */

export interface ShopShare {
  /** What the shop pays towards the delivery. */
  sharePaise: number;
  /** GST on the customer's fee that the shop pays on top of its share (0 unless it is recovered). */
  shopGstPaise: number;
  /** Customer fee above the actual cost (and the recovered GST): stays with GoKesari. Never below 0: the shop pays any gap. */
  gokesariMarginPaise: number;
}

/**
 * What the shop pays when GoKesari delivers: everything the customer's fee does not cover (owner, 23-Dec-2026: "shop
 * pays the whole gap"). The customer's price never changes after ordering; the shop's limit (`capPaise`, slab SHARED)
 * only set the customer's fee from the checkout quote, so a trip that costs more than quoted is the shop's, and one
 * that costs less lowers the shop's part.
 * `customerPaysActual` (slab ACTUAL, small orders): the customer paid the quoted trip; a dearer trip's extra is the
 * shop's, a cheaper trip's saving stays with GoKesari (the customer already paid the quote).
 * `deliveryGstPaise`: the GST GoKesari owes on the customer's fee, when it is recovered; 0 otherwise.
 */
export function shopShare(actualCostPaise: number, customerFeePaise: number, customerPaysActual = false, deliveryGstPaise = 0, capPaise: number | null = null): ShopShare {
  void capPaise; // kept for callers: the limit applies at checkout, not at settlement
  const actual = whole(actualCostPaise, "actualCostPaise");
  const fee = whole(customerFeePaise, "customerFeePaise");
  const gst = whole(deliveryGstPaise, "deliveryGstPaise");
  const uncovered = Math.max(0, actual + gst - fee);
  const sharePaise = Math.min(uncovered, Math.max(0, actual - fee));
  return { sharePaise, shopGstPaise: uncovered - sharePaise, gokesariMarginPaise: Math.max(0, fee - actual - gst) };
}

/** The GST inside a tax-inclusive delivery fee. */
export const gstInsideFee = (feePaise: number, rateBp: number): number => feePaise - Math.round((feePaise * 10_000) / (10_000 + rateBp));

/** A trip's cost with its GST on top: what a small order's customer pays when the GST is recovered. */
export const withDeliveryGst = (costPaise: number, rateBp: number | null): number => (rateBp ? Math.round((costPaise * (10_000 + rateBp)) / 10_000) : costPaise);

export interface FulfilmentChoiceView {
  option: FulfilmentChoice;
  /** The sentence the shop app shows before the shop selects. */
  label: string;
  /** Paise the shop receives (own delivery) — 0 otherwise. */
  shopReceivesPaise: number;
  /** Paise the shop pays (GoKesari delivery) — 0 otherwise. */
  shopPaysPaise: number;
  enabled: boolean;
  disabledReason: string | null;
}

const rupees = (paise: number) => `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;

/** The choices, with exact amounts, for the shop's fulfilment screen. */
export function fulfilmentChoices(input: {
  customerFeePaise: number;
  actualCostPaise: number | null;
  walletBalancePaise: number;
  minWalletBalancePaise: number;
  /** COD: the shop's delivery person collects the fee in cash, so nothing is credited at settlement. */
  paymentMethod: PaymentMethodKind;
  hasDeliveryAddress: boolean;
  customerPaysActual?: boolean;
  /** GST on the customer's fee to recover if GoKesari delivers. */
  deliveryGstPaise?: number;
  /** Slab SHARED: the most the shop pays. */
  shopCapPaise?: number | null;
}): FulfilmentChoiceView[] {
  const { customerFeePaise, actualCostPaise } = input;
  const out: FulfilmentChoiceView[] = [
    { option: "PICKUP", label: "Customer picks up", shopReceivesPaise: 0, shopPaysPaise: 0, enabled: true, disabledReason: null },
  ];
  out.push({
    option: "SHOP_DELIVERY",
    label: input.paymentMethod === "COD" ? `Own delivery: you collect ${rupees(customerFeePaise)} in cash` : `Own delivery: you receive ${rupees(customerFeePaise)}`,
    shopReceivesPaise: customerFeePaise,
    shopPaysPaise: 0,
    enabled: input.hasDeliveryAddress,
    disabledReason: input.hasDeliveryAddress ? null : "This order has no delivery address.",
  });
  if (actualCostPaise == null) {
    out.push({ option: "GOKESARI_DELIVERY", label: "GoKesari delivery: price not available yet", shopReceivesPaise: 0, shopPaysPaise: 0, enabled: false, disabledReason: "No delivery quote for this address yet." });
    return out;
  }
  const { sharePaise, shopGstPaise } = shopShare(actualCostPaise, customerFeePaise, input.customerPaysActual, input.deliveryGstPaise, input.shopCapPaise ?? null);
  const paysPaise = sharePaise + shopGstPaise;
  const short = paysPaise > 0 && input.walletBalancePaise - paysPaise < input.minWalletBalancePaise;
  out.push({
    option: "GOKESARI_DELIVERY",
    label: input.customerPaysActual
      ? `GoKesari delivery: the customer paid the delivery cost (${rupees(customerFeePaise)})${paysPaise > 0 ? `; the trip now costs ${rupees(actualCostPaise)}, you pay the extra ${rupees(paysPaise)}` : " = you pay ₹0"}`
      : `GoKesari delivery: actual ${rupees(actualCostPaise)} − customer paid ${rupees(customerFeePaise)}${shopGstPaise > 0 ? ` + GST on delivery ${rupees(input.deliveryGstPaise ?? 0)}` : ""} = you pay ${rupees(paysPaise)}${input.shopCapPaise != null ? ` (your limit ${rupees(input.shopCapPaise)}${paysPaise > input.shopCapPaise ? "; the trip costs more than quoted at checkout, the extra is yours" : ""})` : ""}`,
    shopReceivesPaise: 0,
    shopPaysPaise: paysPaise,
    enabled: input.hasDeliveryAddress && !short,
    disabledReason: !input.hasDeliveryAddress
      ? "This order has no delivery address."
      : short
        ? `Your wallet (${rupees(input.walletBalancePaise)}) cannot cover your ${rupees(paysPaise)} share. Top up, use your own delivery, or choose pickup.`
        : null,
  });
  return out;
}

/* ------------------------------------------------------------ order ledger */

export type DeliveredBy = "NONE" | "SHOP" | "GOKESARI_RIDER" | "COURIER";

export interface OrderLedgerInput {
  itemsPaise: number;
  commissionBp: number;
  customerFeePaise: number;
  platformFeePaise: number;
  option: FulfilmentChoice;
  paymentMethod: PaymentMethodKind;
  /** Rider pay / courier quote for the trip; needed for GOKESARI_DELIVERY. */
  actualCostPaise: number | null;
  courier?: boolean;
  /** Slab ACTUAL: the shop pays no share. */
  customerPaysActual?: boolean;
  /** GoKesari delivery: the GST GoKesari owes on the customer's fee, when it is recovered from the shop. */
  deliveryGstPaise?: number;
  /** Slab SHARED: the most the shop pays. */
  shopCapPaise?: number | null;
}

export interface OrderLedger {
  itemValuePaise: number;
  commissionPaise: number;
  customerDeliveryFeePaise: number;
  platformFeePaise: number;
  actualDeliveryCostPaise: number;
  shopSharePaise: number;
  /** GST on the customer's fee: all of it, and the part the shop pays. */
  deliveryGstPaise: number;
  shopGstPaise: number;
  gokesariDeliveryMarginPaise: number;
  deliveredBy: DeliveredBy;
  /** Paid to the rider / courier when the delivery OTP is entered. */
  riderPayoutPaise: number;
  /** Customer delivery fee credited to the shop in settlement (own delivery, online). */
  shopDeliveryCreditPaise: number;
  /** Cash the shop's delivery person keeps (own delivery, COD). */
  shopCashCollectedPaise: number;
  /** Shop share (with its GST) taken from settlement (online) … */
  shopShareFromSettlementPaise: number;
  /** … or from the shop wallet (COD). */
  shopShareFromWalletPaise: number;
  /** What the shop is owed in settlement for this order. */
  shopSettlementPaise: number;
  /** GoKesari revenue: commission + platform fee + margin. */
  gokesariRevenuePaise: number;
}

export const commissionOn = (itemsPaise: number, bp: number): number => Math.round((whole(itemsPaise, "itemsPaise") * bp) / 10_000);

/** Everything that is booked once the delivery OTP is entered. Pure. */
export function orderLedger(input: OrderLedgerInput): OrderLedger {
  const commissionPaise = commissionOn(input.itemsPaise, input.commissionBp); // items only
  const online = input.paymentMethod === "ONLINE";
  const goodsToShop = input.itemsPaise - commissionPaise;
  const base = {
    itemValuePaise: input.itemsPaise,
    commissionPaise,
    platformFeePaise: input.platformFeePaise,
    customerDeliveryFeePaise: input.option === "PICKUP" ? 0 : input.customerFeePaise,
  };
  const none = {
    actualDeliveryCostPaise: 0,
    shopSharePaise: 0,
    deliveryGstPaise: 0,
    shopGstPaise: 0,
    gokesariDeliveryMarginPaise: 0,
    riderPayoutPaise: 0,
    shopDeliveryCreditPaise: 0,
    shopCashCollectedPaise: 0,
    shopShareFromSettlementPaise: 0,
    shopShareFromWalletPaise: 0,
  };

  if (input.option === "PICKUP") {
    return { ...base, ...none, deliveredBy: "NONE", shopSettlementPaise: online ? goodsToShop : 0, gokesariRevenuePaise: commissionPaise + input.platformFeePaise };
  }
  if (input.option === "SHOP_DELIVERY") {
    return {
      ...base,
      ...none,
      deliveredBy: "SHOP",
      shopDeliveryCreditPaise: online ? input.customerFeePaise : 0,
      shopCashCollectedPaise: online ? 0 : input.customerFeePaise,
      shopSettlementPaise: online ? goodsToShop + input.customerFeePaise : 0,
      gokesariRevenuePaise: commissionPaise + input.platformFeePaise,
    };
  }
  if (input.actualCostPaise == null) throw new RangeError("GoKesari delivery needs the actual delivery cost");
  const { sharePaise, shopGstPaise, gokesariMarginPaise } = shopShare(input.actualCostPaise, input.customerFeePaise, input.customerPaysActual, input.deliveryGstPaise, input.shopCapPaise ?? null);
  const shopPaysPaise = sharePaise + shopGstPaise;
  return {
    ...base,
    ...none,
    actualDeliveryCostPaise: input.actualCostPaise,
    shopSharePaise: sharePaise,
    deliveryGstPaise: input.deliveryGstPaise ?? 0,
    shopGstPaise,
    gokesariDeliveryMarginPaise: gokesariMarginPaise,
    deliveredBy: input.courier ? "COURIER" : "GOKESARI_RIDER",
    // The rider/courier is paid the actual cost (= customer fee + shop share, or less when the fee is higher).
    riderPayoutPaise: input.actualCostPaise,
    shopShareFromSettlementPaise: online ? shopPaysPaise : 0,
    shopShareFromWalletPaise: online ? 0 : shopPaysPaise,
    shopSettlementPaise: online ? goodsToShop - shopPaysPaise : 0,
    gokesariRevenuePaise: commissionPaise + input.platformFeePaise + gokesariMarginPaise,
  };
}

/* ------------------------------------------------------------ cancel / fallback */

/** Cancelled before packing: the customer gets everything back and the shop is charged nothing. */
export function cancellationBeforePacking(charges: CustomerCharges): { refundPaise: number; shopSharePaise: 0 } {
  return { refundPaise: charges.grandTotalPaise, shopSharePaise: 0 };
}

/** The shop chose own delivery, then hands the order to GoKesari: the share to show before confirming. */
export function fallbackToGokesari(input: { customerFeePaise: number; actualCostPaise: number; walletBalancePaise: number; minWalletBalancePaise: number }) {
  const { sharePaise, gokesariMarginPaise } = shopShare(input.actualCostPaise, input.customerFeePaise);
  const walletOk = sharePaise === 0 || input.walletBalancePaise - sharePaise >= input.minWalletBalancePaise;
  return { sharePaise, gokesariMarginPaise, walletOk };
}

export interface ShopOrderMoneyInput {
  goodsPaise: number;
  /** The shop's platform charge: commission on the items (2% by default). */
  commissionPaise: number;
  /** From order_delivery_fees once the order is settled; null fields for an order placed before the rule. */
  deliveredBy?: string | null;
  customerDeliveryFeePaise?: number | null;
  shopSharePaise?: number | null;
  shopDeliveryGstPaise?: number | null;
}

/**
 * What one delivered order means for the shop (owner 23-Dec-2026: shown on the shop's finance page and in its daily
 * e-mail): the delivery fee it keeps (own delivery), what it pays towards GoKesari's trip, its platform charge, and
 * the net it receives — goods − platform charge + delivery kept − delivery paid. The same sums the settlement books
 * (delivery-fee-settlement.ts), however the money moves (settlement, wallet or cash at the door).
 */
export function shopOrderMoney(i: ShopOrderMoneyInput): { deliveryGetPaise: number; deliveryPayPaise: number; netPaise: number } {
  const deliveryGetPaise = i.deliveredBy === "SHOP" ? (i.customerDeliveryFeePaise ?? 0) : 0;
  const deliveryPayPaise = i.deliveredBy === "GOKESARI_RIDER" || i.deliveredBy === "COURIER" ? (i.shopSharePaise ?? 0) + (i.shopDeliveryGstPaise ?? 0) : 0;
  return { deliveryGetPaise, deliveryPayPaise, netPaise: i.goodsPaise - i.commissionPaise + deliveryGetPaise - deliveryPayPaise };
}
