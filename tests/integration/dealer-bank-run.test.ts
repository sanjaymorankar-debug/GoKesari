/**
 * docs/dealer-sbi-payout-2026-12 (rule dealerBankRun): closed on the 1st, approved, one payment file for SBI,
 * the bank's answer — and no way for a payout to be in two files.
 */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { encryptSecret } from "@/lib/pan-crypto";
import { db } from "@/server/db";
import { dealerBankRunItems, dealerBankRuns, dealerCommissionLedger, dealerCommissionMonths, dealerPayoutBatches, dealers, notifications } from "@/server/db/schema";
import { dealerBankFile } from "@/server/dealers/auto-payout";
import { approveAllDrafts, bankRunFile, bankRunView, cancelBankRun, createBankRun, importBankResult, nextPayDate, recordPaid, recordRejected, sendBankRunNotices } from "@/server/dealers/bank-run";
import { cancelPayout, markPayoutPaid } from "@/server/dealers/commission";
import { closeCommissionMonth, runMonthlyDealerPayout } from "@/server/dealers/monthly-payout";
import { readSheet } from "@/server/integrations/tabular";
import { reconcilePayouts } from "@/server/payouts/reconcile";
import { setFeatureFlag } from "@/server/services/feature-flags";
import { clearRuleCache, setRule } from "@/server/services/settings";
import { createUser, resetDatabase } from "../helpers/fixtures";

const mails: { to: string; subject: string; text: string; attachments?: { filename: string }[] }[] = [];
vi.mock("@/server/email/transport", async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (m) => void mails.push(m)) }));

let admin: { id: string; role: "ADMIN" };
let n = 0;
const at = (iso: string) => new Date(`${iso}T05:05:00+05:30`);

beforeEach(async () => {
  await resetDatabase();
  await db.execute(sql`TRUNCATE dealer_bank_run_items, dealer_bank_runs RESTART IDENTITY`);
  await db.delete(dealerCommissionLedger);
  await db.delete(dealerCommissionMonths);
  await db.execute(sql`delete from dealer_commission_settings`);
  for (const key of ["dealerPayoutTds", "dealerPayouts", "dealerAutoPayout", "dealerBankRun"]) await db.execute(sql`delete from platform_settings where key = ${key}`);
  clearRuleCache();
  mails.length = 0;
  admin = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" };
  await setFeatureFlag("dealer_programme_enabled", { enabled: true, districtCodes: null }, "on (test)", admin);
  await setRule("dealerBankRun", { enabled: true, secondApprover: false }, admin);
});

async function dealer(over: Partial<typeof dealers.$inferInsert> = {}) {
  n += 1;
  const user = await createUser({ role: "DEALER" });
  const [d] = await db
    .insert(dealers)
    .values({ userId: user.id, legalName: `Dealer ${n}`, contactName: "D", dealerType: "PROPRIETORSHIP", status: "APPROVED", panHash: `pan-${n}`, panLast4: "234F", bankStatus: "VERIFIED", bankAccountEnc: encryptSecret(`0001234567${n}`), bankIfsc: "SBIN0001234", bankHolderName: `Payee ${n}`, ...over })
    .returning();
  return d;
}
async function earn(dealerId: string, amountPaise: number, createdAt = new Date("2026-12-31T20:00:00+05:30")) {
  n += 1;
  await db.insert(dealerCommissionLedger).values({ dealerId, milestone: "MONTHLY", entryType: "BONUS", accrualKey: `T:${n}`, amountPaise, basePaise: amountPaise, status: "APPROVED", createdAt });
}
const payoutOf = async (dealerId: string) => (await db.select().from(dealerPayoutBatches).where(eq(dealerPayoutBatches.dealerId, dealerId)))[0];
const items = () => db.select().from(dealerBankRunItems).orderBy(dealerBankRunItems.reference);

async function withBank(amounts: number[]) {
  const ds = [];
  for (const a of amounts) {
    const d = await dealer();
    await earn(d.id, a);
    ds.push(d);
  }
  await closeCommissionMonth("2026-12", null, at("2027-01-01"));
  await approveAllDrafts(admin);
  return { ds, run: (await createBankRun(admin, at("2027-01-01"))).run };
}

