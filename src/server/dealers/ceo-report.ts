/**
 * Dealer reports for the CEO (owner, 06-Dec-2026: "same weekly and monthly e-mail is sent to ceo@gokesari.com").
 *
 *   - copyStatementToCeo: every dealer's weekly (Monday) and monthly (1st) commission statement is also e-mailed to
 *     rule dealerReports.ceoEmails (default ceo@gokesari.com), exactly as the dealer gets it, with "Copy:" in front;
 *   - sendCeoDealerSummary: one weekly and one monthly summary of all dealers in the same GoKesari layout as the
 *     dealer statement (report-email.ts): totals, then one row per dealer — shops live / started, commission, unpaid
 *     balance, what stops his payout, and whether his statement was e-mailed (a dealer without a sign-in is not).
 *
 * Each send is claimed once per period and address in scheduled_notices (already sent → skipped; a failed send
 * releases its claim, so the next run retries). Times in IST. docs/dealer-ceo-reports-2026-12.
 */
import { and, eq, isNull, sql } from "drizzle-orm";

import { getEnv } from "@/lib/env";
import { db } from "@/server/db";
import { dealerCodes, dealerCommissionLedger, dealers, referralCodes, scheduledNotices, type Dealer } from "@/server/db/schema";
import { sendEmail, type EmailAttachment } from "@/server/email/transport";
import { getFeatureFlag } from "@/server/services/feature-flags";
import { getRule } from "@/server/services/settings";
import { inr } from "./report-email";

const KIND = "DEALER_CEO_REPORT";

/* ============================================================== claim once */

/** Claims one send (true = ours to send). The row is written already sent, so no due-notice sweep picks it up. */
async function claim(key: string, now: Date): Promise<boolean> {
  const [row] = await db.insert(scheduledNotices).values({ kind: KIND, key, dueAt: now, sentAt: now }).onConflictDoNothing().returning({ id: scheduledNotices.id });
  return !!row;
}

async function release(key: string) {
  await db.delete(scheduledNotices).where(and(eq(scheduledNotices.kind, KIND), eq(scheduledNotices.key, key)));
}

export async function sendOnce(key: string, mail: { to: string; subject: string; text: string; html?: string; attachments?: EmailAttachment[] }, now: Date): Promise<"sent" | "already" | "failed"> {
  if (!(await claim(key, now))) return "already";
  try {
    await sendEmail(mail);
    return "sent";
  } catch (error) {
    console.error(`[dealer-ceo-report] ${key} not sent`, error);
    await release(key).catch(() => null);
    return "failed";
  }
}

/* ============================================================== 1. a copy of each statement */

/**
 * The CEO copy of one dealer's statement. `periodKey`: "WEEK:2026-11-23" or "MONTH:2026-11". A no-op when the rule's
 * copyEachStatement is off or the list is empty. Never throws: the dealer's own report must not fail because of it.
 */
export async function copyStatementToCeo(
  dealer: Pick<Dealer, "id" | "legalName">,
  periodKey: string,
  statement: { subject: string; text: string; html: string },
  now: Date = new Date(),
): Promise<number> {
  try {
    const rule = await getRule("dealerReports");
    if (!rule.copyEachStatement || rule.ceoEmails.length === 0) return 0;
    let sent = 0;
    for (const to of rule.ceoEmails) {
      const result = await sendOnce(
        `dealer-ceo-copy:${periodKey}:${dealer.id}:${to.toLowerCase()}`,
        {
          to,
          subject: `Copy: ${dealer.legalName} — ${statement.subject}`,
          text: `Copy of the statement e-mailed to ${dealer.legalName}.\n\n${statement.text}`,
          html: copyBanner(dealer.legalName) + statement.html,
        },
        now,
      );
      if (result === "sent") sent += 1;
    }
    return sent;
  } catch (error) {
    console.error("[dealer-ceo-report] copy failed", error);
    return 0;
  }
}

const copyBanner = (dealerName: string) =>
  `<div style="max-width:600px;margin:0 auto 8px;padding:10px 14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:13px;color:#57534e">` +
  `CEO copy — this is the statement e-mailed to <strong style="color:#1c1917">${esc(dealerName)}</strong>.</div>`;

/* ============================================================== 2. the summary of all dealers */

export interface CeoDealerRow {
  name: string;
  code: string | null;
  /** SENT: his statement was e-mailed; NO_SIGN_IN: he has no account, so none was sent. */
  emailed: "SENT" | "NO_SIGN_IN";
  live: number;
  started: number;
  commissionPaise: number;
  superPaise: number;
  unpaidPaise: number;
  /** What stops his payout ("PAN", "verified bank account", …); empty when ready. */
  missing: string[];
}

