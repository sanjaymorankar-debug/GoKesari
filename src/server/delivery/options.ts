/**
 * One list of every way to deliver a ready order, compared on price, time and reliability
 * (docs/delivery-partner-hub-2026-11; flags hdms_enabled + delivery_options_compare_enabled; rule deliveryChoice).
 *
 *  - SHOP_RIDER: the shop's own delivery staff on duty (no GoKesari cost);
 *  - GOKESARI_RIDER: GoKesari's own riders free near the shop; cost = the rider pay plan for this trip
 *    (or the earnings engine when pay plans are off);
 *  - PARTNER: every switched-on partner's live quote — one line per service (each Shiprocket courier);
 *    Pico Xpress is listed with its contract price unknown.
 * "Best" follows the owner's policy (pure `rankOptions`). The shop taps a line, or Best is booked after
 * autoPickMinutes (cron). Choosing a partner books it first and keeps the other partners as fallback.
 * The customer's delivery fee never changes with the option: it comes from the pricing rules.
 */
import { and, eq, isNull, lte, sql } from "drizzle-orm";

import { conflict, notFound } from "@/lib/errors";
import { parseCoordinates } from "@/lib/geo/haversine";
import { availableSlotDays } from "@/lib/fulfilment-options";
import { db } from "@/server/db";
import {
  deliveryOptionSets,
  type DeliveryOptionLine,
  type DeliveryOptionSet,
} from "@/server/db/hdms-schema";
import { orderFulfilmentArrangements, orders, shopDeliveryStaff, shops, type UserRole } from "@/server/db/schema";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { getRule } from "@/server/services/settings";

import { allocateOrder, candidateKey, etaBandMinutes, gatherPartnerQuotes, isScheduledOrder, priorityKey, requirementsForOrder } from "./allocation";
import { liveBookingForOrder } from "./bookings";
import { haversineMeters, parsePoint, ROAD_FACTOR } from "./geo";
import { availableStaffWhere, getStaffDutyRule } from "./staff-duty";
import { zoneForPoint } from "./zones";

export interface DeliveryChoicePolicy {
  mode: "BALANCED" | "CHEAPEST" | "FASTEST";
  preferOwnRiders: boolean;
  ownRiderMarginPaise: number;
  ownRiderMarginPercent: number;
  preferShopRiders: boolean;
  autoPickMinutes: number;
  shopCanChoose: boolean;
  quoteValidMinutes: number;
}

/** GoKesari's own riders' reliability used in the score (they are not quoted by a partner). */
const OWN_RIDER_RELIABILITY = 95;

/**
 * Scores every available line and marks one Best. Pure.
 *  - the shop's own rider is Best when the shop delivers with its own staff and preferShopRiders;
 *  - else a free GoKesari rider is Best unless a priced partner is cheaper by more than BOTH margins;
 *  - else the top line by mode (BALANCED uses the fee / ETA / reliability weights); when that is a partner, the
 *    partner with the lowest priority number is Best instead (owner 11-Dec-2026: Shiprocket Quick first).
 * Lines with no price (shop rider, Pico) are never Best by price; they can still be chosen.
 */
