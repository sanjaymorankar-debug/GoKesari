/**
 * Dealer commission paid from GoKesari's own SBI account (owner, 20-Dec-2026; docs/dealer-sbi-payout-2026-12;
 * rule dealerBankRun, off by default):
 *
 *   1st  the month is closed (monthly-payout.ts) and the report e-mailed to finance
 *        an admin approves the payouts          DRAFT → APPROVED
 *        an admin makes the payment file        APPROVED → PROCESSING (provider BANK_FILE), one dealer_bank_runs row
 *        the file is uploaded and authorised at SBI — by people, with the bank's own maker and authoriser
 *   5th  the bank's result file (or a UTR typed by hand) → PAID, the dealer is told; rejected → APPROVED again
 *
 * A payout is in at most one open file (unique index): it leaves only when the bank's answer is recorded or an admin
 * cancels the file, stating that the bank did not pay it.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { addDays, todayIn, type IsoDate } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { AppError, conflict, forbidden, notFound, validationFailed } from "@/lib/errors";
import { decryptSecret, encryptSecret } from "@/lib/pan-crypto";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { db } from "@/server/db";
import { dealerBankRunItems, dealerBankRuns, dealerCommissionLedger, dealerCommissionMonths, dealerPayoutBatches, dealerSalespeople, dealers, type DealerBankRun, type DealerBankRunItem, type UserRole } from "@/server/db/schema";
import { readSheet, sheetTypeOf, toXlsx } from "@/server/integrations/tabular";
import { NOTIFICATION_TYPES } from "@/server/notifications/types";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { notify } from "@/server/services/notifications";
import { getRule } from "@/server/services/settings";
import { tdsBlock } from "@/server/tax/commission-tds";
import { approvePayoutBatch, beneficiaryFor, net, payeeUser } from "./auto-payout";
import { bankText, isSbi, readBankResult, renderPaymentFile, type BankLine, type BankResult } from "./bank-file";
import { bankKeyOf, getCommissionSettings, markPayoutPaid, payeeStatus, staleTds } from "./commission";

interface Actor {
  id: string;
  role: UserRole;
}
type StoredLine = Pick<BankLine, "name" | "accountNumber" | "ifsc">;

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const today = (now: Date) => todayIn(getEnv().APP_TIMEZONE, now);

function requireApprover(actor: Actor): void {
  if (actor.role !== "ADMIN" && !can(actor.role, PERMISSIONS.DEALER_PAYOUT_APPROVE)) throw forbidden("Only an admin can pay dealer commission.");
}

async function requireOn() {
  const rule = await getRule("dealerBankRun");
  if (!rule.enabled) throw conflict("Payment files are switched off (rule dealerBankRun).");
  // Both on would give one payout two ways to the bank.
  if ((await getRule("dealerAutoPayout")).enabled) throw conflict("Switch off the automatic transfer (rule dealerAutoPayout) before making payment files.");
  return rule;
}

const lineOf = (item: Pick<DealerBankRunItem, "bankLineEnc" | "amountPaise" | "reference">): BankLine => ({
  ...(JSON.parse(decryptSecret(item.bankLineEnc)) as StoredLine),
  amountPaise: item.amountPaise,
  reference: item.reference,
});

/* ------------------------------------------------------------ approve */

/** Approves every draft payout, one by one, each with its own checks; the refused ones come back with the reason. */
export async function approveAllDrafts(actor: Actor): Promise<{ approved: number; refused: { payoutId: string; reason: string }[] }> {
  requireApprover(actor);
  await requireOn();
  const drafts = await db.select({ id: dealerPayoutBatches.id }).from(dealerPayoutBatches).where(eq(dealerPayoutBatches.status, "DRAFT")).orderBy(asc(dealerPayoutBatches.createdAt));
  let approved = 0;
  const refused: { payoutId: string; reason: string }[] = [];
  for (const { id } of drafts) {
    try {
      await approvePayoutBatch(id, actor);
      approved += 1;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      refused.push({ payoutId: id, reason: error.message });
    }
  }
  return { approved, refused };
}

/* --------------------------------------------------------- make a file */

/** The day printed in the file: this month's payout day, or today once it has passed. */
export async function nextPayDate(now: Date = new Date()): Promise<IsoDate> {
  const t = today(now);
  const { payoutDayOfMonth } = await getCommissionSettings();
  const day = `${t.slice(0, 7)}-${String(payoutDayOfMonth).padStart(2, "0")}` as IsoDate;
  return day >= t ? day : t;
}

