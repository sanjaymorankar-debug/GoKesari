/**
 * Delivery Allocation Engine (docs/hdms-2026-11). Behind flag hdms_enabled; rule deliveryAllocation.
 *
 * For a READY order that needs delivery:
 *  1. shop and customer coordinates → distance (straight line × road factor) and zone;
 *  2. product delivery requirements (weight, refrigeration, fragile, max delivery minutes, perishable);
 *  3. channels in rule order: SHOP_RIDER (an available rider of the shop's own — the shop is told to send
 *     them), GOKESARI_RIDER (the existing rider dispatch), EXTERNAL (every enabled partner quoted in parallel);
 *  4. partner quotes filtered (serviceable, capability, distance, reliability, max delivery time) and ranked
 *     by fee + ETA + reliability weights — never by price alone;
 *  5. the best partner booked with an idempotency key; a failed booking tries the next one.
 * Duplicate bookings are impossible: the order row is locked while the booking row is created, a partial
 * unique index allows one live booking per order, and an order with a live GoKesari rider job is refused.
 * Scheduled orders (milk/newspaper subscriptions, chosen time slots) are left to their own scheduled flow.
 */
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";

import { deployedSiteKind } from "@/lib/env";
import { db } from "@/server/db";
import {
  deliveryAllocationRuns,
  deliveryBookings,
  deliveryPartnerPickups,
  deliveryProviders,
  deliveryQuotes,
  productDeliveryAttributes,
  TERMINAL_BOOKING_STATUSES,
  type DeliveryBooking,
  type DeliveryChannel,
  type DeliveryProvider,
  type DeliveryProviderCoverage,
  type DeliveryProviderKind,
  type DeliveryZone,
} from "@/server/db/hdms-schema";
import {
  addresses,
  deliveryOrders,
  orderItems,
  orders,
  productSubcategories,
  products,
  shopDeliveryStaff,
  shopProducts,
  shops,
  subscriptionDeliveries,
  subscriptionOrders,
  users,
} from "@/server/db/schema";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { getRule } from "@/server/services/settings";

import { applyBookingUpdate } from "./bookings";
import { haversineMeters, parsePoint, ROAD_FACTOR } from "./geo";
import { parcelCategoryForShopType } from "./parcel-category";
import { priceDelivery, pricingRuleFor } from "./pricing";
import { adapterForProvider, callProvider, circuitAllows } from "./providers/registry";
import { ProviderError, type BookRequest, type DeliveryParty, type QuoteRequest, type QuoteResult } from "./providers/types";
import { availableStaffWhere, getStaffDutyRule } from "./staff-duty";
import { zoneForPoint, zoneIsOpen } from "./zones";

export type AllocationTrigger = "NO_INTERNAL_RIDER" | "MANUAL_ADMIN" | "MANUAL_SHOP" | "REALLOCATE" | "AUTO_READY" | "SWEEP";

export interface DeliveryRequirements {
  weightGrams: number;
  refrigeration: boolean;
  fragile: boolean;
  perishable: boolean;
  maxDeliveryMinutes: number | null;
  itemCount: number;
}

export interface Candidate {
  channel: DeliveryChannel;
  providerCode: string | null;
  /** docs/delivery-partner-hub-2026-11: one of the partner's services (a courier company), if it offers several. */
  serviceId?: string | null;
  serviceName?: string | null;
  serviceable: boolean;
  feePaise: number | null;
  etaMinutes: number | null;
  reliabilityX100: number | null;
  reason: string | null;
  score: number | null;
  /**
   * The partner's priority from Admin → Delivery providers (lower is tried first; owner 11-Dec-2026: Shiprocket
   * Quick first, every other partner a fallback). Null for GoKesari / shop riders.
   */
  priority?: number | null;
}

export interface AllocationResult {
  outcome: "BOOKED" | "INTERNAL" | "NO_CANDIDATE" | "SKIPPED" | "ERROR";
  channel: DeliveryChannel | null;
  providerCode: string | null;
  booking: DeliveryBooking | null;
  detail: string;
  candidates: Candidate[];
}

