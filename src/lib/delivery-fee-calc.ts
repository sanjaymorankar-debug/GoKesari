/**
 * Delivery groups + shop share + platform fee — the pure money rules (docs/delivery-groups-2026-12).
 * No database, no clock except what is passed in, so every rule is unit-tested.
 * All amounts are paise (integers). Times are instants; show them in IST.
 *
 * Customer pays:  items + delivery fee (by the order's value, see feeSlab; 0 on pickup)
 *                 + platform fee (flat, every order) + tax added on top (existing logic, 0 today).
 * Shop pays (GoKesari delivery only): share = max(0, actual delivery cost − customer delivery fee).
 *   actual < fee  → the difference is GoKesari's delivery margin (ledgered).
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
}
/** ACTUAL customer pays the trip · FLAT customer pays the flat fee, the shop the rest · FREE the shop pays it all. */
export type FeeSlab = "ACTUAL" | "FLAT" | "FREE";

/** Both limits belong to the lower slab: exactly ₹199 pays the actual cost, exactly ₹1,000 pays the flat fee. */
export function feeSlab(itemsPaise: number, rates: FeeRates): FeeSlab {
  if (rates.smallOrderMaxPaise != null && itemsPaise <= rates.smallOrderMaxPaise) return "ACTUAL";
  if (rates.freeAbovePaise != null && itemsPaise > rates.freeAbovePaise) return "FREE";
  return "FLAT";
}

/** The customer's delivery fee; null while a small order's trip has no price yet (no address chosen). */
export function customerDeliveryFee(itemsPaise: number, rates: FeeRates, actualCostPaise: number | null): { slab: FeeSlab; feePaise: number | null } {
  const slab = feeSlab(itemsPaise, rates);
  return { slab, feePaise: slab === "ACTUAL" ? actualCostPaise : slab === "FREE" ? 0 : rates.flatFeePaise };
}

/** "₹40 · actual cost up to ₹199 · free above ₹1,000" — the same words on the shop page and in admin. */
export function describeFeeRates(rates: FeeRates): string {
  const r = (p: number) => `₹${(p / 100).toLocaleString("en-IN")}`;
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
  /** Customer fee above the actual cost: stays with GoKesari. Below 0 only for a small order (customerPaysActual). */
  gokesariMarginPaise: number;
}

/**
 * `customerPaysActual` (slab ACTUAL): the customer paid the price quoted at checkout, so the shop never pays; a trip
 * that ends up dearer or cheaper than its quote is GoKesari's difference.
 */
export function shopShare(actualCostPaise: number, customerFeePaise: number, customerPaysActual = false): ShopShare {
  const actual = whole(actualCostPaise, "actualCostPaise");
  const fee = whole(customerFeePaise, "customerFeePaise");
  if (customerPaysActual) return { sharePaise: 0, gokesariMarginPaise: fee - actual };
  return { sharePaise: Math.max(0, actual - fee), gokesariMarginPaise: Math.max(0, fee - actual) };
}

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
  const { sharePaise } = shopShare(actualCostPaise, customerFeePaise, input.customerPaysActual);
  const short = sharePaise > 0 && input.walletBalancePaise - sharePaise < input.minWalletBalancePaise;
  out.push({
    option: "GOKESARI_DELIVERY",
    label: input.customerPaysActual
      ? `GoKesari delivery: the customer paid the delivery cost (${rupees(customerFeePaise)}) = you pay ₹0`
      : `GoKesari delivery: actual ${rupees(actualCostPaise)} − customer paid ${rupees(customerFeePaise)} = you pay ${rupees(sharePaise)}`,
    shopReceivesPaise: 0,
    shopPaysPaise: sharePaise,
    enabled: input.hasDeliveryAddress && !short,
    disabledReason: !input.hasDeliveryAddress
      ? "This order has no delivery address."
      : short
        ? `Your wallet (${rupees(input.walletBalancePaise)}) cannot cover your ${rupees(sharePaise)} share. Top up, use your own delivery, or choose pickup.`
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
}

export interface OrderLedger {
  itemValuePaise: number;
  commissionPaise: number;
  customerDeliveryFeePaise: number;
  platformFeePaise: number;
  actualDeliveryCostPaise: number;
  shopSharePaise: number;
  gokesariDeliveryMarginPaise: number;
  deliveredBy: DeliveredBy;
  /** Paid to the rider / courier when the delivery OTP is entered. */
  riderPayoutPaise: number;
  /** Customer delivery fee credited to the shop in settlement (own delivery, online). */
  shopDeliveryCreditPaise: number;
  /** Cash the shop's delivery person keeps (own delivery, COD). */
  shopCashCollectedPaise: number;
  /** Shop share taken from settlement (online) … */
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
  const { sharePaise, gokesariMarginPaise } = shopShare(input.actualCostPaise, input.customerFeePaise, input.customerPaysActual);
  return {
    ...base,
    ...none,
    actualDeliveryCostPaise: input.actualCostPaise,
    shopSharePaise: sharePaise,
    gokesariDeliveryMarginPaise: gokesariMarginPaise,
    deliveredBy: input.courier ? "COURIER" : "GOKESARI_RIDER",
    // The rider/courier is paid the actual cost (= customer fee + shop share, or less when the fee is higher).
    riderPayoutPaise: input.actualCostPaise,
    shopShareFromSettlementPaise: online ? sharePaise : 0,
    shopShareFromWalletPaise: online ? 0 : sharePaise,
    shopSettlementPaise: online ? goodsToShop - sharePaise : 0,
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
