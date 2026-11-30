/**
 * Pickup times the customer can choose at checkout (docs/ux-audit-2026-11, A3).
 *
 * Owner, 30-Nov-2026: a pickup can be for today, tomorrow or the day after.
 * Today: "As soon as it is ready" and the next whole hours up to 10 PM.
 * Tomorrow and the day after: morning, afternoon and evening.
 *
 * The choice goes to the shop as a note on the order. The shop still sets the
 * pickup window itself when it gets the order ready.
 * Times are in IST, the shop's clock.
 */
const IST_OFFSET_MINUTES = 330;
const FIRST_HOUR = 7;
const LAST_HOUR = 22;
const LATER_DAY_HOURS = [10, 14, 18];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const PICKUP_ASAP = "As soon as it is ready";

export interface PickupSlotGroup {
  /** "Today", "Tomorrow", or "Wed 2 Dec". */
  day: string;
  slots: string[];
}

function hourLabel(h: number): string {
  return `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
}

/** The pickup choices, grouped by day. Each slot is the full text the shop reads. */
export function pickupSlotGroups(now: Date = new Date()): PickupSlotGroup[] {
  // IST wall clock, read with the UTC getters.
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  const hour = ist.getUTCHours();

  const today: string[] = [PICKUP_ASAP];
  for (let h = hour + 1; h <= Math.min(hour + 4, LAST_HOUR); h += 1) {
    if (h >= FIRST_HOUR) today.push(`Around ${hourLabel(h)}`);
  }
  const groups: PickupSlotGroup[] = [{ day: "Today", slots: today }];

  for (let offset = 1; offset <= 2; offset += 1) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + offset));
    const day = offset === 1 ? "Tomorrow" : `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    groups.push({ day, slots: LATER_DAY_HOURS.map((h) => `${day}, around ${hourLabel(h)}`) });
  }
  return groups;
}