export function rankOptions(
  lines: DeliveryOptionLine[],
  policy: Pick<DeliveryChoicePolicy, "mode" | "preferOwnRiders" | "ownRiderMarginPaise" | "ownRiderMarginPercent" | "preferShopRiders">,
  weights: { fee: number; eta: number; reliability: number },
  shopPrefersOwnStaff: boolean,
): DeliveryOptionLine[] {
  const out = lines.map((l) => ({ ...l, score: null as number | null, best: false }));
  const priced = out.filter((l) => l.available && l.costPaise != null && l.etaMinutes != null);
  if (priced.length) {
    const minFee = Math.max(1, Math.min(...priced.map((l) => l.costPaise!)));
    const minEta = Math.max(1, Math.min(...priced.map((l) => l.etaMinutes!)));
    const w = policy.mode === "CHEAPEST" ? { fee: 1, eta: 0, reliability: 0 } : policy.mode === "FASTEST" ? { fee: 0, eta: 1, reliability: 0 } : weights;
    const total = w.fee + w.eta + w.reliability || 1;
    for (const l of priced) {
      const s = (w.fee * (minFee / Math.max(1, l.costPaise!)) + w.eta * (minEta / Math.max(1, l.etaMinutes!)) + w.reliability * ((l.reliabilityPercent ?? 0) / 100)) / total;
      l.score = Math.round(s * 10000) / 10000;
    }
  }
  const byScore = [...priced].sort((a, b) => b.score! - a.score! || a.costPaise! - b.costPaise!);
  // Owner 11-Dec-2026: among partners, the lowest priority number is Best (Shiprocket Quick); the rest are fallbacks.
  const byPriority = (ls: DeliveryOptionLine[]) =>
    [...ls].sort((a, b) => priorityKey(a.partnerPriority) - priorityKey(b.partnerPriority) || b.score! - a.score! || a.costPaise! - b.costPaise!);
  const topByMode = byScore[0]?.kind === "PARTNER" ? byPriority(byScore.filter((l) => l.kind === "PARTNER"))[0] : byScore[0];
  let best: DeliveryOptionLine | undefined;
  const shopRider = out.find((l) => l.kind === "SHOP_RIDER" && l.available);
  if (policy.preferShopRiders && shopPrefersOwnStaff && shopRider) best = shopRider;
  const own = priced.find((l) => l.kind === "GOKESARI_RIDER");
  if (!best && policy.preferOwnRiders && own) {
    const partnerCheapest = priced.filter((l) => l.kind === "PARTNER").sort((a, b) => a.costPaise! - b.costPaise!)[0];
    const saving = partnerCheapest ? own.costPaise! - partnerCheapest.costPaise! : 0;
    const beats = partnerCheapest && saving > policy.ownRiderMarginPaise && saving * 100 > own.costPaise! * policy.ownRiderMarginPercent;
    if (!beats) best = own;
  }
  best ??= topByMode ?? out.find((l) => l.available);
  if (best) best.best = true;
  // Best first, then priced by score, then the rest available, then the unavailable.
  const rank = (l: DeliveryOptionLine) => (l.best ? 0 : !l.available ? 3 : l.score != null ? 1 : 2);
  const prio = (l: DeliveryOptionLine) => (l.kind === "PARTNER" ? priorityKey(l.partnerPriority) : 0);
  return out.sort(
    (a, b) => rank(a) - rank(b) || prio(a) - prio(b) || (b.score ?? 0) - (a.score ?? 0) || (a.costPaise ?? Infinity) - (b.costPaise ?? Infinity),
  );
}

export interface DeliveryOptionsView {
  enabled: boolean;
  /** Why no list is shown (not ready, already on its way, flag off…). */
  reason: string | null;
  options: DeliveryOptionLine[];
  bestKey: string | null;
  shopCanChoose: boolean;
  autoPickAt: string | null;
  chosenKey: string | null;
  chosenAt: string | null;
  autoPicked: boolean;
  outcome: string | null;
  detail: string | null;
  shownAt: string | null;
  /** The partner booking made from this list (label to print, tracking link). */
  booking: { providerName: string; serviceName: string | null; status: string; labelUrl: string | null; trackingUrl: string | null; externalRef: string | null } | null;
}

const off = (reason: string): DeliveryOptionsView => ({
  enabled: false,
  reason,
  options: [],
  bestKey: null,
  shopCanChoose: true,
  autoPickAt: null,
  chosenKey: null,
  chosenAt: null,
  autoPicked: false,
  outcome: null,
  detail: null,
  shownAt: null,
  booking: null,
});

function toView(set: DeliveryOptionSet, shopCanChoose: boolean): DeliveryOptionsView {
  return {
    enabled: true,
    reason: null,
    options: set.options,
    bestKey: set.bestKey,
    shopCanChoose,
    autoPickAt: set.chosenAt ? null : (set.autoPickAt?.toISOString() ?? null),
    chosenKey: set.chosenKey,
    chosenAt: set.chosenAt?.toISOString() ?? null,
    autoPicked: set.autoPicked,
    outcome: set.outcome,
    detail: set.detail,
    shownAt: set.shownAt.toISOString(),
    booking: null,
  };
}

