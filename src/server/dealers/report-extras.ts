/**
 * Dealer report e-mails, additions (owner, 27-Nov-2026):
 *   - the Monday weekly report lists the shops (by name) registered under the dealer last week;
 *   - a monthly report on the 1st of every month (05:00 IST) with last month's shops and commission;
 *   - a super franchisee (0226) also gets his team: each team dealer's shops and commission, and his own share.
 * Shops come from shop_attributions, so every dealer model is covered (not only TIERED networks):
 *   "live" = paid and approved (activated) in the period; "started" = registered with his code in the period, not live yet.
 */
import { and, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";

import { addDays, todayIn } from "@/lib/dates";
import { db } from "@/server/db";
import { dealerCodes, dealerCommissionLedger, dealers, referralCodes, shopAttributions, shops, superFranchiseeMembers, superFranchisees, type Dealer } from "@/server/db/schema";
import { getEnv } from "@/lib/env";
import { renderDealerReportEmail, type DealerReportData, type DealerReportShop } from "./report-email";
import { NOTIFICATION_TYPES } from "@/server/notifications/types";
import { getFeatureFlag } from "@/server/services/feature-flags";
import { notify } from "@/server/services/notifications";

const ZONE = "Asia/Kolkata";
const OFFSET = "+05:30";
/** At most this many shop lines in one e-mail; the rest are counted. */
const MAX_SHOP_LINES = 40;

export interface DetailLine {
  label: string;
  value: string;
}

export interface PeriodShop {
  dealerId: string;
  name: string;
  city: string | null;
  state: "LIVE" | "STARTED";
  at: Date;
}

const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: ZONE }).replace(/ /g, "-");