/** Sort key for a partner priority: a missing priority goes after every set one. */
export function priorityKey(priority: number | null | undefined): number {
  return priority ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Ranks serviceable candidates: partner priority first (lower is tried first, the rest are fallbacks, owner
 * 11-Dec-2026), then weighted fee / ETA / reliability (higher is better) among equal priorities. Pure.
 */
export function rankCandidates(
  candidates: Candidate[],
  weights: { fee: number; eta: number; reliability: number },
): Candidate[] {
  const ok = candidates.filter((c) => c.serviceable && c.feePaise != null && c.etaMinutes != null);
  if (ok.length === 0) return [];
  const minFee = Math.max(1, Math.min(...ok.map((c) => c.feePaise!)));
  const minEta = Math.max(1, Math.min(...ok.map((c) => c.etaMinutes!)));
  const total = weights.fee + weights.eta + weights.reliability || 1;
  return ok
    .map((c) => {
      const feeN = minFee / Math.max(1, c.feePaise!);
      const etaN = minEta / Math.max(1, c.etaMinutes!);
      const relN = (c.reliabilityX100 ?? 0) / 10000;
      const score = (weights.fee * feeN + weights.eta * etaN + weights.reliability * relN) / total;
      return { ...c, score: Math.round(score * 10000) / 10000 };
    })
    .sort((a, b) => priorityKey(a.priority) - priorityKey(b.priority) || b.score! - a.score! || a.feePaise! - b.feePaise!);
}

/** Why a partner quote cannot be used for this order, or null. Pure. */
export function partnerRejection(
  provider: Pick<DeliveryProvider, "capabilities" | "reliabilityX100">,
  quote: QuoteResult,
  req: DeliveryRequirements,
  distanceM: number,
  minReliabilityPercent: number,
  kind: DeliveryProviderKind = "HYPERLOCAL",
): string | null {
  if (!quote.serviceable) return quote.reason ?? "Not serviceable.";
  const caps = provider.capabilities ?? {};
  if (req.refrigeration && !caps.refrigerated) return "Needs refrigerated delivery.";
  // docs/delivery-partner-hub-2026-11: perishable goods never go by courier (hours to days).
  if (kind === "COURIER" && req.perishable) return "Perishable items cannot go by courier.";
  if (caps.maxWeightKg != null && req.weightGrams > caps.maxWeightKg * 1000) return `Heavier than ${caps.maxWeightKg} kg.`;
  if (kind !== "COURIER" && caps.maxDistanceKm != null && distanceM > caps.maxDistanceKm * 1000) return `Farther than ${caps.maxDistanceKm} km.`;
  if (provider.reliabilityX100 < minReliabilityPercent * 100) return "Reliability below the minimum.";
  if (req.maxDeliveryMinutes != null && quote.etaMinutes != null && quote.etaMinutes > req.maxDeliveryMinutes) {
    return `ETA ${quote.etaMinutes} min is over the ${req.maxDeliveryMinutes} min the items allow.`;
  }
  return null;
}

export async function requirementsForOrder(orderId: string): Promise<DeliveryRequirements> {
  const rows = await db
    .select({
      quantityMilli: orderItems.quantityMilli,
      attrs: productDeliveryAttributes,
      perishableSub: productSubcategories.isPerishable,
    })
    .from(orderItems)
    .innerJoin(shopProducts, eq(shopProducts.id, orderItems.shopProductId))
    .leftJoin(products, eq(products.id, shopProducts.productId))
    .leftJoin(productSubcategories, eq(productSubcategories.id, products.subcategoryId))
    .leftJoin(productDeliveryAttributes, eq(productDeliveryAttributes.productId, shopProducts.productId))
    .where(eq(orderItems.orderId, orderId));
  const req: DeliveryRequirements = { weightGrams: 0, refrigeration: false, fragile: false, perishable: false, maxDeliveryMinutes: null, itemCount: rows.length };
  for (const r of rows) {
    const qty = Math.max(1, Math.ceil(r.quantityMilli / 1000));
    // Unknown weight counts 500 g per unit — enough to keep heavy baskets off two-wheeler limits only when declared.
    req.weightGrams += (r.attrs?.weightGrams ?? 500) * qty;
    if (r.attrs?.refrigerationRequired) req.refrigeration = true;
    if (r.attrs?.fragile) req.fragile = true;
    if (r.attrs?.perishable || r.attrs?.temperatureSensitive || r.perishableSub) req.perishable = true;
    if (r.attrs?.maxDeliveryMinutes != null) {
      req.maxDeliveryMinutes = req.maxDeliveryMinutes == null ? r.attrs.maxDeliveryMinutes : Math.min(req.maxDeliveryMinutes, r.attrs.maxDeliveryMinutes);
    }
  }
  return req;
}

/** Subscription (milk, newspaper) and chosen-slot orders follow the scheduled-delivery workflow, never instant allocation. */
export async function isScheduledOrder(order: { id: string; deliveryWindow: string | null }): Promise<boolean> {
  if (order.deliveryWindow === "SCHEDULED") return true;
  const [sub] = await db.select({ id: subscriptionOrders.id }).from(subscriptionOrders).where(eq(subscriptionOrders.orderId, order.id)).limit(1);
  if (sub) return true;
  const [del] = await db.select({ id: subscriptionDeliveries.id }).from(subscriptionDeliveries).where(eq(subscriptionDeliveries.orderId, order.id)).limit(1);
  return Boolean(del);
}

/** Promised minutes for a distance from the rule's ETA bands (upper end). */
export function etaBandMinutes(distanceM: number, bands: { upToKm: number; minMinutes: number; maxMinutes: number }[]): { min: number; max: number } | null {
  const km = distanceM / 1000;
  const band = [...bands].sort((a, b) => a.upToKm - b.upToKm).find((b) => km <= b.upToKm);
  return band ? { min: band.minMinutes, max: band.maxMinutes } : null;
}

async function recordRun(
  orderId: string,
  trigger: AllocationTrigger,
  result: AllocationResult,
  distanceM: number | null,
  requirements: Partial<DeliveryRequirements>,
): Promise<void> {
  try {
    const [run] = await db
      .insert(deliveryAllocationRuns)
      .values({
        orderId,
        trigger,
        outcome: result.outcome,
        chosenChannel: result.channel,
        chosenProvider: result.providerCode,
        bookingId: result.booking?.id ?? null,
        distanceM,
        requirements: requirements as Record<string, unknown>,
        detail: result.detail.slice(0, 500),
      })
      .returning({ id: deliveryAllocationRuns.id });
    if (run && result.candidates.length) {
      await db.insert(deliveryQuotes).values(
        result.candidates.map((c) => ({
          runId: run.id,
          channel: c.channel,
          providerCode: c.providerCode,
          serviceable: c.serviceable,
          feePaise: c.feePaise,
          etaMinutes: c.etaMinutes,
          reliabilityX100: c.reliabilityX100,
          score: c.score != null ? c.score.toFixed(4) : null,
          rejectedReason: c.reason?.slice(0, 300) ?? null,
        })),
      );
    }
  } catch (error) {
    console.error("[allocation] could not record run", orderId, error);
  }
}

interface AllocateOptions {
  actorId?: string | null;
  /** Partners not to try again (a failed or cancelled earlier booking). */
  excludeProviders?: string[];
  /** Only partners (the GoKesari rider search already failed). */
  externalOnly?: boolean;
  /** docs/delivery-partner-hub-2026-11: the option the shop chose; tried first, the rest stay as fallback. */
  preferred?: { providerCode: string; serviceId: string | null };
}

/** Runs one allocation for an order. Never throws for business outcomes; returns what happened. */
export async function allocateOrder(orderId: string, trigger: AllocationTrigger, options: AllocateOptions = {}): Promise<AllocationResult> {
  const none = (outcome: AllocationResult["outcome"], detail: string, candidates: Candidate[] = []): AllocationResult => ({
    outcome,
    channel: null,
    providerCode: null,
    booking: null,
    detail,
    candidates,
  });
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) return none("SKIPPED", "Order not found.");
  const districtCode = null;
  if (!(await isFeatureEnabled("hdms_enabled", { districtCode }))) return none("SKIPPED", "Delivery management (hdms_enabled) is off.");
  if (order.status !== "READY") {
    const r = none("SKIPPED", `Order is ${order.status}, not ready for pickup.`);
    await recordRun(orderId, trigger, r, null, {});
    return r;
  }
  if (await isScheduledOrder(order)) {
    const r = none("SKIPPED", "Scheduled / subscription delivery: handled by the scheduled-delivery workflow.");
    await recordRun(orderId, trigger, r, null, {});
    return r;
  }
  const [shop] = await db.select().from(shops).where(eq(shops.id, order.shopId));
  if (!shop || !shop.deliveryAvailable) return none("SKIPPED", "Shop does not deliver.");
  const shopPoint = parsePoint(shop.latitude, shop.longitude);
  const snap = order.deliveryAddressSnapshot;
  const dropPoint = parsePoint(snap?.latitude, snap?.longitude);
  if (!shopPoint || !dropPoint) {
    const r = none("NO_CANDIDATE", "Shop or delivery address has no verified location.");
    await recordRun(orderId, trigger, r, null, {});
    return r;
  }
  const distanceM = Math.round(haversineMeters(shopPoint, dropPoint) * ROAD_FACTOR);
  const req = await requirementsForOrder(orderId);
  const rules = await getRule("deliveryAllocation");
  const candidates: Candidate[] = [];
  const zone = await zoneForPoint(shopPoint);

  for (const channel of rules.channelOrder) {
    if (channel === "SHOP_RIDER" && !options.externalOnly) {
      const staff = await db
        .select({ id: shopDeliveryStaff.id, name: shopDeliveryStaff.name })
        .from(shopDeliveryStaff)
        // docs/shop-staff-duty-2026-11: with rule shopStaffDuty on, only staff with a fresh location count.
        .where(availableStaffWhere(shop.id, await getStaffDutyRule()));
      const usable = staff.length > 0 && shop.deliveryChoice === "OWN_STAFF";
      candidates.push({ channel, providerCode: null, serviceable: usable, feePaise: null, etaMinutes: null, reliabilityX100: null, score: null, reason: usable ? null : staff.length ? "Shop uses GoKesari riders." : "No available shop rider." });
      if (usable) {
        const r: AllocationResult = { outcome: "INTERNAL", channel, providerCode: null, booking: null, detail: `Shop rider available (${staff[0].name}); the shop sends its own rider.`, candidates };
        await recordRun(orderId, trigger, r, distanceM, req);
        return r;
      }
    }
    if (channel === "GOKESARI_RIDER" && !options.externalOnly) {
      const { dispatchReadyOrder } = await import("@/server/services/delivery-assignment");
      const offer = await dispatchReadyOrder(orderId, { id: options.actorId ?? null, role: null }, trigger === "MANUAL_SHOP" ? "SHOP_MANUAL" : "SWEEP").catch(() => null);
      candidates.push({ channel, providerCode: null, serviceable: Boolean(offer), feePaise: null, etaMinutes: null, reliabilityX100: null, score: null, reason: offer ? null : "No GoKesari rider free nearby." });
      if (offer) {
        const r: AllocationResult = { outcome: "INTERNAL", channel, providerCode: null, booking: null, detail: "Offered to the nearest GoKesari rider.", candidates };
        await recordRun(orderId, trigger, r, distanceM, req);
        return r;
      }
    }
    if (channel === "EXTERNAL") {
      const result = await allocateExternal(order, shop, shopPoint, dropPoint, distanceM, req, zone, options, candidates);
      await recordRun(orderId, trigger, result, distanceM, req);
      return result;
    }
  }
  const r = none("NO_CANDIDATE", "No delivery option is available.", candidates);
  await recordRun(orderId, trigger, r, distanceM, req);
  return r;
}