async function withBooking(view: DeliveryOptionsView, orderId: string): Promise<DeliveryOptionsView> {
  if (!view.chosenAt) return view;
  const { deliveryBookings, deliveryProviders } = await import("@/server/db/hdms-schema");
  const { desc } = await import("drizzle-orm");
  const [row] = await db
    .select({ b: deliveryBookings, name: deliveryProviders.name })
    .from(deliveryBookings)
    .leftJoin(deliveryProviders, eq(deliveryProviders.code, deliveryBookings.providerCode))
    .where(eq(deliveryBookings.orderId, orderId))
    .orderBy(desc(deliveryBookings.createdAt))
    .limit(1);
  if (!row) return view;
  const { BOOKING_STATUS_LABELS } = await import("./bookings");
  const https = (u: string | null) => (u && /^https:\/\//.test(u) ? u : null);
  return {
    ...view,
    booking: {
      providerName: row.name ?? row.b.providerCode ?? "Delivery partner",
      serviceName: row.b.serviceName,
      status: BOOKING_STATUS_LABELS[row.b.status],
      labelUrl: https(row.b.labelUrl),
      trackingUrl: https(row.b.trackingUrl),
      externalRef: row.b.externalRef,
    },
  };
}

export async function optionsCompareEnabled(): Promise<boolean> {
  return (await isFeatureEnabled("hdms_enabled", { districtCode: null })) && (await isFeatureEnabled("delivery_options_compare_enabled", { districtCode: null }));
}

/** What the rider pay plan (or the earnings engine) would pay a GoKesari rider for this trip. */
export async function ownRiderCostPaise(shop: { city: string; latitude: string | null; longitude: string | null }, legKm: number, subtotalPaise: number, riderPoint: { latitude: number; longitude: number } | null): Promise<number | null> {
  const { payPlansEnabled, loadQuoteKit, quoteWithKit } = await import("@/server/services/rider-pay-plans");
  if (await payPlansEnabled()) {
    const kit = await loadQuoteKit();
    const q = quoteWithKit(kit, { shop: { city: shop.city, point: parseCoordinates(shop.latitude, shop.longitude) }, legKm, riderPoint });
    if (q) return q.quote.quotePaise;
  }
  const { previewEarning } = await import("@/server/services/delivery-earnings");
  const p = await previewEarning({ distanceKm: legKm, orderSubtotalPaise: subtotalPaise, at: new Date() }).catch(() => null);
  return p?.totalPaise ?? null;
}

/** Why the list cannot be shown for this order now, or null. */
async function blockedReason(orderId: string): Promise<string | null> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) return "Order not found.";
  if (order.status !== "READY") return "The list appears when the order is marked ready.";
  if (!order.deliveryAddressSnapshot) return "Pickup order: no delivery.";
  if (order.addressPendingSince) return "Waiting for the customer's delivery location.";
  if (await isScheduledOrder(order)) return "Scheduled delivery: handled by its own slot.";
  const [plan] = await db.select({ option: orderFulfilmentArrangements.option, partner: orderFulfilmentArrangements.externalPartner }).from(orderFulfilmentArrangements).where(eq(orderFulfilmentArrangements.orderId, orderId));
  if (plan && plan.option !== "GOKESARI_PARTNER") return plan.option === "PICKUP" ? "Pickup order: no delivery." : "The shop delivers this order itself.";
  if (plan?.partner === "PICO") return "Booked with the gokesari.com delivery partner (Pico Xpress).";
  if (await liveBookingForOrder(orderId)) return "A delivery partner already carries this order.";
  const { deliveryOrders } = await import("@/server/db/schema");
  const [job] = await db
    .select({ status: deliveryOrders.status })
    .from(deliveryOrders)
    .where(and(eq(deliveryOrders.orderId, orderId), sql`${deliveryOrders.status} IN ('OFFERED','ACCEPTED','PICKED_UP')`));
  if (job) return job.status === "OFFERED" ? "A GoKesari rider is being asked." : "A GoKesari rider has this order.";
  // A rider search already running (an offer broadcast to every rider nearby, or automatic retries — e.g. an
  // order made ready before the list was switched on): booking another way now could send two riders.
  const { getRiderSearchStatus } = await import("@/server/services/delivery-assignment");
  const search = await getRiderSearchStatus(orderId);
  if (search.state === "OFFERED" || search.state === "ASSIGNED") return "A GoKesari rider is being asked.";
  if (search.state === "SEARCHING" && search.attempts > 0) return "A GoKesari rider search is running for this order.";
  return null;
}