export interface CreatedRun {
  run: DealerBankRun;
  skipped: { payoutId: string; reason: string }[];
}

/** Puts every approved payout that can be paid today into one payment file. */
export async function createBankRun(actor: Actor, now: Date = new Date()): Promise<CreatedRun> {
  requireApprover(actor);
  await requireOn();
  const payDate = await nextPayDate(now);
  const { secondApprover } = await getRule("dealerBankRun");
  return db.transaction(async (tx) => {
    const payouts = await tx.select().from(dealerPayoutBatches).where(eq(dealerPayoutBatches.status, "APPROVED")).orderBy(asc(dealerPayoutBatches.createdAt)).for("update");
    const skipped: CreatedRun["skipped"] = [];
    const ready: { payoutId: string; attempts: number; line: StoredLine; amountPaise: number; bankKey: string }[] = [];
    for (const p of payouts) {
      const status = await payeeStatus(tx, p.dealerId, p.memberId);
      const bank = await beneficiaryFor(p);
      const bankKey = bank && bankKeyOf(encryptSecret(bank.accountNumber), bank.ifsc);
      const amountPaise = net(p);
      const why =
        secondApprover && p.approvedBy === actor.id
          ? "You approved this payout: another administrator makes the payment file."
          : status.missing.length || !bank || !bankKey
          ? `Missing: ${status.missing.join(", ") || "verified bank account"}.`
          : !bankText(bank.name, 50)
            ? "The account holder's name has no English letters; correct it on the bank details first."
            : amountPaise <= 0
              ? "Nothing to pay."
              : (tdsBlock(p) ?? (await staleTds(tx, p)));
      if (why) skipped.push({ payoutId: p.id, reason: why });
      else ready.push({ payoutId: p.id, attempts: p.attempts, line: { name: bank!.name, accountNumber: bank!.accountNumber, ifsc: bank!.ifsc.toUpperCase() }, amountPaise, bankKey: bankKey! });
    }
    if (!ready.length) throw conflict(skipped.length ? `No payout can go to the bank yet. ${skipped[0].reason}` : "No approved payout is waiting. Approve the payouts first.", { skipped });

    const totalPaise = ready.reduce((s, r) => s + r.amountPaise, 0);
    const [run] = await tx.insert(dealerBankRuns).values({ payDate, itemCount: ready.length, totalPaise, createdBy: actor.id }).returning();
    for (const [i, r] of ready.entries()) {
      await tx.insert(dealerBankRunItems).values({
        runId: run.id,
        payoutId: r.payoutId,
        reference: `GKC${String(run.runNumber).padStart(5, "0")}${String(i + 1).padStart(3, "0")}`,
        amountPaise: r.amountPaise,
        bankLineEnc: encryptSecret(JSON.stringify(r.line)),
        bankKey: r.bankKey,
        accountLast4: r.line.accountNumber.slice(-4),
        payeeName: r.line.name,
      });
      // No providerTransferId: the payout-provider reconcile job must never touch these.
      await tx
        .update(dealerPayoutBatches)
        .set({ status: "PROCESSING", provider: "BANK_FILE", providerRef: null, providerTransferId: null, sentAt: new Date(), attempts: r.attempts + 1, failureReason: null, needsReview: false, nextRetryAt: null })
        .where(eq(dealerPayoutBatches.id, r.payoutId));
    }
    await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.DEALER_PAYOUT_SAVED, entityType: "dealer_bank_run", entityId: run.id, newValue: { runNumber: run.runNumber, payouts: ready.length, totalPaise, payDate, skipped: skipped.length } }, tx);
    return { run, skipped };
  });
}

async function runWithItems(runId: string) {
  const [run] = await db.select().from(dealerBankRuns).where(eq(dealerBankRuns.id, runId));
  if (!run) throw notFound("Payment file");
  const items = await db.select().from(dealerBankRunItems).where(eq(dealerBankRunItems.runId, runId)).orderBy(asc(dealerBankRunItems.reference));
  return { run, items };
}

/** Accounts already paid once through a payment file: SBI has them as beneficiaries. */
async function knownBankKeys(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await db.selectDistinct({ k: dealerBankRunItems.bankKey }).from(dealerBankRunItems).where(and(eq(dealerBankRunItems.status, "PAID"), inArray(dealerBankRunItems.bankKey, keys)));
  return new Set(rows.map((r) => r.k));
}