type OrderRow = typeof orders.$inferSelect;
type ShopRow = typeof shops.$inferSelect;

export interface PartnerQuoteSet {
  /** Why no partner could be asked at all (zone suspended, none enabled…), or null. */
  failure: string | null;
  providers: DeliveryProvider[];
  quoteReq: QuoteRequest;
  /** One per partner service (a courier company) or per partner; ranked ones carry a score. */
  candidates: Candidate[];
  ranked: Candidate[];
  zone: DeliveryZone | null;
}

/** Is this partner offered for this order by its coverage (PIN codes, COD, value, IST hours)? Pure. */
export function coverageRejection(
  coverage: DeliveryProviderCoverage | null | undefined,
  input: { dropPincode: string | null; cod: boolean; orderValuePaise: number; at: Date },
): string | null {
  const c = coverage ?? {};
  const pin = (input.dropPincode ?? "").trim();
  if (c.pincodePrefixes?.length && !c.pincodePrefixes.some((p) => pin.startsWith(p))) return "Does not serve this PIN code.";
  if (c.excludedPincodePrefixes?.some((p) => p && pin.startsWith(p))) return "Does not serve this PIN code.";
  if (input.cod && c.codAllowed === false) return "Does not carry cash on delivery.";
  if (c.maxOrderValuePaise != null && input.orderValuePaise > c.maxOrderValuePaise) return "Order value above the partner's limit.";
  if (input.cod && c.maxCodValuePaise != null && input.orderValuePaise > c.maxCodValuePaise) return "Cash on delivery above the partner's limit.";
  const ist = new Date(input.at.getTime() + 330 * 60_000);
  if (c.days?.length && !c.days.includes(ist.getUTCDay())) return "Not working today.";
  if (c.openFrom && c.openTo) {
    const now = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const [fh, fm] = c.openFrom.split(":").map(Number);
    const [th, tm] = c.openTo.split(":").map(Number);
    const from = fh * 60 + fm;
    const to = th * 60 + tm;
    const open = from <= to ? now >= from && now < to : now >= from || now < to;
    if (!open) return `Works ${c.openFrom}–${c.openTo} only.`;
  }
  return null;
}

