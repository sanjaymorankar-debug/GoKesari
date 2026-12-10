/**
 * Pure opening-hours logic, split out from server/services/shops.ts so
 * client components can check whether a shop is open without pulling in
 * that file's database imports (postgres uses Node's `fs`, which breaks a
 * client bundle).
 */
import type { Shop } from "@/server/db/schema";

/**
 * Shop opening hours are Indian local time (IST, UTC+5:30, no daylight saving).
 * Evaluating them in the machine's own zone made the server (UTC) and the
 * customer's browser disagree, so a shop could look open to one and closed to
 * the other (and trigger a React hydration mismatch). Everything here works on
 * an IST-shifted clock, so server and browser always agree.
 */
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface IstClock {
  /** 0 = Sunday. */
  day: number;
  minutes: number;
  /** Epoch ms of today's 00:00 IST. */
  midnightMs: number;
}

function istClock(now: Date): IstClock {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  return {
    day: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    midnightMs: Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS,
  };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

type DayHours = NonNullable<Shop["openingHours"]>[number];

/** Hours whose close is before their open ("18:00"–"02:00") run past midnight into the next morning. */
const pastMidnight = (h: DayHours) => toMinutes(h.close) < toMinutes(h.open);

/**
 * The day's hours the shop is open under right now: today's, or yesterday's
 * when they ran past midnight (TC-LOC-026). Null when it is closed.
 */
function openHoursNow(hours: DayHours[], now: Date): DayHours | null {
  const clock = istClock(now);
  // A day may carry two entries (split shift, e.g. 11:30–15:30 and 17:30–04:00): any of them counts.
  for (const today of hours) {
    if (today.day !== clock.day || today.closed) continue;
    const opensAt = toMinutes(today.open);
    if (pastMidnight(today) ? clock.minutes >= opensAt : clock.minutes >= opensAt && clock.minutes <= toMinutes(today.close)) {
      return today;
    }
  }
  for (const yesterday of hours) {
    if (yesterday.day !== (clock.day + 6) % 7 || yesterday.closed) continue;
    if (pastMidnight(yesterday) && clock.minutes <= toMinutes(yesterday.close)) return yesterday;
  }
  return null;
}

export function isShopOpenNow(shop: Pick<Shop, "openingHours">, now: Date = new Date()): boolean {
  const hours = shop.openingHours;
  if (!hours || hours.length === 0) return true; // unset means always open
  return openHoursNow(hours, now) !== null;
}

/**
 * When the shop next opens, or null when it is open now / never opens (no open
 * day configured). Looks up to a week ahead.
 */
export function nextOpeningAt(shop: Pick<Shop, "openingHours">, now: Date = new Date()): Date | null {
  const hours = shop.openingHours;
  if (!hours || hours.length === 0) return null;
  if (isShopOpenNow(shop, now)) return null;
  return nextStartIn(hours, now);
}

/** The next start of `hours` after now (a week ahead at most), or null when no day is open. */
function nextStartIn(hours: DayHours[], now: Date): Date | null {
  const clock = istClock(now);
  for (let offset = 0; offset <= 7; offset++) {
    // The earliest of the day's windows that has not started yet (a day may have two).
    const starts = hours
      .filter((h) => h.day === (clock.day + offset) % 7 && !h.closed)
      .map((h) => toMinutes(h.open))
      .filter((openMinutes) => offset > 0 || openMinutes > clock.minutes) // today: skip openings already past
      .sort((a, b) => a - b);
    if (starts.length === 0) continue;
    return new Date(clock.midnightMs + offset * DAY_MS + starts[0] * 60_000);
  }
  return null;
}

type DeliveryHoursShop = { deliveryHours?: DayHours[] | null };

/**
 * Owner 08-Dec-2026: delivery time, separate from shop time. True when the
 * shop has no delivery hours set (it delivers whenever it is open) or now is
 * inside them. Pickup is never limited by this.
 */
export function isDeliveryOpenNow(shop: DeliveryHoursShop, now: Date = new Date()): boolean {
  const hours = shop.deliveryHours;
  if (!hours || hours.length === 0) return true;
  return openHoursNow(hours, now) !== null;
}

/** When delivery next starts, or null when it is on now / no delivery day is set. */
export function nextDeliveryAt(shop: DeliveryHoursShop, now: Date = new Date()): Date | null {
  const hours = shop.deliveryHours;
  if (!hours || hours.length === 0 || isDeliveryOpenNow(shop, now)) return null;
  return nextStartIn(hours, now);
}

/**
 * "9 AM–9 PM" when every day has the same delivery time, else today's
 * ("Mon 9 AM–9 PM"); null when the shop has no delivery hours set.
 */
export function deliveryHoursSummary(shop: DeliveryHoursShop, now: Date = new Date()): string | null {
  const hours = shop.deliveryHours;
  if (!hours || hours.length === 0) return null;
  const open = hours.filter((h) => !h.closed);
  if (open.length === 7 && open.every((h) => h.open === open[0].open && h.close === open[0].close)) {
    return `${formatClock(open[0].open)}–${formatClock(open[0].close)}`;
  }
  const today = hours.filter((h) => h.day === istClock(now).day && !h.closed);
  if (today.length === 0) return "No delivery today";
  return `Today ${today.map((h) => `${formatClock(h.open)}–${formatClock(h.close)}`).join(", ")}`;
}

/**
 * The customer-facing delivery line: null with no delivery hours set,
 * "Delivery till 9 PM" inside them, "Pickup only now · delivery from Tue 9:00 AM" outside.
 */
export function deliveryHoursLabel(shop: DeliveryHoursShop, now: Date = new Date()): string | null {
  const hours = shop.deliveryHours;
  if (!hours || hours.length === 0) return null;
  const current = openHoursNow(hours, now);
  if (current) return `Delivery till ${formatClock(current.close)}`;
  const next = nextStartIn(hours, now);
  return next ? `Pickup only now · delivery from ${formatShopTime(next)}` : "Pickup only · no delivery days set";
}

/** "Fri 9:00 AM" in IST — deterministic, so server and browser render the same text. */
export function formatShopTime(date: Date): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const h = shifted.getUTCHours();
  const m = String(shifted.getUTCMinutes()).padStart(2, "0");
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${WEEKDAYS[shifted.getUTCDay()]} ${hour12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

/** "10 PM" / "9:30 PM" in IST, from an "HH:MM" opening-hours value. */
function formatClock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * The shop's open/closed line for a card: "Open till 10 PM", "Open" (no
 * hours set, so always open), "Closed · opens Fri 9:00 AM" or "Closed".
 */
export function shopHoursLabel(shop: Pick<Shop, "openingHours">, now: Date = new Date()): string {
  const hours = shop.openingHours;
  if (!hours || hours.length === 0) return "Open";
  const current = openHoursNow(hours, now);
  if (current) return `Open till ${formatClock(current.close)}`;
  const next = nextOpeningAt(shop, now);
  return next ? `Closed · opens ${formatShopTime(next)}` : "Closed";
}
