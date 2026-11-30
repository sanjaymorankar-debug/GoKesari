/** Checkout pickup times: today, tomorrow and the day after (owner, 30-Nov-2026). */
import { describe, expect, it } from "vitest";

import { PICKUP_ASAP, pickupSlotGroups } from "@/lib/pickup-slots";

/** An IST wall-clock time as a Date. */
const ist = (iso: string) => new Date(`${iso}+05:30`);

describe("pickupSlotGroups", () => {
  it("offers today's next hours, then tomorrow and the day after", () => {
    const groups = pickupSlotGroups(ist("2026-11-30T20:33:00"));
    expect(groups.map((g) => g.day)).toEqual(["Today", "Tomorrow", "Wed 2 Dec"]);
    expect(groups[0].slots).toEqual([PICKUP_ASAP, "Around 9:00 PM", "Around 10:00 PM"]);
    expect(groups[1].slots).toEqual(["Tomorrow, around 10:00 AM", "Tomorrow, around 2:00 PM", "Tomorrow, around 6:00 PM"]);
    expect(groups[2].slots).toEqual(["Wed 2 Dec, around 10:00 AM", "Wed 2 Dec, around 2:00 PM", "Wed 2 Dec, around 6:00 PM"]);
  });

  it("late at night offers only 'as soon as ready' today", () => {
    expect(pickupSlotGroups(ist("2026-11-30T23:10:00"))[0].slots).toEqual([PICKUP_ASAP]);
  });

  it("early in the morning starts today's hours at 7 AM", () => {
    expect(pickupSlotGroups(ist("2026-12-01T04:20:00"))[0].slots).toEqual([PICKUP_ASAP, "Around 7:00 AM", "Around 8:00 AM"]);
  });

  it("uses IST dates across the month and year end", () => {
    const groups = pickupSlotGroups(ist("2026-12-31T09:00:00"));
    expect(groups[0].slots).toEqual([PICKUP_ASAP, "Around 10:00 AM", "Around 11:00 AM", "Around 12:00 PM", "Around 1:00 PM"]);
    expect(groups[2].day).toBe("Sat 2 Jan");
  });
});