export interface CeoReportData {
  kind: "WEEK" | "MONTH";
  /** "November 2026" or "23-Nov-2026 to 29-Nov-2026". */
  periodLabel: string;
  rows: CeoDealerRow[];
  /** "5 Dec 2026". */
  nextPayout: string;
  generatedAt: Date;
  adminUrl: string;
}

const BRAND = "#ea580c";
const INK = "#1c1917";
const MUTED = "#57534e";
const LINE = "#e7e5e4";
const SOFT = "#fff7ed";

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const istStamp = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) + " IST";

/** Pure: subject, plain text and HTML of the CEO summary. Busiest dealers (by commission) first. */
export function renderCeoDealerReportEmail(d: CeoReportData): { subject: string; text: string; html: string } {
  const rows = [...d.rows].sort((a, b) => b.commissionPaise - a.commissionPaise || b.live - a.live || a.name.localeCompare(b.name));
  const sum = (f: (r: CeoDealerRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const t = {
    live: sum((r) => r.live),
    started: sum((r) => r.started),
    commission: sum((r) => r.commissionPaise),
    superShare: sum((r) => r.superPaise),
    unpaid: sum((r) => r.unpaidPaise),
    notReady: rows.filter((r) => r.missing.length > 0 && r.unpaidPaise > 0).length,
    noSignIn: rows.filter((r) => r.emailed === "NO_SIGN_IN").length,
  };
  const what = d.kind === "MONTH" ? "Monthly" : "Weekly";
  const subject = `${what} dealer report, ${d.periodLabel}: ${t.live} shops live, ${inr(t.commission)} commission — GoKesari`;
  const payoutLine = t.notReady
    ? `${t.notReady} ${t.notReady === 1 ? "dealer has" : "dealers have"} an unpaid balance but cannot be paid on ${d.nextPayout} until PAN / bank details are added.`
    : `Every dealer with a balance is ready for the payout on ${d.nextPayout}.`;

  /* ------------------------------------------------------------ plain text */
  const text = [
    `GoKesari — ${what.toLowerCase()} dealer report for the CEO`,
    `${d.periodLabel} · ${rows.length} dealers · generated ${istStamp(d.generatedAt)}`,
    "",
    `Shops live: ${t.live} · Registrations started: ${t.started}`,
    `Commission earned: ${inr(t.commission)}${t.superShare ? ` (incl. super franchisee share ${inr(t.superShare)})` : ""}`,
    `Earned and not paid yet (all dealers, to date): ${inr(t.unpaid)}`,
    payoutLine,
    "",
    "Dealers",
    ...(rows.length
      ? rows.map(
          (r) =>
            `  ${r.name}${r.code ? ` (${r.code})` : ""}: ${r.live} live, ${r.started} started, ${inr(r.commissionPaise)} earned, ${inr(r.unpaidPaise)} unpaid` +
            `${r.missing.length ? ` — needs ${r.missing.join(", ")}` : ""}${r.emailed === "NO_SIGN_IN" ? " — statement NOT e-mailed (no sign-in)" : ""}`,
        )
      : ["  No approved dealers."]),
    `  Total: ${t.live} live, ${t.started} started, ${inr(t.commission)} earned, ${inr(t.unpaid)} unpaid`,
    ...(t.noSignIn ? ["", `${t.noSignIn} ${t.noSignIn === 1 ? "dealer has" : "dealers have"} no sign-in, so no statement was e-mailed to them.`] : []),
    "",
    `Admin → Dealers: ${d.adminUrl}`,
  ].join("\n");

  /* ------------------------------------------------------------ HTML */
  const th = (label: string, right = false) =>
    `<th style="padding:8px 8px;background:#fafaf9;border-bottom:1px solid ${LINE};color:${MUTED};font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.4px;text-align:${right ? "right" : "left"}">${label}</th>`;
  const td = (html: string, right = false, strong = false) =>
    `<td style="padding:9px 8px;border-bottom:1px solid ${LINE};color:${INK};font-size:13px;vertical-align:top;text-align:${right ? "right" : "left"};${right ? "white-space:nowrap;" : ""}${strong ? "font-weight:600;" : ""}">${html}</td>`;
  const pill = (label: string, tone: "ok" | "warn" | "bad") => {
    const c = { ok: ["#dcfce7", "#166534"], warn: ["#fef3c7", "#92400e"], bad: ["#fee2e2", "#991b1b"] }[tone];
    return `<span style="display:inline-block;margin:2px 0;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;background:${c[0]};color:${c[1]};white-space:nowrap">${label}</span>`;
  };
  const tile = (label: string, value: string, hint: string) =>
    `<td width="25%" style="padding:5px"><div style="background:${SOFT};border:1px solid #fed7aa;border-radius:10px;padding:12px 10px">` +
    `<div style="font-size:11px;color:${MUTED}">${label}</div>` +
    `<div style="font-size:20px;font-weight:700;color:${INK};margin-top:4px">${value}</div>` +
    `<div style="font-size:11px;color:${MUTED};margin-top:2px">${hint}</div></div></td>`;

  const dealerRows = rows.length
    ? rows
        .map((r) => {
          const status = [
            r.emailed === "SENT" ? pill("Statement sent", "ok") : pill("Not e-mailed: no sign-in", "bad"),
            r.missing.length ? pill(`Needs ${r.missing.join(", ")}`, "warn") : r.unpaidPaise > 0 ? pill("Payout ready", "ok") : "",
          ]
            .filter(Boolean)
            .join("<br>");
          return (
            `<tr>` +
            td(`${esc(r.name)}${r.code ? `<div style="color:${MUTED};font-size:11px">${esc(r.code)}</div>` : ""}`) +
            td(String(r.live), true) +
            td(String(r.started), true) +
            td(`${inr(r.commissionPaise)}${r.superPaise ? `<div style="color:${MUTED};font-size:11px;font-weight:400">incl. ${inr(r.superPaise)} team</div>` : ""}`, true, true) +
            td(inr(r.unpaidPaise), true) +
            td(status) +
            `</tr>`
          );
        })
        .join("")
    : `<tr><td colspan="6" style="padding:14px 10px;color:${MUTED};font-size:14px">No approved dealers.</td></tr>`;
  const totalRow =
    `<tr><td style="padding:10px 8px;background:${SOFT};font-weight:700;color:${INK};font-size:13px">Total</td>` +
    [String(t.live), String(t.started)].map((v) => `<td style="padding:10px 8px;background:${SOFT};font-weight:700;color:${INK};font-size:13px;text-align:right">${v}</td>`).join("") +
    `<td style="padding:10px 8px;background:${SOFT};font-weight:700;color:${BRAND};font-size:13px;text-align:right;white-space:nowrap">${inr(t.commission)}</td>` +
    `<td style="padding:10px 8px;background:${SOFT};font-weight:700;color:${INK};font-size:13px;text-align:right;white-space:nowrap">${inr(t.unpaid)}</td>` +
    `<td style="padding:10px 8px;background:${SOFT}"></td></tr>`;

  const html =
    `<div style="background:#f5f5f4;padding:24px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">` +
    `<table role="presentation" width="640" align="center" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${LINE}">` +
    `<tr><td style="background:${BRAND};padding:20px 24px;color:#fff">` +
    `<div style="font-size:20px;font-weight:700">GoKesari</div>` +
    `<div style="font-size:14px;opacity:.95;margin-top:2px">${what} dealer report for the CEO · ${esc(d.periodLabel)}</div></td></tr>` +
    `<tr><td style="padding:22px 20px">` +
    `<div style="font-size:12px;color:${MUTED}">${rows.length} ${rows.length === 1 ? "dealer" : "dealers"} · generated ${esc(istStamp(d.generatedAt))}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px -5px 0"><tr>` +
    tile("Commission earned", inr(t.commission), d.periodLabel) +
    tile("Shops live", String(t.live), `${t.started} started`) +
    tile("Not paid yet", inr(t.unpaid), "all dealers, to date") +
    tile("Payout blocked", String(t.notReady), t.notReady ? "missing PAN / bank" : "none") +
    `</tr></table>` +
    `<h3 style="margin:26px 0 10px;font-size:16px;color:${INK}">Dealers</h3>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid ${LINE}">` +
    `<tr>${th("Dealer")}${th("Live", true)}${th("Started", true)}${th("Commission", true)}${th("Unpaid", true)}${th("Status")}</tr>` +
    dealerRows +
    totalRow +
    `</table>` +
    `<div style="margin:22px 0 0;border:1px solid ${t.notReady ? "#fcd34d" : "#bbf7d0"};background:${t.notReady ? "#fffbeb" : "#f0fdf4"};border-radius:10px;padding:14px 16px;font-size:14px;color:${INK};line-height:1.5">` +
    `${esc(payoutLine)}${t.noSignIn ? `<br>${t.noSignIn} ${t.noSignIn === 1 ? "dealer has" : "dealers have"} no sign-in, so no statement was e-mailed to them.` : ""}</div>` +
    `<p style="margin:22px 0 0"><a href="${esc(d.adminUrl)}" style="display:inline-block;padding:12px 22px;background:${BRAND};color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Open Admin → Dealers</a></p>` +
    `<p style="margin:18px 0 0;font-size:12px;color:#78716c;line-height:1.5">"Live": the shop paid its fee and was approved in the period. "Started": registered with the dealer's code in the period, not live yet. ` +
    `Commission is after reversals. Each dealer's own statement is copied to you separately. All times IST.</p>` +
    `</td></tr></table></div>`;

  return { subject, text, html };
}

/** The numbers of the summary for [from, to). */
export async function ceoReportData(kind: CeoReportData["kind"], from: Date, to: Date, periodLabel: string, now: Date = new Date()): Promise<CeoReportData> {
  const { shopsInPeriod, commissionInPeriod, nextPayoutLabel } = await import("./report-extras");
  const { payeeStatus, payeeChecksApply, getCommissionSettings } = await import("./commission");
  const list = await db.select().from(dealers).where(and(eq(dealers.status, "APPROVED"), eq(dealers.isInternal, false)));
  const checks = await payeeChecksApply(null);
  const rows: CeoDealerRow[] = [];
  for (const dealer of list) {
    const shops = await shopsInPeriod([dealer.id], from, to);
    const { totalPaise, superPaise } = await commissionInPeriod(dealer.id, from, to);
    const [unpaid] = await db
      .select({ total: sql<number>`coalesce(sum(${dealerCommissionLedger.amountPaise}), 0)::bigint` })
      .from(dealerCommissionLedger)
      .where(and(eq(dealerCommissionLedger.dealerId, dealer.id), isNull(dealerCommissionLedger.payeeMemberId), sql`${dealerCommissionLedger.status} not in ('PAID', 'REVERSED')`));
    const [code] = await db
      .select({ code: referralCodes.code })
      .from(dealerCodes)
      .innerJoin(referralCodes, eq(referralCodes.id, dealerCodes.referralCodeId))
      .where(and(eq(dealerCodes.dealerId, dealer.id), isNull(dealerCodes.salespersonId), eq(dealerCodes.kind, "DEALER"), eq(dealerCodes.status, "ACTIVE")))
      .limit(1);
    const status = checks ? await payeeStatus(db, dealer.id, null) : { missing: [] as string[] };
    rows.push({
      name: dealer.legalName,
      code: code?.code ?? null,
      emailed: dealer.userId ? "SENT" : "NO_SIGN_IN",
      live: shops.filter((s) => s.state === "LIVE").length,
      started: shops.filter((s) => s.state === "STARTED").length,
      commissionPaise: totalPaise,
      superPaise,
      unpaidPaise: Number(unpaid?.total ?? 0),
      missing: status.missing,
    });
  }
  const { payoutDayOfMonth } = await getCommissionSettings();
  return {
    kind,
    periodLabel,
    rows,
    nextPayout: nextPayoutLabel(payoutDayOfMonth, now),
    generatedAt: now,
    adminUrl: `${(getEnv().AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "")}/admin/dealers`,
  };
}

/**
 * The CEO summary: WEEK on Mondays (last Monday–Sunday), MONTH on the 1st (last month). Run by the 05:00 IST daily
 * cron after the dealers' own reports; a no-op on other days, while the dealer programme is off or rule
 * dealerReports.ceoSummary is off. Once per period and address.
 */
export async function sendCeoDealerSummary(kind: CeoReportData["kind"], now: Date = new Date()): Promise<{ sent: number; period: string } | { skipped: string }> {
  const { todayIn, isoWeekday } = await import("@/lib/dates");
  const today = todayIn("Asia/Kolkata", now);
  if (kind === "WEEK" && isoWeekday(today) !== 1) return { skipped: "not a Monday" };
  if (kind === "MONTH" && !today.endsWith("-01")) return { skipped: "not the 1st" };
  if (!(await getFeatureFlag("dealer_programme_enabled")).enabled) return { skipped: "dealer programme off" };
  const rule = await getRule("dealerReports");
  if (!rule.ceoSummary || rule.ceoEmails.length === 0) return { skipped: "CEO summary off" };

  let from: Date, to: Date, label: string, periodKey: string;
  if (kind === "WEEK") {
    const { reportPeriod } = await import("./team-report");
    const p = reportPeriod("WEEK", now);
    ({ from, to, label } = p);
    periodKey = `WEEK:${p.fromDate}`;
  } else {
    const { previousMonth } = await import("./report-extras");
    const p = previousMonth(now);
    ({ from, to, label } = p);
    periodKey = `MONTH:${p.month}`;
  }
  const mail = renderCeoDealerReportEmail(await ceoReportData(kind, from, to, label, now));
  let sent = 0;
  for (const to of rule.ceoEmails) {
    if ((await sendOnce(`dealer-ceo-summary:${periodKey}:${to.toLowerCase()}`, { to, ...mail }, now)) === "sent") sent += 1;
  }
  return { sent, period: periodKey };
}