/** Fallback ETA for a courier service that gave none (3 days). */
const COURIER_DEFAULT_ETA_MIN = 3 * 24 * 60;
/**
 * Fallback ETA for a rider (hyperlocal) partner whose quote has a fee but no time,
 * e.g. Shiprocket Quick's serviceability answer. Without it the quote was dropped from
 * the ranking and the order fell back to the shop (DB-20261212-SXFAW7, 12-Dec-2026).
 */
export const HYPERLOCAL_DEFAULT_ETA_MIN = 45;

/** ETA used when a partner's quote gives none. Pure. */
export function fallbackEtaMinutes(kind: DeliveryProviderKind): number {
  return kind === "COURIER" ? COURIER_DEFAULT_ETA_MIN : HYPERLOCAL_DEFAULT_ETA_MIN;
}

/**
 * Fallback ETA for a hyperlocal partner that gave none: the rule's promised time for the distance (upper end,
 * plus the pickup buffer); past the last band, the last band's. Pure.
 */
export function hyperlocalFallbackEta(
  distanceM: number,
  rules: { etaBands: { upToKm: number; minMinutes: number; maxMinutes: number }[]; pickupBufferMinutes: number },
): number | null {
  const sorted = [...rules.etaBands].sort((a, b) => a.upToKm - b.upToKm);
  const band = etaBandMinutes(distanceM, sorted) ?? (sorted.length ? { min: sorted.at(-1)!.minMinutes, max: sorted.at(-1)!.maxMinutes } : null);
  return band ? band.max + rules.pickupBufferMinutes : null;
}

export const candidateKey = (c: Pick<Candidate, "providerCode" | "serviceId">) => `${c.providerCode}${c.serviceId ? `#${c.serviceId}` : ""}`;

