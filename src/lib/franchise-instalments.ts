/**
 * Franchise fee in instalments (owner, 30-Nov-2026): pay the whole fee upfront (card, UPI, net banking …), or an
 * advance now and the rest in monthly instalments (EMI). The advance share, the instalment counts on offer (3 and 6
 * by default), the gap between instalments and the grace / release days are admin settings (franchise config).
 * Pure functions: the server and the booking page compute the same split.
 */

export interface InstalmentSettings {
  enabled: boolean;
  /** The advance, in basis points of the total (2500 = 25%). */
  advanceBp: number;
  /** Instalment counts on offer after the advance (e.g. [3, 6]). */
  counts: number[];
  /** Days between instalments (the first is due this many days after the advance). */
  intervalDays: number;
  /** Days after a due date before the franchise is suspended. */
  graceDays: number;
  /** Days after a due date before the zone is released (the money paid is kept). */
  releaseDays: number;
}

export interface InstalmentPlan {
  count: number;
  advancePaise: number;
  /** Each instalment; the last one takes the rounding remainder. */
  emiPaise: number;
  lastPaise: number;
  totalPaise: number;
}

/** [advance, instalment 1, …, instalment n]; always sums to `totalPaise`. */
export function instalmentSplit(totalPaise: number, advanceBp: number, count: number): number[] {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) throw new Error("total must be a positive whole number of paise");
  if (!Number.isInteger(count) || count < 1) throw new Error("count must be at least 1");
  const advance = Math.round((totalPaise * advanceBp) / 10_000);
  const rest = totalPaise - advance;
  const emi = Math.floor(rest / count);
  const parts = [advance, ...Array.from({ length: count }, () => emi)];
  parts[count] += rest - emi * count;
  return parts;
}

export function instalmentPlans(totalPaise: number, s: Pick<InstalmentSettings, "enabled" | "advanceBp" | "counts">): InstalmentPlan[] {
  if (!s.enabled || totalPaise <= 0) return [];
  return [...new Set(s.counts)]
    .sort((a, b) => a - b)
    .map((count) => {
      const parts = instalmentSplit(totalPaise, s.advanceBp, count);
      return { count, advancePaise: parts[0], emiPaise: parts[1], lastPaise: parts[count], totalPaise };
    });
}

/** Due date of instalment `seq` (0 = the advance, due at once). */
export function instalmentDueAt(start: Date, seq: number, intervalDays: number): Date {
  return new Date(start.getTime() + seq * intervalDays * 86_400_000);
}

export const INSTALMENT_STATUS_LABELS = { DUE: "Due", PAID: "Paid", CANCELLED: "Cancelled", WAIVED: "Waived" } as const;
export type InstalmentStatus = keyof typeof INSTALMENT_STATUS_LABELS;