/** The options list for a ready order: the saved one while fresh, else a new one (prices asked again). */
export async function getDeliveryOptions(orderId: string, options: { refresh?: boolean } = {}): Promise<DeliveryOptionsView> {
  if (!(await optionsCompareEnabled())) return off("Delivery options comparison is off.");
  const policy = (await getRule("deliveryChoice")) as DeliveryChoicePolicy;
  const [existing] = await db.select().from(deliveryOptionSets).where(eq(deliveryOptionSets.orderId, orderId));
  if (existing?.chosenAt) return withBooking(toView(existing, policy.shopCanChoose), orderId);
  const blocked = await blockedReason(orderId);
  if (blocked) return { ...off(blocked), enabled: true };
  const fresh = existing && Date.now() - existing.shownAt.getTime() < policy.quoteValidMinutes * 60_000;
  if (existing && fresh && !options.refresh) return toView(existing, policy.shopCanChoose);
  const set = await computeOptions(orderId, policy, existing ?? null);
  if (!policy.shopCanChoose && set.bestKey) {
    await chooseDeliveryOption(orderId, set.bestKey, null, { auto: true });
    const [after] = await db.select().from(deliveryOptionSets).where(eq(deliveryOptionSets.orderId, orderId));
    return withBooking(toView(after ?? set, false), orderId);
  }
  return toView(set, policy.shopCanChoose);
}