/** Asks every usable partner for a price, in parallel, and ranks the answers. Never books anything. */
export async function gatherPartnerQuotes(
  order: OrderRow,
  shop: ShopRow,
  shopPoint: { lat: number; lng: number },
  dropPoint: { lat: number; lng: number },
  distanceM: number,
  req: DeliveryRequirements,
  zone: DeliveryZone | null,
  options: Pick<AllocateOptions, "excludeProviders"> = {},
): Promise<PartnerQuoteSet> {
  const rules = await getRule("deliveryAllocation");
  // Hyperlocal partners need an open zone within its distance; courier partners go PIN code to PIN code.
  const zoneFailure = !zone
    ? "The shop is outside every delivery zone."
    : !zoneIsOpen(zone)
      ? `Zone ${zone.name} is suspended${zone.suspendedReason ? `: ${zone.suspendedReason}` : ""}.`
      : distanceM > Number(zone.maxDeliveryKm) * 1000
        ? `Delivery is ${(distanceM / 1000).toFixed(1)} km; zone ${zone.name} allows ${Number(zone.maxDeliveryKm)} km.`
        : null;

  const isProduction = deployedSiteKind() === "production";
  const enabled = (await db.select().from(deliveryProviders).where(eq(deliveryProviders.enabled, true))).filter(
    (p) =>
      !(options.excludeProviders ?? []).includes(p.code) &&
      p.capabilities?.integrated !== false &&
      // The sandbox simulator never runs on the live site; live bookings never run outside it.
      !(isProduction && (p.capabilities?.sandboxOnly || p.environment === "SANDBOX")) &&
      !(!isProduction && p.environment === "PRODUCTION"),
  );
  const providers = enabled.filter((p) => p.kind === "COURIER" || !zoneFailure);

  const [customer] = await db.select({ name: users.name, phone: users.phone, email: users.email }).from(users).where(eq(users.id, order.userId));
  const addr = order.addressId ? (await db.select().from(addresses).where(eq(addresses.id, order.addressId)))[0] : undefined;
  const snap = order.deliveryAddressSnapshot!;
  const lines = await db
    .select({ name: orderItems.productNameSnapshot, productId: orderItems.shopProductId, qty: orderItems.quantityMilli, total: orderItems.lineTotalPaise, hsn: orderItems.hsnCode })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));
  const pickup: DeliveryParty = {
    name: shop.name,
    phone: shop.phone,
    address: [shop.addressLine1, shop.addressLine2, shop.city].filter(Boolean).join(", "),
    pincode: shop.pincode,
    point: shopPoint,
    city: shop.city,
    state: shop.state ?? null,
    email: shop.email ?? null,
  };
  const drop: DeliveryParty = {
    name: addr?.recipientName ?? customer?.name ?? "Customer",
    phone: addr?.recipientPhone ?? customer?.phone ?? "",
    address: [snap.line1, snap.line2, snap.area, snap.landmark, snap.city].filter(Boolean).join(", "),
    pincode: snap.pincode ?? null,
    point: dropPoint,
    city: snap.city ?? null,
    state: (snap as { state?: string | null }).state ?? null,
    email: customer?.email ?? null,
  };
  const quoteReq: QuoteRequest = {
    pickup,
    drop,
    distanceM,
    shipment: {
      orderNumber: order.orderNumber,
      orderValuePaise: order.totalPaise,
      weightGrams: req.weightGrams,
      codPaise: order.paymentMethod === "COD" ? order.totalPaise : 0,
      requiresRefrigeration: req.refrigeration,
      fragile: req.fragile,
      itemCount: req.itemCount,
      parcelCategory: parcelCategoryForShopType(shop.shopType),
      items: lines.map((l) => {
        const units = Math.max(1, Math.round(l.qty / 1000));
        return { name: l.name, sku: l.productId ? l.productId.slice(0, 8) : null, units, pricePaise: Math.round(Number(l.total) / units), hsn: l.hsn ?? null };
      }),
    },
  };

  const now = new Date();
  const quoted = await Promise.all(
    providers.map(async (p) => {
      const covered = coverageRejection(p.coverage, { dropPincode: drop.pincode, cod: quoteReq.shipment.codPaise > 0, orderValuePaise: order.totalPaise, at: now });
      if (covered) return { p, quote: { serviceable: false, reason: covered } as QuoteResult };
      if (!circuitAllows(p, rules.circuitCooldownSeconds)) {
        return { p, quote: { serviceable: false, reason: "Paused after repeated failures (circuit open)." } as QuoteResult };
      }
      try {
        const quote = await callProvider(p, { operation: "quote", retries: 0, timeoutMs: Math.min(p.timeoutMs, rules.quoteTimeoutMs) }, (a, ctx) => a.quote(ctx, quoteReq));
        return { p, quote };
      } catch (error) {
        const msg = error instanceof ProviderError ? `${error.code}: ${error.message}` : "Quote failed.";
        return { p, quote: { serviceable: false, reason: msg } as QuoteResult };
      }
    }),
  );
  // A hyperlocal partner that prices the order but gives no ETA (Shiprocket Quick, 12-Dec-2026) gets the
  // promised time for this distance; without one rankCandidates drops it and nothing is ever booked.
  const hyperlocalEta = hyperlocalFallbackEta(distanceM, rules);
  const candidates: Candidate[] = [];
  for (const { p, quote } of quoted) {
    const etaFallback = p.kind === "COURIER" ? fallbackEtaMinutes(p.kind) : (hyperlocalEta ?? fallbackEtaMinutes(p.kind));
    const services = quote.serviceable && quote.services?.length ? quote.services : null;
    if (services) {
      for (const s of services) {
        const sq: QuoteResult = { serviceable: true, feePaise: s.feePaise, etaMinutes: s.etaMinutes ?? undefined };
        const reason = partnerRejection(p, sq, req, distanceM, rules.minReliabilityPercent, p.kind);
        candidates.push({
          channel: "EXTERNAL",
          providerCode: p.code,
          serviceId: s.serviceId,
          serviceName: s.serviceName,
          serviceable: reason == null,
          feePaise: s.feePaise,
          etaMinutes: s.etaMinutes ?? etaFallback,
          reliabilityX100: p.reliabilityX100,
          reason,
          score: null,
          priority: p.priority,
        });
      }
    } else {
      const reason = partnerRejection(p, quote, req, distanceM, rules.minReliabilityPercent, p.kind);
      candidates.push({
        channel: "EXTERNAL",
        providerCode: p.code,
        serviceId: null,
        serviceName: null,
        serviceable: reason == null,
        feePaise: quote.feePaise ?? null,
        etaMinutes: quote.etaMinutes ?? (quote.serviceable ? etaFallback : null),
        reliabilityX100: p.reliabilityX100,
        reason,
        score: null,
        priority: p.priority,
      });
    }
  }
  const ranked = rankCandidates(candidates, { fee: rules.weightFee, eta: rules.weightEta, reliability: rules.weightReliability });
  const scored = candidates.map((c) => ranked.find((r) => candidateKey(r) === candidateKey(c)) ?? c);
  const failure =
    providers.length === 0
      ? enabled.length > 0 && zoneFailure
        ? zoneFailure
        : "No delivery partner is enabled for this environment."
      : null;
  return { failure, providers, quoteReq, candidates: scored, ranked, zone };
}