describe("the calendar", () => {
  it("closes on the 1st with the rule on (31st included) and on the 5th with it off", async () => {
    const d = await dealer();
    await earn(d.id, 50_000);
    await setRule("dealerBankRun", { enabled: false }, admin);
    expect(await runMonthlyDealerPayout(at("2027-01-01"))).toEqual({ skipped: "before day 5" });
    await setRule("dealerBankRun", { enabled: true, secondApprover: false }, admin);
    expect(await runMonthlyDealerPayout(at("2027-01-01"))).toMatchObject({ month: "2026-12", payouts: [{ totalPaise: 50_000 }] });
    expect(await runMonthlyDealerPayout(at("2027-01-05"))).toEqual({ skipped: "2026-12 already closed" });
  });

  it("the pay date is the 5th, or today once the 5th has passed", async () => {
    expect(await nextPayDate(at("2027-01-01"))).toBe("2027-01-05");
    expect(await nextPayDate(at("2027-01-07"))).toBe("2027-01-07");
  });

  it("e-mails the report once on the 1st, reminders from the 3rd, nothing once all is paid or late in the month", async () => {
    const d = await dealer();
    await earn(d.id, 50_000);
    const unready = await dealer({ bankStatus: "PENDING", bankAccountEnc: null });
    await earn(unready.id, 20_000);
    await runMonthlyDealerPayout(at("2027-01-01"));
    mails.length = 0;
    await sendBankRunNotices(at("2027-01-01"));
    await sendBankRunNotices(at("2027-01-02"));
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "ceo@gokesari.com", subject: expect.stringContaining("1 to pay on 05-01-2027") });
    expect(mails[0].text).toContain("verified bank account");
    expect(mails[0].text).not.toContain("0001234567");
    expect(mails[0].attachments).toHaveLength(2);
    await sendBankRunNotices(at("2027-01-03"));
    expect(mails[1].subject).toContain("Reminder");
    await sendBankRunNotices(at("2027-01-06"));
    expect(mails[2].subject).toContain("Overdue");
    await approveAllDrafts(admin);
    await createBankRun(admin);
    await recordPaid((await items())[0].id, "SBIN0000001", admin);
    await sendBankRunNotices(at("2027-01-07"));
    expect(mails).toHaveLength(3);
    expect(await sendBankRunNotices(at("2027-01-20"))).toEqual({ skipped: "past the payout days" });
  });
});

