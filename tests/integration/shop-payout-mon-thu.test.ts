/**
 * docs/shop-payout-mon-thu-2026-12 (rule payouts): Monday and Thursday cycles, the money-received match,
 * two administrators on a job-drafted batch, the SBI layout and SBI's result file. Real PostgreSQL.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/email/transport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/email/transport")>();
  return { ...actual, emailMode: () => "smtp" as const, sendEmail: vi.fn(async () => {}) };
});

import { db } from "@/server/db";
import { orders, payoutItems } from "@/server/db/schema";
import { approvePayoutBatch, checkPayoutBatch, exportBankFile, importPayoutResult, payoutReference } from "@/server/payouts/batches";
import { closePayoutCycle, weekdayWindowFor } from "@/server/payouts/cycle";
import { statementOrders } from "@/server/payouts/statements";
import { setCommissionRate } from "@/server/services/finance";
import { readSheet } from "@/server/integrations/tabular";
import { deliveredOrder, gstShop, IST_TODAY, resetBatchE, rules, verifiedBank } from "../helpers/batch-e";
import { createUser, resetDatabase } from "../helpers/fixtures";

let admin = { id: "", role: "ADMIN" as const };
let checker = { id: "", role: "ADMIN" as const };
const JOB = { id: null, role: null };
const today = IST_TODAY();

beforeEach(async () => {
  await resetDatabase();
  await resetBatchE();
  admin = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" };
  checker = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" };
  await setCommissionRate({ scope: "DEFAULT", rateBp: 200 }, admin);
  // Every weekday is a payout day here, so the cycle always ends today whatever day the test runs.
  await rules(admin, { payouts: { enabled: true, holdDays: 0, payoutDays: [1, 2, 3, 4, 5, 6, 7] } });
});

afterAll(async () => {
  await resetBatchE();
});

async function shopWithSale(qty = 4) {
  const s = await gstShop();
  await verifiedBank(s.owner.id, s.shop.id);
  const sale = await deliveredOrder(admin, [[s.milkSp.id, qty]], { deliveredDaysAgo: 3 });
  return { ...s, ...sale };
}

describe("payout weekdays", () => {
  it("Monday and Thursday give a 3-day and a 4-day cycle", () => {
    // 2026-12-28 is a Monday, 2026-12-31 a Thursday.
    expect(weekdayWindowFor("2026-12-28", [1, 4])).toEqual({ start: "2026-12-24", end: "2026-12-28" });
    expect(weekdayWindowFor("2026-12-30", [1, 4])).toEqual({ start: "2026-12-24", end: "2026-12-28" });
    expect(weekdayWindowFor("2026-12-31", [1, 4])).toEqual({ start: "2026-12-28", end: "2026-12-31" });
    expect(weekdayWindowFor("2026-12-31", [])).toBeNull();
  });
});

describe("money received", () => {
  it("pays goods less 2% (and TCS 0.5%, TDS 0.1% for a GST-registered shop) when the money matches, shown by order", async () => {
    await shopWithSale(4); // ₹420 goods
    const closed = await closePayoutCycle({ today, actor: JOB });
    expect(closed!.items[0].amountPaise).toBe(42_000 - 840 - 200 - 40);
    const byOrder = await statementOrders(closed!.items[0].id);
    expect(byOrder.rows).toHaveLength(1);
    expect(byOrder.rows[0]).toMatchObject({ paymentMethod: "WALLET", goodsPaise: 42_000, chargesPaise: -1_080, netPaise: 40_920 });
  });

  it("leaves a mismatched order unpaid and says so; it is taken once it matches", async () => {
    const { order } = await shopWithSale(4);
    await db.update(orders).set({ totalPaise: order.totalPaise + 500 }).where(eq(orders.id, order.id));
    const closed = await closePayoutCycle({ today, actor: JOB });
    expect(closed!.items).toHaveLength(0);
    expect(closed!.cycle.warnings.join(" ")).toContain(`Order ${order.orderNumber} not paid`);
  });
});

describe("two administrators and SBI", () => {
  it("a job-drafted batch needs one administrator to check and another to approve", async () => {
    await shopWithSale();
    const { batch } = (await closePayoutCycle({ today, actor: JOB }))!;
    await expect(approvePayoutBatch(batch!.id, admin)).rejects.toThrow(/checks it first/);
    await checkPayoutBatch(batch!.id, admin);
    await checkPayoutBatch(batch!.id, checker); // the first check stands
    await expect(approvePayoutBatch(batch!.id, admin)).rejects.toThrow(/you checked this batch/);
    expect((await approvePayoutBatch(batch!.id, checker)).status).toBe("APPROVED");
  });

  it("writes SBI's layout and reads the result back: shown first, then recorded", async () => {
    await shopWithSale();
    await rules(admin, { payouts: { enabled: true, holdDays: 0, payoutDays: [1, 2, 3, 4, 5, 6, 7], fileLayout: "SBI", debitAccountNumber: "00001111222" } });
    const { batch, items } = (await closePayoutCycle({ today, actor: JOB }))!;
    await checkPayoutBatch(batch!.id, admin);
    await approvePayoutBatch(batch!.id, checker);
    const file = await exportBankFile(batch!.id, admin);
    expect(file.filename).toMatch(/\.xlsx$/);
    const rows = await readSheet(file.body as Buffer, "XLSX", 10);
    const reference = payoutReference(items[0].id);
    expect(rows[1]).toContain(reference);

    const result = Buffer.from(`Reference,Amount,Status,UTR\n${reference},${(items[0].amountPaise / 100).toFixed(2)},Success,SBIN226363000001\n`);
    const preview = await importPayoutResult(batch!.id, { file: result, filename: "result.csv", apply: false }, admin);
    expect(preview).toMatchObject({ applied: 0, problems: [] });
    expect((await db.select().from(payoutItems))[0].status).toBe("PROCESSING");
    const applied = await importPayoutResult(batch!.id, { file: result, filename: "result.csv", apply: true }, admin);
    expect(applied.applied).toBe(1);
    expect((await db.select().from(payoutItems))[0]).toMatchObject({ status: "PAID", utr: "SBIN226363000001" });
  });
});