async function allocateExternal(
  order: OrderRow,
  shop: ShopRow,
  shopPoint: { lat: number; lng: number },
  dropPoint: { lat: number; lng: number },
  distanceM: number,
  req: DeliveryRequirements,
  zone: DeliveryZone | null,
  options: AllocateOptions,
  candidates: Candidate[],
): Promise<AllocationResult> {
  const fail = (detail: string): AllocationResult => ({ outcome: "NO_CANDIDATE", channel: "EXTERNAL", providerCode: null, booking: null, detail, candidates });
  const set = await gatherPartnerQuotes(order, shop, shopPoint, dropPoint, distanceM, req, zone, options);
  if (set.failure) return fail(set.failure);
  candidates.push(...set.candidates);
  let ranked = set.ranked;
  if (options.preferred) {
    const want = candidateKey({ providerCode: options.preferred.providerCode, serviceId: options.preferred.serviceId });
    const first = ranked.find((c) => candidateKey(c) === want);
    if (first) ranked = [first, ...ranked.filter((c) => c !== first)];
  }
  if (ranked.length === 0) return fail("No delivery partner can take this order right now.");
  return bookRanked(order, shop, distanceM, req, set, ranked, options, candidates);
}

/** Books the first candidate that accepts; each failure moves to the next (never the same booking twice). */
async function bookRanked(
  order: OrderRow,
  shop: ShopRow,
  distanceM: number,
  req: DeliveryRequirements,
  set: PartnerQuoteSet,
  ranked: Candidate[],
  options: AllocateOptions,
  candidates: Candidate[],
): Promise<AllocationResult> {
  // Customer/shop/GoKesari split of the delivery cost, from the pricing rule (kept on the booking).
  const rule = await pricingRuleFor(set.zone?.id ?? null);
  const tried: string[] = [];
  for (const choice of ranked) {
    const provider = set.providers.find((p) => p.code === choice.providerCode)!;
    const adapter = adapterForProvider(provider);
    const label = choice.serviceName ? `${provider.name} (${choice.serviceName})` : provider.name;
    const pricing = rule
      ? priceDelivery(rule, { distanceM, weightGrams: req.weightGrams, basketPaise: order.subtotalPaise, express: order.deliveryWindow === "EXPRESS_30", at: new Date() })
      : null;
    const booking = await createBookingRow(order, provider, set.zone, distanceM, choice, pricing, options.actorId ?? null);
    if (!booking) {
      return { outcome: "SKIPPED", channel: "EXTERNAL", providerCode: null, booking: null, detail: "The order already has a live delivery (duplicate prevented).", candidates };
    }
    try {
      const bookReq: BookRequest = {
        ...set.quoteReq,
        idempotencyKey: booking.idempotencyKey,
        serviceId: choice.serviceId ?? null,
        serviceName: choice.serviceName ?? null,
        attempt: booking.attempt,
        shopId: shop.id,
        shopCode: shop.id.replace(/-/g, "").slice(0, 8).toUpperCase(),
      };
      if (adapter?.registerPickup) bookReq.pickupLocationName = await ensurePickupRegistered(provider, shop.id, bookReq, booking.row.id);
      const res = await callProvider(provider, { operation: "book", bookingId: booking.row.id, retries: adapter?.bookRetrySafe === false ? 0 : 2 }, (a, ctx) => a.book(ctx, bookReq));
      await db
        .update(deliveryBookings)
        .set({
          externalRef: res.externalRef,
          trackingUrl: res.trackingUrl ?? null,
          quotedFeePaise: res.feePaise ?? choice.feePaise,
          externalData: res.externalData ?? null,
          labelUrl: res.labelUrl ?? null,
          updatedAt: new Date(),
        })
        .where(eq(deliveryBookings.id, booking.row.id));
      const applied = await applyBookingUpdate(booking.row.id, {
        status: res.status === "CREATED" ? "SEARCHING" : res.status,
        source: "SYSTEM",
        note: `Booked with ${label} (score ${choice.score}).`,
        etaMinutes: res.etaMinutes ?? choice.etaMinutes,
      });
      return {
        outcome: "BOOKED",
        channel: "EXTERNAL",
        providerCode: provider.code,
        booking: applied.booking,
        detail: `Booked with ${label}${tried.length ? ` after ${tried.join(", ")} failed` : ""}.`,
        candidates,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Booking failed.";
      tried.push(label);
      await applyBookingUpdate(booking.row.id, { status: "FAILED", source: "SYSTEM", note: `Booking failed: ${msg}`, failureReason: msg }).catch(() => undefined);
    }
  }
  return { outcome: "ERROR", channel: "EXTERNAL", providerCode: null, booking: null, detail: `Every partner refused the booking (${tried.join(", ")}).`, candidates };
}

/** Registers the shop with the partner as a pickup point the first time; returns the name the partner knows. */
async function ensurePickupRegistered(provider: DeliveryProvider, shopId: string, bookReq: BookRequest, bookingId: string): Promise<string> {
  const [known] = await db
    .select({ name: deliveryPartnerPickups.externalName })
    .from(deliveryPartnerPickups)
    .where(and(eq(deliveryPartnerPickups.providerCode, provider.code), eq(deliveryPartnerPickups.shopId, shopId)));
  if (known) return known.name;
  const r = await callProvider(provider, { operation: "register_pickup", bookingId, retries: 1 }, (a, ctx) => a.registerPickup!(ctx, bookReq));
  await db
    .insert(deliveryPartnerPickups)
    .values({ providerCode: provider.code, shopId, externalName: r.externalName, externalId: r.externalId })
    .onConflictDoNothing();
  return r.externalName;
}

/** Creates the booking row under the order's row lock; null when a live delivery already exists. */
async function createBookingRow(
  order: OrderRow,
  provider: DeliveryProvider,
  zone: DeliveryZone | null,
  distanceM: number,
  choice: Candidate,
  pricing: ReturnType<typeof priceDelivery> | null,
  actorId: string | null,
): Promise<{ row: DeliveryBooking; idempotencyKey: string; attempt: number } | null> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ status: orders.status }).from(orders).where(eq(orders.id, order.id)).for("update");
    if (!locked || locked.status !== "READY") return null;
    const [riderJob] = await tx
      .select({ id: deliveryOrders.id })
      .from(deliveryOrders)
      .where(and(eq(deliveryOrders.orderId, order.id), inArray(deliveryOrders.status, ["OFFERED", "ACCEPTED", "PICKED_UP"])));
    if (riderJob) return null;
    const [live] = await tx
      .select({ id: deliveryBookings.id })
      .from(deliveryBookings)
      .where(and(eq(deliveryBookings.orderId, order.id), notInArray(deliveryBookings.status, [...TERMINAL_BOOKING_STATUSES])));
    if (live) return null;
    const earlier = await tx.select({ id: deliveryBookings.id, providerCode: deliveryBookings.providerCode }).from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id));
    const n = earlier.length + 1;
    const attempt = earlier.filter((b) => b.providerCode === provider.code).length + 1;
    const [row] = await tx
      .insert(deliveryBookings)
      .values({
        orderId: order.id,
        shopId: order.shopId,
        channel: "EXTERNAL",
        providerCode: provider.code,
        zoneId: zone?.id ?? null,
        status: "CREATED",
        idempotencyKey: `gk:${order.id}:${provider.code}:${n}`,
        distanceM,
        quotedFeePaise: choice.feePaise,
        serviceId: choice.serviceId ?? null,
        serviceName: choice.serviceName ?? null,
        // The rule's split of the delivery fee (customer / shop / GoKesari); what the partner charges GoKesari is quoted_fee_paise.
        pricing,
        createdBy: actorId,
      })
      .onConflictDoNothing()
      .returning();
    return row ? { row, idempotencyKey: row.idempotencyKey, attempt } : null;
  });
}