describe("one payment file per payout", () => {
  it("puts the net of every approved payout in the file and nothing in a second one", async () => {
    const { ds, run } = await withBank([79_920, 51_948]);
    expect(run).toMatchObject({ itemCount: 2, totalPaise: 131_868, payDate: "2027-01-05" });
    expect(await payoutOf(ds[0].id)).toMatchObject({ status: "PROCESSING", provider: "BANK_FILE", providerTransferId: null });
    const f = await bankRunFile(run.id, "all", admin);
    const rows = await readSheet(f.body, "XLSX", 10);
    expect(rows).toHaveLength(3);
    expect(rows.slice(1).map((r) => r[4]).sort()).toEqual(["519.48", "799.2"]);
    await expect(createBankRun(admin)).rejects.toThrow(/No approved payout/);
    await expect(cancelPayout((await payoutOf(ds[0].id)).id, admin)).rejects.toThrow(/not yet with the bank/);
    await expect(markPayoutPaid((await payoutOf(ds[0].id)).id, "UTR1", admin)).rejects.toThrow(/payment file/);
    await expect(dealerBankFile(admin)).rejects.toThrow(/Pay through SBI/);
    await reconcilePayouts();
    expect((await payoutOf(ds[0].id)).status).toBe("PROCESSING");
  });

  it("two admins pressing at once make one file", async () => {
    const d = await dealer();
    await earn(d.id, 50_000);
    await closeCommissionMonth("2026-12", null, at("2027-01-01"));
    await approveAllDrafts(admin);
    const r = await Promise.allSettled([createBankRun(admin), createBankRun(admin)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await items()).toHaveLength(1);
  });

  it("a second download is the same although the dealer changed his account; numbers are stored encrypted", async () => {
    const { ds, run } = await withBank([50_000]);
    const before = await readSheet((await bankRunFile(run.id, "all", admin)).body, "XLSX", 10);
    await db.update(dealers).set({ bankAccountEnc: encryptSecret("99999999999") }).where(eq(dealers.id, ds[0].id));
    expect(await readSheet((await bankRunFile(run.id, "all", admin)).body, "XLSX", 10)).toEqual(before);
    expect((await items())[0].bankLineEnc).not.toContain(before[1][2]);
  });

  it("leaves out a payee whose bank account is no longer verified; refuses with the automatic transfer on; admins only", async () => {
    const ok = await dealer();
    const bad = await dealer();
    await earn(ok.id, 50_000);
    await earn(bad.id, 60_000);
    await closeCommissionMonth("2026-12", null, at("2027-01-01"));
    await approveAllDrafts(admin);
    await db.update(dealers).set({ bankStatus: "FAILED" }).where(eq(dealers.id, bad.id));
    await setRule("dealerAutoPayout", { enabled: true }, admin);
    await expect(createBankRun(admin)).rejects.toThrow(/automatic transfer/);
    await setRule("dealerAutoPayout", { enabled: false }, admin);
    await expect(createBankRun({ id: ok.userId!, role: "DEALER" })).rejects.toThrow(/Only an admin/);
    const { run, skipped } = await createBankRun(admin);
    expect(run.itemCount).toBe(1);
    expect(skipped[0].reason).toMatch(/verified bank account/);
    expect((await payoutOf(bad.id)).status).toBe("APPROVED");
  });
});

describe("the bank's answer", () => {
  it("result file: shown first, then recorded — paid with the UTR and the dealer told, refused back to approved", async () => {
    const { ds, run } = await withBank([79_920, 51_948]);
    const [a, b] = await items();
    const csv = Buffer.from(`Reference,Amount,Status,UTR No,Remarks\n${a.reference},${a.amountPaise / 100},Success,SBIN527005123456,\n${b.reference},${b.amountPaise / 100},Failed,,Account closed\n`);
    const look = await importBankResult({ file: csv, filename: "r.csv", apply: false }, admin);
    expect(look).toMatchObject({ applied: 0, problems: [] });
    expect((await items()).every((i) => i.status === "WITH_BANK")).toBe(true);
    expect((await importBankResult({ file: csv, filename: "r.csv", apply: true }, admin)).applied).toBe(2);
    const paid = ds.find((d) => d.id && a.payeeName === d.bankHolderName)!;
    const refused = ds.find((d) => d !== paid)!;
    expect(await payoutOf(paid.id)).toMatchObject({ status: "PAID", paymentReference: "SBIN527005123456", paidBy: admin.id });
    expect(await payoutOf(refused.id)).toMatchObject({ status: "APPROVED", failureReason: "Bank: Account closed" });
    expect((await db.select().from(notifications).where(eq(notifications.userId, paid.userId!))).some((x) => x.type === "dealer.payout_paid")).toBe(true);
    expect((await db.select().from(dealerBankRuns).where(eq(dealerBankRuns.id, run.id)))[0].status).toBe("DONE");
    // Uploading it again records nothing twice.
    expect((await importBankResult({ file: csv, filename: "r.csv", apply: true }, admin)).applied).toBe(0);
    // The refused one goes into the next file; the paid one does not. The paid account is no longer new.
    const next = await createBankRun(admin);
    expect(next.run).toMatchObject({ itemCount: 1, runNumber: run.runNumber + 1 });
    await recordPaid((await items()).find((i) => i.runId === next.run.id)!.id, "SBIN2", admin);
    expect((await payoutOf(refused.id)).status).toBe("PAID");
  });

  it("money returned after it was recorded as paid can be paid again", async () => {
    const { ds } = await withBank([50_000]);
    const [i] = await items();
    await recordPaid(i.id, "SBIN1", admin);
    await recordRejected(i.id, "Returned: account frozen", admin);
    expect(await payoutOf(ds[0].id)).toMatchObject({ status: "APPROVED", paymentReference: null, paidAt: null });
    expect((await db.select().from(dealerCommissionLedger)).map((l) => l.status)).toEqual(["APPROVED"]);
    await createBankRun(admin);
    await recordPaid((await items())[1].id, "SBIN9", admin);
    expect(await payoutOf(ds[0].id)).toMatchObject({ status: "PAID", paymentReference: "SBIN9" });
  });

  it("cancel needs the check at SBI; only then may the payouts go into a new file", async () => {
    const { ds, run } = await withBank([50_000]);
    await expect(cancelBankRun(run.id, { reason: "wrong layout", bankDidNotPay: false }, admin)).rejects.toThrow(/Check at SBI/);
    await cancelBankRun(run.id, { reason: "wrong layout", bankDidNotPay: true }, admin);
    expect((await payoutOf(ds[0].id)).status).toBe("APPROVED");
    await expect(recordPaid((await items())[0].id, "SBIN1", admin)).rejects.toThrow(/already cancelled/);
    const again = await createBankRun(admin);
    expect(again.run.itemCount).toBe(1);
    const view = await bankRunView(at("2027-01-01"));
    expect(view.runs.map((r) => r.status)).toEqual(["WITH_BANK", "CANCELLED"]);
    expect(view.runs[0].items[0].newBeneficiary).toBe(true);
  });
});

describe("two administrators", () => {
  it("the one who approved a payout cannot put it in the payment file", async () => {
    await setRule("dealerBankRun", { enabled: true, secondApprover: true }, admin);
    const d = await dealer();
    await earn(d.id, 50_000);
    await closeCommissionMonth("2026-12", null, at("2027-01-01"));
    await approveAllDrafts(admin);
    await expect(createBankRun(admin)).rejects.toThrow(/another administrator/);
    const other = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" as const };
    expect((await createBankRun(other)).run.itemCount).toBe(1);
  });
});