/** Download: the payment file (only what is still with the bank) or the list of beneficiaries new to SBI. Audited: full account numbers. */
export async function bankRunFile(runId: string, part: "all" | "sbi" | "other" | "beneficiaries", actor: Actor): Promise<{ body: Buffer; contentType: string; filename: string }> {
  requireApprover(actor);
  const rule = await requireOn();
  const { run, items } = await runWithItems(runId);
  const open = items.filter((i) => i.status === "WITH_BANK");
  if (!open.length) throw conflict("Every payout in this file is settled or cancelled; there is nothing to send to the bank.");
  const base = `gokesari-commission-${String(run.runNumber).padStart(5, "0")}-${run.payDate}`;
  let file: { body: Buffer; contentType: string; filename: string };
  if (part === "beneficiaries") {
    const known = await knownBankKeys(open.map((i) => i.bankKey));
    const rows = [...new Map(open.filter((i) => !known.has(i.bankKey)).map((i) => [i.bankKey, lineOf(i)])).values()].map((l) => [bankText(l.name, 50), l.accountNumber, l.ifsc, isSbi(l.ifsc) ? "SBI" : "Other bank"]);
    if (!rows.length) throw conflict("No new beneficiary: every account was paid from SBI before.");
    file = { body: await toXlsx("New beneficiaries", ["Beneficiary Name", "Account No", "IFSC", "Bank"], rows), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename: `${base}-new-beneficiaries.xlsx` };
  } else {
    const lines = open.map(lineOf).filter((l) => part === "all" || isSbi(l.ifsc) === (part === "sbi"));
    if (!lines.length) throw conflict("No payout in this part of the file.");
    const out = await renderPaymentFile(lines, rule, run.payDate);
    file = { body: out.body, contentType: out.contentType, filename: `${base}${part === "all" ? "" : `-${part}`}.${out.extension}` };
  }
  await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.DEALER_BANK_REVEALED, entityType: "dealer_bank_run", entityId: runId, newValue: { bankFile: part, runNumber: run.runNumber, payouts: open.length } });
  return file;
}

/* --------------------------------------------------- the bank's answer */

async function closeRunIfSettled(runId: string): Promise<void> {
  await db
    .update(dealerBankRuns)
    .set({ status: "DONE" })
    .where(and(eq(dealerBankRuns.id, runId), eq(dealerBankRuns.status, "WITH_BANK"), sql`NOT EXISTS (SELECT 1 FROM dealer_bank_run_items i WHERE i.run_id = ${runId} AND i.status = 'WITH_BANK')`));
}

async function loadItem(itemId: string): Promise<DealerBankRunItem> {
  const [item] = await db.select().from(dealerBankRunItems).where(eq(dealerBankRunItems.id, itemId));
  if (!item) throw notFound("Payment");
  return item;
}

/** The bank paid this line: the payout is PAID with the UTR and the dealer is told. Safe to repeat. */
export async function recordPaid(itemId: string, utr: string, actor: Actor): Promise<void> {
  requireApprover(actor);
  const ref = utr.trim().toUpperCase();
  if (ref.length < 3) throw validationFailed("Enter the UTR / bank reference.", { fields: { utr: "Required." } });
  const item = await loadItem(itemId);
  if (item.status !== "WITH_BANK") throw conflict(`${item.reference} is already ${item.status.toLowerCase()}.`);
  const [payout] = await db.select().from(dealerPayoutBatches).where(eq(dealerPayoutBatches.id, item.payoutId));
  // A run stopped between the two writes below left the payout paid with this UTR: only the line is missing.
  if (!(payout.status === "PAID" && payout.paymentReference === ref)) await markPayoutPaid(item.payoutId, ref, actor, { viaBankFile: true });
  await db.update(dealerBankRunItems).set({ status: "PAID", utr: ref, settledBy: actor.id, settledAt: new Date() }).where(and(eq(dealerBankRunItems.id, itemId), eq(dealerBankRunItems.status, "WITH_BANK")));
  await closeRunIfSettled(item.runId);
}

/**
 * The bank refused this line, or returned it after it was recorded as paid: the payout is APPROVED again and goes
 * into the next file, to the account verified by then.
 */