/**
 * Partner-first delivery (owner, 11-Dec-2026): when rule deliveryAllocation.channelOrder lists EXTERNAL and not
 * GOKESARI_RIDER, a ready order goes straight to the delivery partners (Shiprocket Quick…), never to GoKesari's
 * own riders. The shop delivers itself when it chose its own delivery (OWN_STAFF / PICKUP_ONLY), for a slot
 * order, or when no partner can take the order (the shop is told). Pure.
 */
export type PartnerFirstStep = "SHOP_DELIVERS" | "BOOK_PARTNER";
export function partnerFirstStep(shopDeliveryChoice: string | null | undefined, scheduled: boolean): PartnerFirstStep {
  if (shopDeliveryChoice === "OWN_STAFF" || shopDeliveryChoice === "PICKUP_ONLY") return "SHOP_DELIVERS";
  if (scheduled) return "SHOP_DELIVERS";
  return "BOOK_PARTNER";
}

/** Is partner-first delivery on (flag hdms_enabled + channelOrder without GOKESARI_RIDER)? */
export async function partnerFirstMode(): Promise<boolean> {
  if (!(await isFeatureEnabled("hdms_enabled", { districtCode: null }))) return false;
  const rules = await getRule("deliveryAllocation");
  return rules.channelOrder.includes("EXTERNAL") && !rules.channelOrder.includes("GOKESARI_RIDER");
}