/** Shops of these dealers that went live, or were started and are not live yet, in [from, to). */
export async function shopsInPeriod(dealerIds: string[], from: Date, to: Date): Promise<PeriodShop[]> {
  if (!dealerIds.length) return [];
  const rows = await db
    .select({ dealerId: shopAttributions.dealerId, name: shops.name, city: shops.city, createdAt: shopAttributions.createdAt, activatedAt: shopAttributions.activatedAt })
    .from(shopAttributions)
    .innerJoin(shops, eq(shops.id, shopAttributions.shopId))
    .where(
      and(
        inArray(shopAttributions.dealerId, dealerIds),
        eq(shopAttributions.status, "ACTIVE"),
        or(and(gte(shopAttributions.activatedAt, from), lt(shopAttributions.activatedAt, to)), and(gte(shopAttributions.createdAt, from), lt(shopAttributions.createdAt, to))),
      ),
    );
  return rows
    .map((r) => {
      const live = !!r.activatedAt && r.activatedAt >= from && r.activatedAt < to;
      return { dealerId: r.dealerId, name: r.name, city: r.city, state: live ? ("LIVE" as const) : ("STARTED" as const), at: live ? r.activatedAt! : r.createdAt };
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Commission earned by a dealer in [from, to), less reversals; by entry type group. */
export async function commissionInPeriod(dealerId: string, from: Date, to: Date): Promise<{ totalPaise: number; superPaise: number }> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${dealerCommissionLedger.amountPaise}), 0)::bigint`,
      sup: sql<number>`coalesce(sum(${dealerCommissionLedger.amountPaise}) filter (where ${dealerCommissionLedger.entryType} in ('SUPER_FEE', 'SUPER_ORDER')), 0)::bigint`,
    })
    .from(dealerCommissionLedger)
    .where(and(eq(dealerCommissionLedger.dealerId, dealerId), ne(dealerCommissionLedger.status, "REVERSED"), gte(dealerCommissionLedger.createdAt, from), lt(dealerCommissionLedger.createdAt, to)));
  return { totalPaise: Number(row?.total ?? 0), superPaise: Number(row?.sup ?? 0) };
}

/** "Shop: Sharma Kirana, Pune — live 24-Nov" lines, live shops first. */
export function shopLines(list: PeriodShop[], who?: Map<string, string>): DetailLine[] {
  const ordered = [...list.filter((s) => s.state === "LIVE"), ...list.filter((s) => s.state === "STARTED")];
  const lines = ordered.slice(0, MAX_SHOP_LINES).map((s) => ({
    label: `Shop${who ? ` (${who.get(s.dealerId) ?? "team"})` : ""}`,
    value: `${s.name}${s.city ? `, ${s.city}` : ""} — ${s.state === "LIVE" ? `live ${day(s.at)}` : `registration started ${day(s.at)}`}`,
  }));
  if (ordered.length > MAX_SHOP_LINES) lines.push({ label: "More shops", value: `${ordered.length - MAX_SHOP_LINES} more on your dealer page` });
  return lines;
}

/** The team of a super franchisee (dealers whose link is open now), or [] when he is not one. */
export async function superTeam(superDealerId: string): Promise<{ id: string; name: string }[]> {
  const [sf] = await db.select({ status: superFranchisees.status }).from(superFranchisees).where(eq(superFranchisees.dealerId, superDealerId));
  if (sf?.status !== "ACTIVE") return [];
  return db
    .select({ id: dealers.id, name: dealers.legalName })
    .from(superFranchiseeMembers)
    .innerJoin(dealers, eq(dealers.id, superFranchiseeMembers.memberDealerId))
    .where(and(eq(superFranchiseeMembers.superDealerId, superDealerId), isNull(superFranchiseeMembers.endsAt)))
    .orderBy(dealers.legalName);
}

/**
 * A super franchisee's team for [from, to): one line per team dealer (shops live / started, commission), his own
 * share, and the team's shops by name. `active` = anything happened.
 */
export async function superTeamLines(superDealerId: string, from: Date, to: Date): Promise<{ lines: DetailLine[]; active: boolean; teamSize: number }> {
  const team = await superTeam(superDealerId);
  if (!team.length) return { lines: [], active: false, teamSize: 0 };
  const list = await shopsInPeriod(
    team.map((t) => t.id),
    from,
    to,
  );
  const lines: DetailLine[] = [];
  let active = list.length > 0;
  for (const t of team) {
    const mine = list.filter((s) => s.dealerId === t.id);
    const { totalPaise } = await commissionInPeriod(t.id, from, to);
    if (totalPaise !== 0) active = true;
    lines.push({ label: `Team: ${t.name}`, value: `${mine.filter((s) => s.state === "LIVE").length} shops live, ${mine.filter((s) => s.state === "STARTED").length} started, ${inr(totalPaise)} commission` });
  }
  const { superPaise } = await commissionInPeriod(superDealerId, from, to);
  if (superPaise !== 0) active = true;
  lines.push({ label: "Your super franchisee share", value: inr(superPaise) });
  lines.push(...shopLines(list, new Map(team.map((t) => [t.id, t.name]))));
  return { lines, active, teamSize: team.length };
}

/* ======================================================= monthly report */

/** The calendar month before `now` (IST): its key, [from, to) and label. */
export function previousMonth(now: Date = new Date()): { month: string; from: Date; to: Date; label: string } {
  const today = todayIn(ZONE, now);
  const to = new Date(`${today.slice(0, 7)}-01T00:00:00${OFFSET}`);
  const lastDay = addDays(`${today.slice(0, 7)}-01` as Parameters<typeof addDays>[0], -1);
  const month = lastDay.slice(0, 7);
  const from = new Date(`${month}-01T00:00:00${OFFSET}`);
  return { month, from, to, label: from.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: ZONE }) };
}

/**
 * The monthly report (owner, 27-Nov-2026: "on the 1st of every month"): at the 05:00 IST daily run on the 1st, to every
 * approved dealer with a sign-in — last month's shops by name (live / started), the commission earned in it, and for a
 * super franchisee his team. Sent even when the month was quiet, once per dealer and month. The statement and payout
 * on the payout day (the 5th) stay as they are. A no-op on other days or while the dealer programme is off.
 */
export async function sendMonthlyReports(now: Date = new Date()): Promise<{ sent: number } | { skipped: string }> {
  if (!todayIn(ZONE, now).endsWith("-01")) return { skipped: "not the 1st" };
  if (!(await getFeatureFlag("dealer_programme_enabled")).enabled) return { skipped: "dealer programme off" };
  const { month, from, to, label } = previousMonth(now);
  const list = await db.select().from(dealers).where(and(eq(dealers.status, "APPROVED"), eq(dealers.isInternal, false)));
  let sent = 0;
  for (const dealer of list) {
    if (!dealer.userId) continue;
    const own = await shopsInPeriod([dealer.id], from, to);
    const { totalPaise } = await commissionInPeriod(dealer.id, from, to);
    const live = own.filter((s) => s.state === "LIVE").length;
    const started = own.filter((s) => s.state === "STARTED").length;
    // Owner, 01-Dec-2026: the e-mail is a proper statement (report-email.ts); the in-app notice keeps the short text.
    const statement = await dealerStatementEmail(dealer, "MONTH", from, to, label, now);
    await notify({
      userId: dealer.userId,
      type: NOTIFICATION_TYPES.DEALER_TEAM_REPORT,
      vars: { period: "Monthly", label: `${label} — ${dealer.legalName}`, started, registered: live, commission: inr(totalPaise) },
      actionUrl: "/dealer#team-performance",
      channels: ["EMAIL"],
      emailContent: statement,
      dedupeKey: `dealer-monthly-report:${month}:${dealer.id}:${dealer.userId}`,
    });
    sent += 1;
    // Owner, 06-Dec-2026: the CEO (rule dealerReports.ceoEmails, default ceo@gokesari.com) gets the same monthly statement.
    await (await import("./ceo-report")).copyStatementToCeo(dealer, `MONTH:${month}`, statement, now);
  }
  return { sent };
}

/* ======================================================= the statement e-mail (owner, 01-Dec-2026) */

/**
 * The Indian financial year (1 April – 31 March) that contains the last day of [from, to): its start as an instant and
 * the label "Financial year 2026-27 to date (Apr – Nov 2026)".
 */
export function financialYearToDate(to: Date): { start: Date; label: string } {
  const last = new Date(to.getTime() - 1);
  const ist = todayIn(ZONE, last);
  const [y, m] = ist.split("-").map(Number);
  const fy = m >= 4 ? y : y - 1;
  const start = new Date(`${fy}-04-01T00:00:00${OFFSET}`);
  const month = (d: Date) => d.toLocaleDateString("en-IN", { month: "short", timeZone: ZONE });
  const range = fy !== y ? `Apr ${fy} – ${month(last)} ${y}` : m === 4 ? `Apr ${y}` : `Apr – ${month(last)} ${y}`;
  return { start, label: `Financial year ${fy}-${String((fy + 1) % 100).padStart(2, "0")} to date (${range})` };
}

/** The next payout day on or after today (IST), as "5 Dec 2026". */
export function nextPayoutLabel(payoutDay: number, now: Date = new Date()): string {
  const today = todayIn(ZONE, now);
  const [y, m, dd] = today.split("-").map(Number);
  const target = dd <= payoutDay ? new Date(Date.UTC(y, m - 1, payoutDay)) : new Date(Date.UTC(y, m, payoutDay));
  return target.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * The numbers of one dealer's statement for [from, to): his shops (went live or started in the period, or earned in
 * it — a commission line back-filled later shows its shop too), each with its fee and his commission on it; for a
 * super franchisee his team's shops with his share; the balance not paid yet and what stops a payout.
 */
export async function dealerStatementData(dealer: Dealer, kind: DealerReportData["kind"], from: Date, to: Date, periodLabel: string, now: Date = new Date()): Promise<DealerReportData> {
  const lines = await db
    .select({ shopId: dealerCommissionLedger.shopId, entryType: dealerCommissionLedger.entryType, amountPaise: dealerCommissionLedger.amountPaise })
    .from(dealerCommissionLedger)
    .where(and(eq(dealerCommissionLedger.dealerId, dealer.id), ne(dealerCommissionLedger.status, "REVERSED"), gte(dealerCommissionLedger.createdAt, from), lt(dealerCommissionLedger.createdAt, to)));
  const isSuper = (t: string | null) => t === "SUPER_FEE" || t === "SUPER_ORDER";
  const own = new Map<string, number>();
  const share = new Map<string, number>();
  let ownPaise = 0;
  let superPaise = 0;
  for (const l of lines) {
    const target = isSuper(l.entryType) ? share : own;
    if (isSuper(l.entryType)) superPaise += l.amountPaise;
    else ownPaise += l.amountPaise;
    if (l.shopId) target.set(l.shopId, (target.get(l.shopId) ?? 0) + l.amountPaise);
  }

  const rowsFor = async (dealerIds: string[], earned: Map<string, number>) => {
    if (!dealerIds.length) return [];
    const inPeriod = or(and(gte(shopAttributions.activatedAt, from), lt(shopAttributions.activatedAt, to)), and(gte(shopAttributions.createdAt, from), lt(shopAttributions.createdAt, to)));
    const ids = [...earned.keys()];
    const rows = await db
      .select({ id: shops.id, dealerId: shopAttributions.dealerId, name: shops.name, city: shops.city, fee: shops.feePaymentStatus, createdAt: shopAttributions.createdAt, activatedAt: shopAttributions.activatedAt, attrStatus: shopAttributions.status })
      .from(shopAttributions)
      .innerJoin(shops, eq(shops.id, shopAttributions.shopId))
      .where(and(inArray(shopAttributions.dealerId, dealerIds), ids.length ? or(and(eq(shopAttributions.status, "ACTIVE"), inPeriod), inArray(shops.id, ids)) : and(eq(shopAttributions.status, "ACTIVE"), inPeriod)));
    return rows
      .map((r) => ({
        dealerId: r.dealerId,
        name: r.name,
        city: r.city,
        state: r.activatedAt ? ("LIVE" as const) : ("STARTED" as const),
        at: r.activatedAt ?? r.createdAt,
        feePaid: r.fee === "PAID",
        commissionPaise: earned.get(r.id) ?? 0,
      }))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  };

  const shopRows: DealerReportShop[] = (await rowsFor([dealer.id], own)).map((r) => ({ name: r.name, city: r.city, state: r.state, at: r.at, feePaid: r.feePaid, commissionPaise: r.commissionPaise }));
  const teamMembers = await superTeam(dealer.id);
  const [sf] = await db.select({ status: superFranchisees.status }).from(superFranchisees).where(eq(superFranchisees.dealerId, dealer.id));
  const names = new Map(teamMembers.map((t) => [t.id, t.name]));
  const team = sf?.status === "ACTIVE" ? (await rowsFor(teamMembers.map((t) => t.id), share)).map(({ dealerId, ...s }) => ({ ...s, dealer: names.get(dealerId) ?? "team" })) : null;

  const fyd = financialYearToDate(to);
  const [ytd] = await db
    .select({ total: sql<number>`coalesce(sum(${dealerCommissionLedger.amountPaise}), 0)::bigint` })
    .from(dealerCommissionLedger)
    .where(and(eq(dealerCommissionLedger.dealerId, dealer.id), ne(dealerCommissionLedger.status, "REVERSED"), gte(dealerCommissionLedger.createdAt, fyd.start), lt(dealerCommissionLedger.createdAt, to)));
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
  const { payeeStatus, payeeChecksApply, getCommissionSettings } = await import("./commission");
  const status = await payeeStatus(db, dealer.id, null);
  const missing = status.missing.length && (await payeeChecksApply(null)) ? status.missing : [];
  const { payoutDayOfMonth } = await getCommissionSettings();

  return {
    kind,
    periodLabel,
    dealerName: dealer.legalName,
    contactName: dealer.contactName,
    code: code?.code ?? null,
    shops: shopRows,
    ownPaise,
    team,
    teamSize: teamMembers.length,
    superPaise,
    unpaidPaise: Number(unpaid?.total ?? 0),
    ytd: { label: fyd.label, paise: Number(ytd?.total ?? 0) },
    nextPayout: nextPayoutLabel(payoutDayOfMonth, now),
    missing,
    dealerUrl: `${(getEnv().AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "")}/dealer`,
  };
}

/** The statement e-mail (subject, text, HTML) for notify's emailContent. */
export async function dealerStatementEmail(dealer: Dealer, kind: DealerReportData["kind"], from: Date, to: Date, periodLabel: string, now: Date = new Date()) {
  return renderDealerReportEmail(await dealerStatementData(dealer, kind, from, to, periodLabel, now));
}