export async function recordRejected(itemId: string, reason: string, actor: Actor): Promise<void> {
  requireApprover(actor);
  const why = reason.trim().slice(0, 200);
  if (why.length < 3) throw validationFailed("Say why the bank did not pay it.", { fields: { reason: "Required." } });
  const { item, payout } = await db.transaction(async (tx) => {
    const [i] = await tx.select().from(dealerBankRunItems).where(eq(dealerBankRunItems.id, itemId)).for("update");
    if (!i) throw notFound("Payment");
    if (i.status !== "WITH_BANK" && i.status !== "PAID") throw conflict(`${i.reference} is already ${i.status.toLowerCase()}.`);
    const [p] = await tx.select().from(dealerPayoutBatches).where(eq(dealerPayoutBatches.id, i.payoutId)).for("update");
    if (p.status !== (i.status === "PAID" ? "PAID" : "PROCESSING")) throw conflict(`${i.reference} was just recorded by someone else. Reload the page.`);
    if (i.status === "PAID") await tx.update(dealerCommissionLedger).set({ status: "APPROVED", updatedAt: new Date() }).where(and(eq(dealerCommissionLedger.payoutBatchId, p.id), eq(dealerCommissionLedger.status, "PAID")));
    await tx.update(dealerPayoutBatches).set({ status: "APPROVED", provider: null, sentAt: null, paymentReference: null, paidAt: null, paidBy: null, failureReason: `Bank: ${why}` }).where(eq(dealerPayoutBatches.id, p.id));
    await tx.update(dealerBankRunItems).set({ status: "REJECTED", failureReason: why, settledBy: actor.id, settledAt: new Date() }).where(eq(dealerBankRunItems.id, i.id));
    await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.DEALER_PAYOUT_SAVED, entityType: "dealer_payout_batch", entityId: p.id, previousValue: { status: p.status, paymentReference: p.paymentReference }, newValue: { status: "APPROVED", bankRejected: why, reference: i.reference } }, tx);
    return { item: i, payout: p };
  });
  await closeRunIfSettled(item.runId);
  const userId = await payeeUser(payout);
  if (userId) {
    await notify({
      userId,
      type: NOTIFICATION_TYPES.DEALER_PAYOUT_FAILED,
      vars: { amount: rupees(item.amountPaise), reason: why, next: "Please check your bank details on your dealer page. GoKesari will send it again." },
      actionUrl: "/dealer",
      channels: ["PUSH"],
      dedupeKey: `dealer-payout-failed:${payout.id}:${item.reference}`,
    });
  }
}

/** Cancels what is still open in a file that the bank did not and will not pay; the payouts are APPROVED again. */
export async function cancelBankRun(runId: string, input: { reason: string; bankDidNotPay: boolean }, actor: Actor): Promise<void> {
  requireApprover(actor);
  const why = input.reason.trim().slice(0, 300);
  if (why.length < 5) throw validationFailed("Give a reason.", { fields: { reason: "At least 5 characters." } });
  if (!input.bankDidNotPay) throw validationFailed("Check at SBI first that this file was not paid and is not waiting there.");
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(dealerBankRuns).where(eq(dealerBankRuns.id, runId)).for("update");
    if (!run) throw notFound("Payment file");
    if (run.status !== "WITH_BANK") throw conflict("This file is already closed.");
    const items = await tx.select().from(dealerBankRunItems).where(eq(dealerBankRunItems.runId, runId)).for("update");
    const open = items.filter((i) => i.status === "WITH_BANK");
    for (const i of open) {
      const [back] = await tx
        .update(dealerPayoutBatches)
        .set({ status: "APPROVED", provider: null, sentAt: null })
        .where(and(eq(dealerPayoutBatches.id, i.payoutId), eq(dealerPayoutBatches.status, "PROCESSING")))
        .returning({ id: dealerPayoutBatches.id });
      if (!back) throw conflict(`${i.reference} was just recorded by someone else. Reload the page.`);
      await tx.update(dealerBankRunItems).set({ status: "CANCELLED", settledBy: actor.id, settledAt: new Date() }).where(eq(dealerBankRunItems.id, i.id));
    }
    await tx
      .update(dealerBankRuns)
      .set({ status: open.length === items.length ? "CANCELLED" : "DONE", cancelledBy: actor.id, cancelledAt: new Date(), cancelReason: why })
      .where(eq(dealerBankRuns.id, runId));
    await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.DEALER_PAYOUT_SAVED, entityType: "dealer_bank_run", entityId: runId, newValue: { cancelled: open.length, reason: why } }, tx);
  });
}