/** Automatic partner tries per order (the first one at READY, then sweeps). */
export const PARTNER_FIRST_MAX_TRIES = 3;
/** Minutes between automatic sweep tries. */
export const PARTNER_FIRST_RETRY_MINUTES = 5;

/** Should a sweep try the partners again for this order? Pure. */
export function partnerRetryDue(trigger: string, previousTries: number, lastTryAt: Date | null, now: Date): boolean {
  if (trigger !== "SWEEP") return true;
  if (previousTries >= PARTNER_FIRST_MAX_TRIES) return false;
  return !lastTryAt || now.getTime() - lastTryAt.getTime() >= PARTNER_FIRST_RETRY_MINUTES * 60_000;
}

/**
 * Partner-first step for a READY order (called from dispatchReadyOrder instead of the GoKesari rider search).
 * Books the best partner; when none can take it, tells the shop once to deliver the order itself. Never throws.
 */
export async function bookPartnerFirst(orderId: string, trigger: "AUTO_READY" | "SWEEP" | "MANUAL_SHOP", actorId: string | null): Promise<AllocationResult | null> {
  try {
    const tries = await db
      .select({ at: deliveryAllocationRuns.createdAt })
      .from(deliveryAllocationRuns)
      .where(and(eq(deliveryAllocationRuns.orderId, orderId), inArray(deliveryAllocationRuns.trigger, ["AUTO_READY", "SWEEP", "MANUAL_SHOP"])))
      .orderBy(desc(deliveryAllocationRuns.createdAt));
    if (!partnerRetryDue(trigger, tries.length, tries[0]?.at ?? null, new Date())) return null;
    const result = await allocateOrder(orderId, trigger, { externalOnly: true, actorId });
    if (result.outcome !== "BOOKED") {
      const [order] = await db.select({ number: orders.orderNumber, shopId: orders.shopId }).from(orders).where(eq(orders.id, orderId));
      const [shop] = order ? await db.select({ ownerId: shops.ownerId }).from(shops).where(eq(shops.id, order.shopId)) : [];
      if (order && shop && result.outcome !== "SKIPPED") {
        const { notify, NOTIFICATION_TYPES } = await import("@/server/services/notifications");
        await notify({
          userId: shop.ownerId,
          type: NOTIFICATION_TYPES.DELIVERY_SEARCH_STOPPED,
          title: "Please deliver this order yourself",
          body: `Order ${order.number}: no delivery partner could take it (${result.detail}). Please deliver it yourself, or press "Find rider now" to ask the partners again.`,
          actionUrl: "/shop/orders",
          dedupeKey: `partner-first-none:${orderId}`,
        });
      }
    }
    return result;
  } catch (error) {
    console.error("[allocation] partner-first booking failed for order", orderId, error);
    return null;
  }
}

/**
 * After a partner booking ended before pickup (failed / cancelled by the partner), tries the next partner.
 * The same partner is not retried for this order.
 */
export async function reallocateAfterBookingEnded(booking: DeliveryBooking): Promise<AllocationResult | null> {
  if (booking.cancelledBy === "CUSTOMER" || booking.cancelledBy === "SHOP" || booking.cancelledBy === "ADMIN") return null;
  const previous = await db
    .select({ code: deliveryBookings.providerCode })
    .from(deliveryBookings)
    .where(and(eq(deliveryBookings.orderId, booking.orderId), inArray(deliveryBookings.status, ["FAILED", "CANCELLED"])));
  return allocateOrder(booking.orderId, "REALLOCATE", {
    externalOnly: true,
    excludeProviders: previous.map((p) => p.code).filter((c): c is NonNullable<typeof c> => Boolean(c)),
  });
}

/**
 * Hook from the GoKesari rider search (delivery-assignment.ts): no rider took the order after
 * `externalAfterRiderAttempts` attempts → book a delivery partner. Never throws.
 */
export async function maybeBookPartnerAfterRiderSearch(orderId: string, riderAttempts: number): Promise<AllocationResult | null> {
  try {
    if (!(await isFeatureEnabled("hdms_enabled", { districtCode: null }))) return null;
    const rules = await getRule("deliveryAllocation");
    if (!rules.channelOrder.includes("EXTERNAL")) return null;
    if (riderAttempts < rules.externalAfterRiderAttempts) return null;
    return await allocateOrder(orderId, "NO_INTERNAL_RIDER", { externalOnly: true });
  } catch (error) {
    console.error("[allocation] partner fallback failed for order", orderId, error);
    return null;
  }
}
