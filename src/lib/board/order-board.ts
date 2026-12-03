/**
 * Shop order board (docs/shop-order-board-2026-12, flag shop_order_board_enabled): the stage tabs and the
 * one big next-step button on each order card. Pure functions over the EXISTING order statuses
 * (lib/state-machines.ts ORDER_TRANSITIONS) — no new status; the server's checks on the existing APIs
 * (/api/orders/:id/fulfilment, /status, /assign) still decide what is allowed. Safe in server, client
 * and test code.
 */

/** Tabs, left to right. "new" first: an order must be accepted before anything else happens. */
export const BOARD_STAGES = ["new", "preparing", "ready", "out", "scheduled", "completed"] as const;
export type BoardStage = (typeof BOARD_STAGES)[number];

/** Which existing statuses each tab shows (scheduled orders are taken out of preparing/ready, see boardStageOf). */
export const BOARD_STAGE_STATUSES: Record<Exclude<BoardStage, "scheduled" | "completed">, readonly string[]> = {
  new: ["CONFIRMED"],
  preparing: ["ACCEPTED", "PREPARING"],
  ready: ["READY", "ASSIGNED"],
  // FAILED and RETURNED still need the shop (retry, take back, refund): they stay in view here.
  out: ["PICKED_UP", "OUT_FOR_DELIVERY", "FAILED", "RETURNED"],
};

/** Not yet an order for the shop (payment not finished): never on the board. */
export const OFF_BOARD_STATUSES = ["PENDING", "PAYMENT_FAILED", "WALLET_INSUFFICIENT"] as const;

/** A scheduled order moves to its working tab this long before its slot starts. */
export const SCHEDULED_LEAD_MS = 2 * 60 * 60 * 1000;

export interface BoardOrderTiming {
  status: string;
  /** The delivery slot the customer chose (ISO or Date), if any. */
  scheduledSlotStart?: string | Date | null;
  /** A later delivery day (YYYY-MM-DD), if any. */
  deliveryDate?: string | null;
}