async function computeOptions(orderId: string, policy: DeliveryChoicePolicy, existing: DeliveryOptionSet | null): Promise<DeliveryOptionSet> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("Order");
  const [shop] = await db.select().from(shops).where(eq(shops.id, order.shopId));
  if (!shop) throw notFound("Shop");
  const shopPoint = parsePoint(shop.latitude, shop.longitude);
  const snap = order.deliveryAddressSnapshot;
  const dropPoint = parsePoint(snap?.latitude, snap?.longitude);
  const lines: DeliveryOptionLine[] = [];
  const alloc = await getRule("deliveryAllocation");
  if (!shopPoint || !dropPoint) {
    lines.push(line({ key: "none", kind: "PARTNER", label: "Delivery", available: false, reason: "Shop or delivery address has no verified location." }));
  } else {
    const distanceM = Math.round(haversineMeters(shopPoint, dropPoint) * ROAD_FACTOR);
    const band = etaBandMinutes(distanceM, alloc.etaBands);
    const localEta = band ? band.max + alloc.pickupBufferMinutes : null;

    // 1. The shop's own riders on duty.
    const staff = await db
      .select({ id: shopDeliveryStaff.id, name: shopDeliveryStaff.name })
      .from(shopDeliveryStaff)
      .where(availableStaffWhere(shop.id, await getStaffDutyRule()));
    lines.push(
      line({
        key: "SHOP_RIDER",
        kind: "SHOP_RIDER",
        label: staff.length ? `Your rider (${staff[0].name})` : "Your own rider",
        available: staff.length > 0,
        reason: staff.length ? null : "None of your delivery staff is on duty.",
        etaMinutes: localEta,
        // The shop rider's private delivery link does not share GPS (yet): status only.
        liveMap: false,
      }),
    );

    // 2. GoKesari's own riders free near the shop (none in partner-first mode, owner 11-Dec-2026).
    const { findEligiblePartnersNearShop } = await import("@/server/services/delivery-eligibility");
    const { partnerFirstMode } = await import("./allocation");
    const near = (await partnerFirstMode()) ? [] : await findEligiblePartnersNearShop(
      { latitude: shopPoint.lat, longitude: shopPoint.lng },
      db,
      { dropCoords: { latitude: dropPoint.lat, longitude: dropPoint.lng }, societyId: order.societyId },
    ).catch(() => []);
    const free = near.filter((c) => c.activeCount === 0).sort((a, b) => a.distanceToShopKm - b.distanceToShopKm);
    const nearest = free[0]?.partner ?? null;
    const riderPoint = nearest ? parseCoordinates(nearest.lastLocationLatitude, nearest.lastLocationLongitude) : null;
    const ownCost = free.length ? await ownRiderCostPaise(shop, distanceM / 1000, order.subtotalPaise, riderPoint).catch(() => null) : null;
    const firstMileMin = free[0] ? Math.round(free[0].distanceToShopKm * 3) : 0;
    lines.push(
      line({
        key: "GOKESARI_RIDER",
        kind: "GOKESARI_RIDER",
        label: free.length > 1 ? `GoKesari rider (${free.length} free nearby)` : "GoKesari rider",
        available: free.length > 0,
        reason: free.length ? null : "No GoKesari rider is free nearby right now.",
        costPaise: ownCost,
        etaMinutes: localEta != null ? localEta + firstMileMin : null,
        reliabilityPercent: OWN_RIDER_RELIABILITY,
        liveMap: true,
      }),
    );

    // 3. Every switched-on partner (each service of it on its own line).
    const req = await requirementsForOrder(orderId);
    const zone = await zoneForPoint(shopPoint);
    const quotes = await gatherPartnerQuotes(order, shop, shopPoint, dropPoint, distanceM, req, zone).catch((error: unknown) => ({
      failure: error instanceof Error ? error.message : "Partners could not be asked.",
      providers: [],
      candidates: [],
    }));
    const names = new Map(quotes.providers.map((p) => [p.code, p]));
    for (const c of quotes.candidates) {
      const p = names.get(c.providerCode ?? "");
      const courier = p?.kind === "COURIER";
      lines.push(
        line({
          key: `PARTNER:${candidateKey(c)}`,
          kind: "PARTNER",
          label: c.serviceName ? `${p?.name ?? c.providerCode} · ${c.serviceName}` : (p?.name ?? c.providerCode ?? "Partner"),
          providerCode: c.providerCode,
          providerKind: p?.kind ?? null,
          serviceId: c.serviceId ?? null,
          serviceName: c.serviceName ?? null,
          available: c.serviceable,
          reason: c.reason,
          costPaise: c.feePaise,
          etaMinutes: c.etaMinutes,
          reliabilityPercent: c.reliabilityX100 != null ? Math.round(c.reliabilityX100 / 100) : null,
          // Courier companies share scans, not van GPS: a timeline instead of a map.
          liveMap: !courier,
          partnerPriority: p?.priority ?? null,
        }),
      );
    }

    // 4. Pico Xpress (contract price, booked through its own flow).
    const pico = await import("@/server/delivery/pico/service");
    if (await pico.picoEnabled().catch(() => false)) {
      const po = await pico.picoOptionForOrder(orderId).catch(() => null);
      if (po?.enabled) {
        lines.push(
          line({
            key: "PICO",
            kind: "PARTNER",
            label: "gokesari.com delivery partner (Pico Xpress)",
            providerCode: "PICO",
            providerKind: "HYPERLOCAL",
            available: po.available,
            reason: po.available ? null : po.reason,
            etaMinutes: localEta,
            liveMap: true,
          }),
        );
      }
    }
  }
  const shopPrefersOwnStaff = shop.deliveryChoice === "OWN_STAFF";
  const ranked = rankOptions(lines, policy, { fee: alloc.weightFee, eta: alloc.weightEta, reliability: alloc.weightReliability }, shopPrefersOwnStaff);
  const best = ranked.find((l) => l.best) ?? null;
  const now = new Date();
  const values = {
    orderId,
    shopId: order.shopId,
    options: ranked,
    bestKey: best?.key ?? null,
    policy: { mode: policy.mode, preferOwnRiders: policy.preferOwnRiders, ownRiderMarginPaise: policy.ownRiderMarginPaise, ownRiderMarginPercent: policy.ownRiderMarginPercent },
    shownAt: now,
    // The auto-pick clock starts at the first list, not at every refresh.
    autoPickAt: best && policy.autoPickMinutes > 0 ? (existing?.autoPickAt ?? new Date(now.getTime() + policy.autoPickMinutes * 60_000)) : null,
    chosenKey: null,
    chosenBy: null,
    chosenAt: null,
    autoPicked: false,
    outcome: null,
    detail: null,
    updatedAt: now,
  };
  const [row] = await db.insert(deliveryOptionSets).values(values).onConflictDoUpdate({ target: deliveryOptionSets.orderId, set: values }).returning();
  return row;
}

function line(l: Partial<DeliveryOptionLine> & Pick<DeliveryOptionLine, "key" | "kind" | "label" | "available">): DeliveryOptionLine {
  return {
    providerCode: null,
    providerKind: null,
    serviceId: null,
    serviceName: null,
    reason: null,
    costPaise: null,
    etaMinutes: null,
    reliabilityPercent: null,
    score: null,
    best: false,
    liveMap: false,
    ...l,
  };
}