/** The bank's result file. `apply` false: only says what would be recorded. */
export async function importBankResult(input: { file: Buffer; filename: string; apply: boolean }, actor: Actor): Promise<BankResult & { applied: number }> {
  requireApprover(actor);
  await requireOn();
  if (input.file.length > 5_000_000) throw validationFailed("The file is larger than 5 MB.");
  const rows = await readSheet(input.file, sheetTypeOf(input.filename, input.file), 5000);
  const open = await db.select().from(dealerBankRunItems).where(eq(dealerBankRunItems.status, "WITH_BANK"));
  const result = readBankResult(rows, open.map(lineOf));
  if (!input.apply) return { ...result, applied: 0 };
  const byRef = new Map(open.map((i) => [i.reference, i.id]));
  let applied = 0;
  for (const r of result.results) {
    try {
      if (r.outcome === "PAID") await recordPaid(byRef.get(r.reference)!, r.utr, actor);
      else await recordRejected(byRef.get(r.reference)!, r.reason, actor);
      applied += 1;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      result.problems.push({ row: r.row, message: `${r.reference}: ${error.message}` });
    }
  }
  return { ...result, applied };
}

/* ---------------------------------------------------------- the screen */

export interface BankRunView {
  enabled: boolean;
  payDate: string;
  separateSbiFile: boolean;
  waiting: { id: string; payee: string; month: string | null; status: string; grossPaise: number; tdsPaise: number; netPaise: number; note: string | null }[];
  runs: (Pick<DealerBankRun, "id" | "runNumber" | "status" | "payDate" | "itemCount" | "totalPaise" | "cancelReason"> & {
    createdAt: string;
    items: (Pick<DealerBankRunItem, "id" | "reference" | "payeeName" | "accountLast4" | "amountPaise" | "status" | "utr" | "failureReason"> & { newBeneficiary: boolean })[];
  })[];
}

async function unsettled() {
  return db
    .select({ p: dealerPayoutBatches, dealer: dealers.legalName, member: dealerSalespeople.name })
    .from(dealerPayoutBatches)
    .innerJoin(dealers, eq(dealers.id, dealerPayoutBatches.dealerId))
    .leftJoin(dealerSalespeople, eq(dealerSalespeople.id, dealerPayoutBatches.memberId))
    .where(inArray(dealerPayoutBatches.status, ["DRAFT", "APPROVED", "PROCESSING", "FAILED"]))
    .orderBy(asc(dealerPayoutBatches.createdAt));
}

export async function bankRunView(now: Date = new Date()): Promise<BankRunView> {
  const rule = await getRule("dealerBankRun");
  const waiting = (await unsettled()).filter(({ p }) => p.status !== "PROCESSING");
  const runs = await db.select().from(dealerBankRuns).orderBy(desc(dealerBankRuns.runNumber)).limit(12);
  const items = runs.length ? await db.select().from(dealerBankRunItems).where(inArray(dealerBankRunItems.runId, runs.map((r) => r.id))).orderBy(asc(dealerBankRunItems.reference)) : [];
  const known = await knownBankKeys([...new Set(items.map((i) => i.bankKey))]);
  return {
    enabled: rule.enabled,
    payDate: await nextPayDate(now),
    separateSbiFile: rule.separateSbiFile,
    waiting: waiting.map(({ p, dealer, member }) => ({ id: p.id, payee: member ?? dealer, month: p.periodMonth, status: p.status, grossPaise: p.totalPaise, tdsPaise: p.tdsPaise, netPaise: net(p), note: p.failureReason })),
    runs: runs.map((r) => ({
      id: r.id,
      runNumber: r.runNumber,
      status: r.status,
      payDate: r.payDate,
      itemCount: r.itemCount,
      totalPaise: r.totalPaise,
      cancelReason: r.cancelReason,
      createdAt: r.createdAt.toISOString(),
      items: items
        .filter((i) => i.runId === r.id)
        .map((i) => ({ id: i.id, reference: i.reference, payeeName: i.payeeName, accountLast4: i.accountLast4, amountPaise: i.amountPaise, status: i.status, utr: i.utr, failureReason: i.failureReason, newBeneficiary: i.status === "WITH_BANK" && !known.has(i.bankKey) })),
    })),
  };
}

/* --------------------------------------------------------- the e-mails */

const REMIND_BEFORE_DAYS = 2;
const REMIND_AFTER_DAYS = 5;

/**
 * Daily, after the close (cron "dealer-bank-run-notices"): once per month the commission report with its Excel files;
 * from two days before the payout day to five days after it, a reminder while a payout is not settled, naming the
 * next step. No account number is e-mailed. A no-op while the rule or the dealer programme is off.
 */