/** Today's date in India, YYYY-MM-DD. */
export function istDate(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** True when an accepted order is for later: its slot starts more than 2 hours away, or its day is after today (IST). */
export function isScheduledForLater(order: BoardOrderTiming, now: Date): boolean {
  if (order.scheduledSlotStart) {
    const start = new Date(order.scheduledSlotStart).getTime();
    if (Number.isFinite(start)) return start - now.getTime() > SCHEDULED_LEAD_MS;
  }
  if (order.deliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(order.deliveryDate)) return order.deliveryDate > istDate(now);
  return false;
}

/** The tab an order is on, or null when it is not on the board at all. */
export function boardStageOf(order: BoardOrderTiming, now: Date = new Date()): BoardStage | null {
  if ((OFF_BOARD_STATUSES as readonly string[]).includes(order.status)) return null;
  // A new order always waits in New, even when it is for later: it must be accepted in time.
  if (BOARD_STAGE_STATUSES.new.includes(order.status)) return "new";
  if (BOARD_STAGE_STATUSES.preparing.includes(order.status) || order.status === "READY") {
    if (isScheduledForLater(order, now)) return "scheduled";
  }
  for (const stage of ["preparing", "ready", "out"] as const) {
    if (BOARD_STAGE_STATUSES[stage].includes(order.status)) return stage;
  }
  return "completed";
}

/** Counts per tab, for the tab badges. */
export function countByStage(orders: readonly BoardOrderTiming[], now: Date = new Date()): Record<BoardStage, number> {
  const counts = Object.fromEntries(BOARD_STAGES.map((s) => [s, 0])) as Record<BoardStage, number>;
  for (const o of orders) {
    const s = boardStageOf(o, now);
    if (s) counts[s] += 1;
  }
  return counts;
}

/** No tab chosen: the first working tab with orders, else Preparing (the owner's default view). */
export function defaultStage(counts: Record<BoardStage, number>): BoardStage {
  return (["new", "preparing", "ready", "out", "scheduled"] as const).find((s) => counts[s] > 0) ?? "preparing";
}

/** "Enter order no. to find it": digits/letters of the order number, ignoring "#", spaces and case. */
export function normaliseOrderQuery(q: unknown): string {
  const v = Array.isArray(q) ? q[0] : q;
  return typeof v === "string" ? v.replace(/[^0-9a-z]/gi, "").toUpperCase().slice(0, 40) : "";
}

export function matchesOrderQuery(orderNumber: string, query: string): boolean {
  if (!query) return true;
  return orderNumber.replace(/[^0-9a-z]/gi, "").toUpperCase().includes(query);
}

/** "+919876543210", "9876543210" or "09876543210" → "+919876543210"; anything else → null. */
export function dialableIndianPhone(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}

/* ------------------------------------------------------------ the one big button */

export type BoardActionKey =
  | "accept"
  | "startPreparing"
  | "markReady"
  | "findRider"
  | "dispatched"
  | "delivered";

/** What the big button does: a call to an existing API, or a state shown on a disabled button. */
export type BoardAction =
  | { kind: "fulfil"; key: BoardActionKey; body: { action: "accept" | "start" | "ready" } }
  | { kind: "status"; key: BoardActionKey; to: "OUT_FOR_DELIVERY" | "DELIVERED" }
  | { kind: "assign"; key: BoardActionKey }
  | { kind: "state"; key: BoardStateKey }
  | { kind: "details"; key: BoardStateKey };

export type BoardStateKey =
  | "waitingCustomer"
  | "choosePlan"
  | "findingRider"
  | "riderComing"
  | "withRider"
  | "chooseDelivery"
  | "needsAttention"
  | "delivered"
  | "cancelled"
  | "refunded"
  | "closed";

export interface BoardActionInput {
  status: string;
  /** The shop delivers (GoKesari riders / partners can be booked for it). */
  deliveryAvailable: boolean;
  /** Fulfilment planner on: a PREPARING order is marked ready through its plan. */
  plannerEnabled: boolean;
  /** The order's fulfilment plan, if one was made ("GOKESARI_PARTNER", "PICKUP", "SHOP_STAFF"…). */
  planOption: string | null;
  /** flow_f3: Ready may be pressed straight from Accepted. */
  packFromAccepted: boolean;
  /** A substitute is waiting for the customer's answer. */
  waitingOnCustomer: boolean;
  /** GoKesari rider assignment status (delivery_orders), if any. */
  riderStatus: string | null;
  /** The automatic rider search state for a READY order, if any. */
  riderSearchState: string | null;
  /** A delivery partner / courier booking (Shadowfax, Pico…) is live on the order. */
  courierLive: boolean;
}

const RIDER_HOLDING = ["OFFERED", "ACCEPTED", "PICKED_UP"];

/**
 * The next step for the shop, mirroring the buttons the old queue offered for the same status and the
 * same server rules (a rider or courier holding the order completes it, not the shop). Anything the one
 * button cannot do (reject, substitutes, planner, retry or return a failed delivery) stays in the card's
 * "More actions", which is the full order panel.
 */
export function boardActionFor(o: BoardActionInput): BoardAction {
  const riderActive = RIDER_HOLDING.includes(o.riderStatus ?? "");
  const riderPlan = !o.planOption || o.planOption === "GOKESARI_PARTNER";
  switch (o.status) {
    case "CONFIRMED":
      return { kind: "fulfil", key: "accept", body: { action: "accept" } };
    case "ACCEPTED":
      return o.packFromAccepted && !o.plannerEnabled
        ? { kind: "fulfil", key: "markReady", body: { action: "ready" } }
        : { kind: "fulfil", key: "startPreparing", body: { action: "start" } };
    case "PREPARING":
      if (o.waitingOnCustomer) return { kind: "state", key: "waitingCustomer" };
      if (o.plannerEnabled) return { kind: "details", key: "choosePlan" };
      return { kind: "fulfil", key: "markReady", body: { action: "ready" } };
    case "READY":
      if (riderActive || o.riderSearchState === "ASSIGNED") return { kind: "state", key: "riderComing" };
      if (o.courierLive) return { kind: "state", key: "riderComing" };
      if (o.planOption && !riderPlan) return { kind: "details", key: "chooseDelivery" };
      if (o.deliveryAvailable && riderPlan) {
        if (o.riderSearchState === "SEARCHING" || o.riderSearchState === "OFFERED") return { kind: "state", key: "findingRider" };
        return { kind: "assign", key: "findRider" };
      }
      return { kind: "status", key: "dispatched", to: "OUT_FOR_DELIVERY" };
    case "ASSIGNED":
      return { kind: "state", key: "riderComing" };
    case "PICKED_UP":
      return { kind: "state", key: "withRider" };
    case "OUT_FOR_DELIVERY":
      if (riderActive || o.courierLive) return { kind: "state", key: "withRider" };
      if (o.planOption) return { kind: "details", key: "chooseDelivery" };
      return { kind: "status", key: "delivered", to: "DELIVERED" };
    case "FAILED":
    case "RETURNED":
      return { kind: "details", key: "needsAttention" };
    case "DELIVERED":
    case "DISPUTED":
      return { kind: "state", key: "delivered" };
    case "CANCELLED":
      return { kind: "state", key: "cancelled" };
    case "REFUND_PENDING":
    case "REFUNDED":
      return { kind: "state", key: "refunded" };
    default:
      return { kind: "state", key: "closed" };
  }
}