export interface ChooseActor {
  id: string;
  role: UserRole;
  email?: string;
  name?: string | null;
}

/**
 * Books the chosen line (the shop's tap, or Best after the wait). Claimed once: a second tap or the cron
 * racing the shop gets the first choice's result. A failed partner booking falls back to the next partner.
 */
export async function chooseDeliveryOption(orderId: string, key: string, actor: ChooseActor | null, options: { auto?: boolean } = {}): Promise<DeliveryOptionsView> {
  const policy = (await getRule("deliveryChoice")) as DeliveryChoicePolicy;
  const [set] = await db.select().from(deliveryOptionSets).where(eq(deliveryOptionSets.orderId, orderId));
  if (!set) throw conflict("Open the delivery options first.");
  if (set.chosenAt) return toView(set, policy.shopCanChoose);
  const opt = set.options.find((o) => o.key === key);
  if (!opt) throw notFound("Delivery option");
  if (!opt.available) throw conflict(opt.reason ?? "This option is not available.");
  const blocked = await blockedReason(orderId);
  if (blocked) throw conflict(blocked);
  const [claimed] = await db
    .update(deliveryOptionSets)
    .set({ chosenKey: key, chosenBy: actor?.id ?? null, chosenAt: new Date(), autoPicked: Boolean(options.auto), outcome: "BOOKING", updatedAt: new Date() })
    .where(and(eq(deliveryOptionSets.orderId, orderId), isNull(deliveryOptionSets.chosenAt)))
    .returning();
  if (!claimed) {
    const [now] = await db.select().from(deliveryOptionSets).where(eq(deliveryOptionSets.orderId, orderId));
    return withBooking(toView(now!, policy.shopCanChoose), orderId);
  }

  let outcome = "ERROR";
  let detail = "";
  try {
    // An automatic choice acts as the shop owner (plans need a person; the audit shows "auto" on the list).
    const sysActor: ChooseActor = actor ?? (await shopOwnerActor(set.shopId));
    if (opt.kind === "SHOP_RIDER") {
      const { planFulfilment, getSlotRules } = await import("@/server/services/fulfilment-options");
      const [staff] = await db
        .select({ id: shopDeliveryStaff.id, name: shopDeliveryStaff.name })
        .from(shopDeliveryStaff)
        .where(availableStaffWhere(set.shopId, await getStaffDutyRule()));
      if (!staff) throw conflict("None of your delivery staff is on duty now.");
      const slot = availableSlotDays(await getSlotRules())[0]?.slots[0];
      if (!slot) throw conflict("No delivery slot is open now.");
      await planFulfilment(orderId, { option: "SHOP_DELIVERY", slotKey: slot.key, staffId: staff.id }, sysActor);
      outcome = "SHOP_RIDER";
      detail = `${staff.name} delivers it; the customer gives them the delivery code.`;
    } else if (opt.kind === "GOKESARI_RIDER") {
      const { dispatchReadyOrder } = await import("@/server/services/delivery-assignment");
      // A deliberate choice (the shop's or the automatic pick): straight to the rider search.
      const offer = await dispatchReadyOrder(orderId, { id: sysActor.id, role: sysActor.role }, "SHOP_MANUAL");
      if (offer) {
        outcome = "GOKESARI_RIDER";
        detail = "Offered to the nearest free GoKesari rider.";
      } else {
        // No rider took it: fall back to the partners, best first.
        const r = await allocateOrder(orderId, "MANUAL_SHOP", { actorId: actor?.id ?? null, externalOnly: true });
        outcome = r.outcome === "BOOKED" ? "PARTNER" : r.outcome;
        detail = r.outcome === "BOOKED" ? `No GoKesari rider was free. ${r.detail}` : `No GoKesari rider was free; ${r.detail}`;
      }
    } else if (opt.key === "PICO") {
      const { planFulfilment, getSlotRules } = await import("@/server/services/fulfilment-options");
      const slot = availableSlotDays(await getSlotRules())[0]?.slots[0];
      if (!slot) throw conflict("No delivery slot is open now.");
      const r = await planFulfilment(orderId, { option: "GOKESARI_PARTNER", slotKey: slot.key, partner: "PICO" }, sysActor);
      outcome = r.pico?.booked ? "PARTNER" : "ERROR";
      detail = r.pico?.booked ? `Booked with Pico Xpress (AWB ${r.pico.awbNumber}).` : `Pico Xpress was not booked: ${r.pico && !r.pico.booked ? r.pico.error : "unknown"}`;
    } else {
      const r = await allocateOrder(orderId, "MANUAL_SHOP", {
        actorId: actor?.id ?? null,
        externalOnly: true,
        preferred: { providerCode: opt.providerCode!, serviceId: opt.serviceId },
      });
      outcome = r.outcome === "BOOKED" ? "PARTNER" : r.outcome;
      detail = r.detail;
    }
  } catch (error) {
    outcome = "ERROR";
    detail = error instanceof Error ? error.message : "Could not book this option.";
  }
  const failed = outcome !== "PARTNER" && outcome !== "SHOP_RIDER" && outcome !== "GOKESARI_RIDER";
  const [row] = await db
    .update(deliveryOptionSets)
    .set({
      outcome,
      detail: detail.slice(0, 500),
      // A failed choice frees the list again so the shop can pick another option.
      ...(failed ? { chosenAt: null, chosenKey: null, chosenBy: null, autoPicked: false, autoPickAt: null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(deliveryOptionSets.orderId, orderId))
    .returning();
  return withBooking(toView(row, policy.shopCanChoose), orderId);
}

async function shopOwnerActor(shopId: string): Promise<ChooseActor> {
  const { users } = await import("@/server/db/schema");
  const [row] = await db.select({ id: users.id, role: users.role }).from(shops).innerJoin(users, eq(users.id, shops.ownerId)).where(eq(shops.id, shopId));
  if (!row) throw notFound("Shop owner");
  return { id: row.id, role: row.role };
}

/**
 * True while an automatic rider offer must wait for the delivery choice (flag on, list shown, nothing chosen).
 * Builds the list on the first call (the order was just marked ready), which starts the auto-pick clock.
 */
export async function holdDispatchForChoice(orderId: string, trigger: string): Promise<boolean> {
  if (trigger === "SHOP_MANUAL") return false;
  if (!(await optionsCompareEnabled())) return false;
  const [set] = await db.select({ chosenAt: deliveryOptionSets.chosenAt }).from(deliveryOptionSets).where(eq(deliveryOptionSets.orderId, orderId));
  if (set?.chosenAt) return false;
  const view = await getDeliveryOptions(orderId).catch((error: unknown) => {
    console.error("[delivery-options] could not build the list; dispatch goes on as before", orderId, error);
    return null;
  });
  if (!view || !view.enabled || view.reason || view.chosenAt) return false;
  return true;
}

/** Cron: books Best for lists the shop left unanswered past autoPickMinutes. */
export async function autoPickDueOptions(limit = 20): Promise<{ picked: number; skipped: number }> {
  if (!(await optionsCompareEnabled())) return { picked: 0, skipped: 0 };
  const due = await db
    .select()
    .from(deliveryOptionSets)
    .where(and(isNull(deliveryOptionSets.chosenAt), lte(deliveryOptionSets.autoPickAt, new Date())))
    .limit(limit);
  let picked = 0;
  let skipped = 0;
  for (const set of due) {
    try {
      // Prices may be stale: ask again, then book the new Best.
      const fresh = await getDeliveryOptions(set.orderId, { refresh: true });
      if (fresh.chosenAt || !fresh.bestKey || fresh.reason) {
        if (fresh.reason) await db.update(deliveryOptionSets).set({ autoPickAt: null }).where(eq(deliveryOptionSets.orderId, set.orderId));
        skipped++;
        continue;
      }
      const r = await chooseDeliveryOption(set.orderId, fresh.bestKey, null, { auto: true });
      if (r.chosenAt) picked++;
      else skipped++;
    } catch (error) {
      skipped++;
      await db.update(deliveryOptionSets).set({ autoPickAt: null, detail: `Automatic choice failed: ${error instanceof Error ? error.message : "error"}`.slice(0, 500) }).where(eq(deliveryOptionSets.orderId, set.orderId));
    }
  }
  return { picked, skipped };
}