export async function sendBankRunNotices(now: Date = new Date()): Promise<{ sent: number } | { skipped: string }> {
  const rule = await getRule("dealerBankRun");
  if (!rule.enabled) return { skipped: "rule dealerBankRun off" };
  if (!(await isFeatureEnabled("dealer_programme_enabled"))) return { skipped: "dealer programme off" };
  const { sendOnce } = await import("./ceo-report");
  const { monthLabel, previousMonth } = await import("./monthly-payout");
  const { payoutReport, payoutReportFile } = await import("./payout-reports");
  const t = today(now);
  const month = previousMonth(t);
  const [closed] = await db.select({ m: dealerCommissionMonths.periodMonth }).from(dealerCommissionMonths).where(eq(dealerCommissionMonths.periodMonth, month));
  if (!closed) return { skipped: `${month} not closed yet` };

  const open = (await unsettled()).map((r) => r.p);
  const count = (s: string) => open.filter((p) => p.status === s).length;
  const steps = [
    count("DRAFT") ? `Approve ${count("DRAFT")} payout(s).` : null,
    count("APPROVED") ? `Make the payment file for ${count("APPROVED")} approved payout(s) and upload it to SBI.` : null,
    count("PROCESSING") ? `${count("PROCESSING")} payment(s) are with SBI: authorise them there, then upload SBI's result file (or enter each UTR).` : null,
    count("FAILED") ? `${count("FAILED")} failed payout(s) need a look.` : null,
  ].filter((s): s is string => Boolean(s));
  const payDay = `${t.slice(0, 7)}-${String((await getCommissionSettings()).payoutDayOfMonth).padStart(2, "0")}` as IsoDate;
  const payDayText = payDay.split("-").reverse().join("-");
  const url = `${(getEnv().AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "")}/admin/dealers/commission/bank-run`;
  const total = open.reduce((s, p) => s + net(p), 0);
  let sent = 0;

  // Switched on later in the month, the rule does not send an old month's report.
  if (t > addDays(payDay, REMIND_AFTER_DAYS)) return { skipped: "past the payout days" };
  const summary = await payoutReport("summary", { month });
  const held = await payoutReport("pending", { month });
  const rows = summary.rows.filter((r) => r[10] !== "CANCELLED");
  const report = {
    subject: `Dealer commission for ${monthLabel(month)}: ${rows.length} to pay on ${payDayText} — GoKesari`,
    text: [
      `Dealer commission for ${monthLabel(month)} is ready.`,
      "",
      ...(rows.length ? rows.map((r) => `- ${r[2]}: gross Rs ${r[6]}, TDS Rs ${r[7]}, to pay Rs ${r[9]}`) : ["No dealer has a payout this month."]),
      ...(held.rows.length ? ["", "Not paid this month:", ...held.rows.map((r) => `- ${r[1]}: Rs ${r[4]} (${r[5]})`)] : []),
      "",
      ...(steps.length ? [`To pay dealers by ${payDayText}:`, ...steps.map((s, i) => `${i + 1}. ${s}`), "", url] : []),
    ].join("\n"),
  };
  const files = [await payoutReportFile("summary", { month }, "xlsx"), await payoutReportFile("pending", { month }, "xlsx")].map((f) => ({ filename: f.filename, content: f.body, contentType: f.contentType }));
  for (const to of rule.notifyEmails) {
    if ((await sendOnce(`dealer-bank-run:REPORT:${month}:${to.toLowerCase()}`, { to, ...report, attachments: files }, now)) === "sent") sent += 1;
  }

  if (steps.length && t >= addDays(payDay, -REMIND_BEFORE_DAYS)) {
    const mail = {
      subject: `${t > payDay ? "Overdue" : "Reminder"}: ${open.length} dealer payout(s), ${rupees(total)}, pay day ${payDayText} — GoKesari`,
      text: [`${open.length} dealer commission payout(s), ${rupees(total)} in all, are not finished. Pay day: ${payDayText}.`, "", ...steps.map((s, i) => `${i + 1}. ${s}`), "", url].join("\n"),
    };
    for (const to of rule.notifyEmails) {
      if ((await sendOnce(`dealer-bank-run:REMIND:${t}:${to.toLowerCase()}`, { to, ...mail }, now)) === "sent") sent += 1;
    }
  }
  return { sent };
}
