/**
 * Commission earnings report (owner, 29-Nov-2026): on demand, for admins and operators, for any period — this month,
 * this quarter or this financial year (April–March, IST) or a from / to range — and for every dealer, one dealer or
 * one super dealer's team. For each dealer it shows what the money from his shops was split into:
 *
 *   dealer        commission accrued to the dealer and his team (dealer_commission_ledger, not reversed, every entry
 *                 type except the super franchisee's)
 *   super dealer  SUPER_FEE / SUPER_ORDER entries on the dealer's shops (paid by GoKesari on top)
 *   zone owners   a franchise zone's owner(s) earning on these shops (recurring zone share) — shown apart
 *   GoKesari      fees received (registration + renewal, before GST, net of refunds) + GoKesari's order commission on
 *                 delivered orders − everyone's commission above
 *
 * Taxes: GST collected on the fees (GoKesari pays it to the government), and the TDS actually deducted from the
 * dealer's and the super dealer's payouts paid in the period (whole payouts — a super dealer's payout covers his
 * whole team). A shop counts for the dealer it is with now. Read-only.
 *
 * Dates (owner, 09-Dec-2026): every amount is counted on the date it was earned, on the same basis as the fees —
 * fees by payment date, order commission by delivery date, and commission by EARNED_AT below: a one-time fee
 * commission (and the super franchisee's share of a shop's fee) on the date that fee was paid, a renewal commission on
 * its renewal payment's date, everything else (monthly order shares, bonuses, adjustments) on its ledger date (the
 * monthly ones are already dated inside their month). So a commission booked late (back-filled after a shop moved to
 * the dealer) lands in the month the fee came in, next to that fee. Reversed entries never count.
 *
 * A super franchisee chosen as the dealer also sees what he earned as super dealer on his team's shops ("as super
 * dealer", asSuperPaise) on his own row; on the team dealers' rows the same money stays under "super dealer earned".
 * The totals add it once (superEarnedPaise); asSuperPaise is shown, never added again.
 *
 * The dealer's weekly / monthly statements keep the ledger date on purpose: a statement already sent is not changed,
 * so a back-filled entry is reported in the statement of the week / month it was booked.
 */
import { sql, type SQL } from "drizzle-orm";

import { validationFailed } from "@/lib/errors";
import { db } from "@/server/db";
import { getRule } from "@/server/services/settings";

export type PeriodPreset = "month" | "quarter" | "year" | "custom";

export interface EarningsFilter {
  preset?: PeriodPreset | null;
  from?: string | null; // YYYY-MM-DD (IST), custom only
  to?: string | null; // YYYY-MM-DD (IST), inclusive
  dealerId?: string | null;
  superDealerId?: string | null;
}

export interface Period {
  label: string;
  from: string; // inclusive, IST date
  to: string; // inclusive, IST date
  start: Date;
  end: Date; // exclusive
}

const IST_MS = 330 * 60_000;
const isoDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
const addDays = (day: string, n: number) => isoDay(new Date(istStart(day).getTime() + n * 86_400_000));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The period for a preset, as of `now` (IST): this month, this financial-year quarter, this financial year, or from / to. */
export function resolvePeriod(f: EarningsFilter, now: Date = new Date()): Period {
  const today = isoDay(now);
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthEnd = (yy: number, mm: number) => addDays(`${mm === 12 ? yy + 1 : yy}-${pad(mm === 12 ? 1 : mm + 1)}-01`, -1);
  let from: string;
  let to: string;
  let label: string;
  const preset = f.preset ?? "month";
  if (preset === "custom") {
    from = (f.from ?? "").trim();
    to = (f.to ?? "").trim();
    if (!DAY.test(from) || !DAY.test(to)) throw validationFailed("Give the period as From and To dates (YYYY-MM-DD).", { fields: { from: "Required.", to: "Required." } });
    if (to < from) throw validationFailed("The To date is before the From date.", { fields: { to: "Check the dates." } });
    label = `${from} to ${to}`;
  } else if (preset === "quarter") {
    // Indian financial-year quarters: Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar.
    const qStartMonth = m >= 4 ? 4 + 3 * Math.floor((m - 4) / 3) : 1;
    from = `${y}-${pad(qStartMonth)}-01`;
    to = monthEnd(y, qStartMonth + 2);
    const fyStart = m >= 4 ? y : y - 1;
    const q = m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4;
    label = `Q${q} FY ${fyStart}-${String(fyStart + 1).slice(2)} (${from} to ${to})`;
  } else if (preset === "year") {
    const fyStart = m >= 4 ? y : y - 1;
    from = `${fyStart}-04-01`;
    to = `${fyStart + 1}-03-31`;
    label = `FY ${fyStart}-${String(fyStart + 1).slice(2)} (${from} to ${to})`;
  } else {
    from = `${y}-${pad(m)}-01`;
    to = monthEnd(y, m);
    label = new Date(`${from}T00:00:00+05:30`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  }
  return { label, from, to, start: istStart(from), end: istStart(addDays(to, 1)) };
}

/** One-time entry types paid on a shop's registration fee: dated by that fee's payment. */
export const FEE_DATED_TYPES = ["SCHEME_ONE_TIME", "SCHEME_TEAM", "ONE_TIME_FRANCHISE", "DIRECT_1", "SUPER_FEE"] as const;

/**
 * When a ledger entry (alias `l`) was earned. Fee-dated entries take the latest positive registration-fee payment of
 * their shop made on or before the entry was booked (the fee that earned it; a fee re-paid after a reversal counts
 * from its new date); a renewal commission ("RN:<payment>") takes that payment's date; the rest keep created_at.
 */
export function earnedAt(): SQL {
  const types = sql.join(FEE_DATED_TYPES.map((t) => sql`${t}`), sql`, `);
  return sql`(case
    when l.kind = 'ACCRUAL' and l.accrual_key like 'RN:%'
      then coalesce((select p.paid_at from shop_payments p where p.id::text = substring(l.accrual_key from 4 for 36)), l.created_at)
    when l.kind = 'ACCRUAL' and l.shop_id is not null and l.entry_type in (${types})
      then coalesce(
        (select max(p.paid_at) from shop_payments p
          where p.shop_id = l.shop_id and p.payment_type = 'REGISTRATION_FEE' and p.amount_paise > 0 and p.paid_at <= l.created_at),
        l.created_at)
    else l.created_at end)`;
}

/** TDS on an amount at `rateBp`, rounded to the paisa (₹519.48 at 20% → ₹103.90). Never on a negative amount. */
export function reportTds(paise: number, rateBp: number): number {
  return paise > 0 ? Math.round((paise * rateBp) / 10_000) : 0;
}

export interface EarningsRow {
  dealerId: string | null;
  dealerName: string;
  dealerCode: string | null;
  superDealerId: string | null;
  superDealerName: string | null;
  shops: number;
  feesReceivedPaise: number; // incl. GST
  gstOnFeesPaise: number;
  feesBasePaise: number;
  orderCommissionPaise: number;
  dealerEarnedPaise: number;
  /** A zone's franchise owner(s) earning on this dealer's shops (recurring zone share). */
  otherEarnedPaise: number;
  superEarnedPaise: number;
  /** This dealer's own earnings as a super franchisee, on his team's shops / fees (already in their rows' superEarnedPaise). */
  asSuperPaise: number;
  /** Of dealerEarnedPaise + asSuperPaise: the part already paid out (status PAID). The rest is still due. */
  paidPaise: number;
  /** dealerEarnedPaise + asSuperPaise: what this dealer earned in all (as dealer and as super dealer). */
  totalEarnedPaise: number;
  /** TDS at the report's rate (rule commissionReportTds) on totalEarnedPaise, and what is left. */
  reportTdsPaise: number;
  netPayablePaise: number;
  gokesariEarnedPaise: number;
  dealerTdsPaise: number;
  superTdsPaise: number;
}

/** A super franchisee's share, shop by shop (or one line for a joining / franchise fee), when he is the chosen dealer. */
export interface SuperLine {
  shopId: string | null;
  shopName: string;
  shopCode: string | null;
  /** The fee the share was earned on (before GST), and when it was paid (IST date). */
  feeBasePaise: number;
  feePaidOn: string | null;
  teamDealerName: string | null;
  amountPaise: number;
  paidPaise: number;
}

export interface ShopLine {
  shopId: string;
  shopName: string;
  shopCode: string | null;
  /** The (latest) registration / renewal fee paid in the period, IST date ("28-Nov-2026"); null if none. */
  feePaidOn: string | null;
  feesBasePaise: number;
  gstOnFeesPaise: number;
  orderCommissionPaise: number;
  dealerEarnedPaise: number;
  otherEarnedPaise: number;
  superEarnedPaise: number;
  gokesariEarnedPaise: number;
  /** Of dealerEarnedPaise: already paid out. */
  dealerPaidPaise: number;
}

export interface EarningsReport {
  period: Period;
  /** The TDS rate the report applies (rule commissionReportTds), in basis points. */
  tdsRateBp: number;
  scope: string;
  rows: EarningsRow[];
  totals: Omit<EarningsRow, "dealerId" | "dealerName" | "dealerCode" | "superDealerId" | "superDealerName">;
  /** One dealer chosen: his shops, line by line. */
  shops: ShopLine[] | null;
  /** One dealer chosen and he is (or was) a super franchisee: what he earned as super dealer, line by line. */
  superShops: SuperLine[] | null;
}

const num = (v: unknown) => Number(v ?? 0) || 0;

/**
 * The report. Rows: every non-internal dealer with a shop, an entry or a payout in the period (or the chosen dealer /
 * the chosen super dealer's team), then — for "all dealers" — one row for the shops with no dealer or with GoKesari's
 * own record (all theirs is GoKesari's).
 */
export async function earningsReport(f: EarningsFilter, now: Date = new Date()): Promise<EarningsReport> {
  const period = resolvePeriod(f, now);
  // Raw SQL takes the bounds as text (the driver does not serialise Date parameters here).
  const start = sql`${period.start.toISOString()}::timestamptz`;
  const end = sql`${period.end.toISOString()}::timestamptz`;
  const dealerId = f.dealerId?.trim() || null;
  const superId = f.superDealerId?.trim() || null;
  const uuid = /^[0-9a-f-]{36}$/i;
  const ea = earnedAt();
  const inPeriod = sql`${ea} >= ${start} and ${ea} < ${end}`;
  if (dealerId && !uuid.test(dealerId)) throw validationFailed("Unknown dealer.");
  if (superId && !uuid.test(superId)) throw validationFailed("Unknown super dealer.");

  // The super dealer of each dealer now (his current team), and the dealers in scope.
  const dealerRows = (
    await db.execute(sql`
      select d.id, d.legal_name as name,
             (select rc.code from dealer_codes dc join referral_codes rc on rc.id = dc.referral_code_id
               where dc.dealer_id = d.id and dc.kind <> 'SALESPERSON' and dc.status = 'ACTIVE' order by dc.created_at desc limit 1) as code,
             m.super_dealer_id, sd.legal_name as super_name
        from dealers d
        left join super_franchisee_members m on m.member_dealer_id = d.id and m.ends_at is null
        left join dealers sd on sd.id = m.super_dealer_id
       where d.is_internal = false
         ${dealerId ? sql`and d.id = ${dealerId}` : sql``}
         ${superId ? sql`and (m.super_dealer_id = ${superId} or d.id = ${superId})` : sql``}`)
  ) as unknown as { id: string; name: string; code: string | null; super_dealer_id: string | null; super_name: string | null }[];
  if (dealerId && !dealerRows.length) throw validationFailed("Unknown dealer.");
  const ids = dealerRows.map((d) => d.id);
  const idList = ids.length ? sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `) : sql`null::uuid`;

  // Per shop, for the dealers in scope (and, for "all", the shops with no dealer / GoKesari's own).
  const includeDirect = !dealerId && !superId;
  const shopRows = (
    await db.execute(sql`
      with scoped as (
        select s.id as shop_id, s.name as shop_name, s.registration_number as shop_code,
               case when d.id is null or d.is_internal then null else d.id end as dealer_id,
               coalesce(s.registration_fee_gst_rate_bp, 1800) as gst_bp
          from shops s
          left join shop_attributions a on a.shop_id = s.id and a.status = 'ACTIVE'
          left join dealers d on d.id = a.dealer_id
         where s.deleted_at is null
           and (${includeDirect ? sql`(d.id is null or d.is_internal or d.id in (${idList}))` : sql`d.id in (${idList})`})
      )
      select sc.shop_id, sc.shop_name, sc.shop_code, sc.dealer_id, sc.gst_bp,
             (select to_char(max(p.paid_at) at time zone 'Asia/Kolkata', 'DD-Mon-YYYY') from shop_payments p
               where p.shop_id = sc.shop_id and p.payment_type in ('REGISTRATION_FEE', 'RENEWAL') and p.amount_paise > 0
                 and p.paid_at >= ${start} and p.paid_at < ${end}) as fee_paid_on,
             coalesce((select sum(p.amount_paise) from shop_payments p
                        where p.shop_id = sc.shop_id and p.payment_type in ('REGISTRATION_FEE', 'RENEWAL', 'REFUND', 'REVERSAL')
                          and p.paid_at >= ${start} and p.paid_at < ${end}), 0) as fees,
             coalesce((select sum(o.commission_paise) from order_financials o
                        where o.shop_id = sc.shop_id and o.delivered_at >= ${start} and o.delivered_at < ${end}), 0) as order_commission,
             coalesce((select sum(l.amount_paise) from dealer_commission_ledger l
                        where l.shop_id = sc.shop_id and l.status <> 'REVERSED' and l.entry_type not in ('SUPER_FEE', 'SUPER_ORDER')
                          and l.dealer_id is not distinct from sc.dealer_id
                          and ${inPeriod}), 0) as dealer_earned,
             coalesce((select sum(l.amount_paise) from dealer_commission_ledger l
                        where l.shop_id = sc.shop_id and l.status = 'PAID' and l.entry_type not in ('SUPER_FEE', 'SUPER_ORDER')
                          and l.dealer_id is not distinct from sc.dealer_id
                          and ${inPeriod}), 0) as dealer_paid,
             coalesce((select sum(l.amount_paise) from dealer_commission_ledger l
                        where l.shop_id = sc.shop_id and l.status <> 'REVERSED' and l.entry_type not in ('SUPER_FEE', 'SUPER_ORDER')
                          and l.dealer_id is distinct from sc.dealer_id
                          and ${inPeriod}), 0) as other_earned,
             coalesce((select sum(l.amount_paise) from dealer_commission_ledger l
                        where l.shop_id = sc.shop_id and l.status <> 'REVERSED' and l.entry_type in ('SUPER_FEE', 'SUPER_ORDER')
                          and ${inPeriod}), 0) as super_earned
        from scoped sc`)
  ) as unknown as { shop_id: string; shop_name: string; shop_code: string | null; fee_paid_on: string | null; dealer_id: string | null; gst_bp: number; fees: string; order_commission: string; dealer_earned: string; dealer_paid: string; other_earned: string; super_earned: string }[];

  // Commission not tied to a shop (a joining / franchise fee's super share, adjustments) — by dealer.
  const noShop = ids.length
    ? ((
        await db.execute(sql`
          select l.dealer_id,
                 coalesce(sum(case when l.entry_type not in ('SUPER_FEE', 'SUPER_ORDER') then l.amount_paise end), 0) as dealer_earned,
                 coalesce(sum(case when l.entry_type not in ('SUPER_FEE', 'SUPER_ORDER') and l.status = 'PAID' then l.amount_paise end), 0) as dealer_paid
            from dealer_commission_ledger l
           where l.shop_id is null and l.status <> 'REVERSED' and l.dealer_id in (${idList})
             and ${inPeriod}
           group by l.dealer_id`)
      ) as unknown as { dealer_id: string; dealer_earned: string; dealer_paid: string }[])
    : [];

  // What the dealers in scope earned as super franchisees (on their teams' shops and fees), shop by shop.
  const asSuper = ids.length
    ? ((
        await db.execute(sql`
          select l.dealer_id, l.shop_id, s.name as shop_name, s.registration_number as shop_code, td.legal_name as team_dealer,
                 to_char(max(${ea}) at time zone 'Asia/Kolkata', 'DD-Mon-YYYY') as fee_paid_on,
                 coalesce(sum(l.base_paise) filter (where l.entry_type = 'SUPER_FEE'), 0) as fee_base,
                 coalesce(sum(l.amount_paise), 0) as amount,
                 coalesce(sum(l.amount_paise) filter (where l.status = 'PAID'), 0) as paid
            from dealer_commission_ledger l
            left join shops s on s.id = l.shop_id
            left join shop_attributions a on a.shop_id = l.shop_id and a.status = 'ACTIVE'
            left join dealers td on td.id = a.dealer_id
           where l.entry_type in ('SUPER_FEE', 'SUPER_ORDER') and l.status <> 'REVERSED' and l.dealer_id in (${idList})
             and ${inPeriod}
           group by l.dealer_id, l.shop_id, s.name, s.registration_number, td.legal_name`)
      ) as unknown as { dealer_id: string; shop_id: string | null; shop_name: string | null; shop_code: string | null; team_dealer: string | null; fee_paid_on: string | null; fee_base: string; amount: string; paid: string }[])
    : [];

  // TDS actually deducted on payouts paid in the period, by dealer (all his payouts — his own and his team members').
  const tdsIds = [...new Set([...ids, ...dealerRows.map((d) => d.super_dealer_id).filter((x): x is string => !!x)])];
  const tds = tdsIds.length
    ? ((
        await db.execute(sql`
          select dealer_id, coalesce(sum(tds_paise), 0) as tds from dealer_payout_batches
           where status = 'PAID' and paid_at >= ${start} and paid_at < ${end}
             and dealer_id in (${sql.join(tdsIds.map((i) => sql`${i}::uuid`), sql`, `)})
           group by dealer_id`)
      ) as unknown as { dealer_id: string; tds: string }[])
    : [];
  const tdsOf = new Map(tds.map((t) => [t.dealer_id, num(t.tds)]));

  const split = (fees: number, gstBp: number) => {
    const base = Math.round((fees * 10_000) / (10_000 + gstBp));
    return { base, gst: fees - base };
  };
  const lineOf = (s: (typeof shopRows)[number]): ShopLine => {
    const { base, gst } = split(num(s.fees), num(s.gst_bp));
    const dealer = num(s.dealer_earned);
    const other = num(s.other_earned);
    const sup = num(s.super_earned);
    const oc = num(s.order_commission);
    return { shopId: s.shop_id, shopName: s.shop_name, shopCode: s.shop_code, feePaidOn: s.fee_paid_on, feesBasePaise: base, gstOnFeesPaise: gst, orderCommissionPaise: oc, dealerEarnedPaise: dealer, otherEarnedPaise: other, superEarnedPaise: sup, gokesariEarnedPaise: base + oc - dealer - other - sup, dealerPaidPaise: num(s.dealer_paid) };
  };

  const blank = () => ({ shops: 0, feesReceivedPaise: 0, gstOnFeesPaise: 0, feesBasePaise: 0, orderCommissionPaise: 0, dealerEarnedPaise: 0, otherEarnedPaise: 0, superEarnedPaise: 0, asSuperPaise: 0, paidPaise: 0, totalEarnedPaise: 0, reportTdsPaise: 0, netPayablePaise: 0, gokesariEarnedPaise: 0, dealerTdsPaise: 0, superTdsPaise: 0 });
  const byDealer = new Map<string | null, ReturnType<typeof blank>>();
  for (const s of shopRows) {
    const acc = byDealer.get(s.dealer_id) ?? blank();
    const l = lineOf(s);
    acc.shops += 1;
    acc.feesReceivedPaise += num(s.fees);
    acc.feesBasePaise += l.feesBasePaise;
    acc.gstOnFeesPaise += l.gstOnFeesPaise;
    acc.orderCommissionPaise += l.orderCommissionPaise;
    acc.dealerEarnedPaise += l.dealerEarnedPaise;
    acc.otherEarnedPaise += l.otherEarnedPaise;
    acc.superEarnedPaise += l.superEarnedPaise;
    acc.gokesariEarnedPaise += l.gokesariEarnedPaise;
    acc.paidPaise += l.dealerPaidPaise;
    byDealer.set(s.dealer_id, acc);
  }
  for (const n of noShop) {
    const acc = byDealer.get(n.dealer_id) ?? blank();
    acc.dealerEarnedPaise += num(n.dealer_earned);
    acc.gokesariEarnedPaise -= num(n.dealer_earned);
    acc.paidPaise += num(n.dealer_paid);
    byDealer.set(n.dealer_id, acc);
  }
  for (const a of asSuper) {
    const acc = byDealer.get(a.dealer_id) ?? blank();
    acc.asSuperPaise += num(a.amount);
    acc.paidPaise += num(a.paid);
    byDealer.set(a.dealer_id, acc);
  }

  const tdsRateBp = (await getRule("commissionReportTds")).rateBp;
  const withTds = (acc: ReturnType<typeof blank>) => {
    acc.totalEarnedPaise = acc.dealerEarnedPaise + acc.asSuperPaise;
    acc.reportTdsPaise = reportTds(acc.totalEarnedPaise, tdsRateBp);
    acc.netPayablePaise = acc.totalEarnedPaise - acc.reportTdsPaise;
    return acc;
  };
  const rows: EarningsRow[] = [];
  for (const d of dealerRows) {
    const acc = withTds(byDealer.get(d.id) ?? blank());
    acc.dealerTdsPaise = tdsOf.get(d.id) ?? 0;
    acc.superTdsPaise = d.super_dealer_id ? (tdsOf.get(d.super_dealer_id) ?? 0) : 0;
    const empty = !acc.shops && !acc.dealerEarnedPaise && !acc.superEarnedPaise && !acc.asSuperPaise && !acc.dealerTdsPaise;
    if (empty && !dealerId) continue;
    rows.push({ dealerId: d.id, dealerName: d.name, dealerCode: d.code, superDealerId: d.super_dealer_id, superDealerName: d.super_name, ...acc });
  }
  rows.sort((a, b) => b.dealerEarnedPaise + b.superEarnedPaise + b.gokesariEarnedPaise - (a.dealerEarnedPaise + a.superEarnedPaise + a.gokesariEarnedPaise) || a.dealerName.localeCompare(b.dealerName));
  if (includeDirect && byDealer.has(null)) {
    rows.push({ dealerId: null, dealerName: "No dealer / GoKesari Direct", dealerCode: null, superDealerId: null, superDealerName: null, ...withTds(byDealer.get(null)!) });
  }

  const totals = blank();
  const supersCounted = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) if (k !== "superTdsPaise") totals[k] += r[k];
    // A super dealer's TDS is per payout, not per team member: count it once.
    if (r.superDealerId && !supersCounted.has(r.superDealerId)) {
      supersCounted.add(r.superDealerId);
      totals.superTdsPaise += r.superTdsPaise;
    }
  }
  const scope = dealerId ? `Dealer: ${rows[0]?.dealerName ?? "—"}` : superId ? `Super dealer's team: ${dealerRows.find((d) => d.id === superId)?.name ?? dealerRows[0]?.super_name ?? "—"}` : "All dealers";
  const shops = dealerId ? shopRows.filter((s) => s.dealer_id === dealerId).map(lineOf) : null;
  const mine = dealerId ? asSuper.filter((a) => a.dealer_id === dealerId) : [];
  const superShops = mine.length
    ? mine
        .map((a) => ({ shopId: a.shop_id, shopName: a.shop_name ?? "Team dealer's joining / franchise fee", shopCode: a.shop_code, feeBasePaise: num(a.fee_base), feePaidOn: a.fee_paid_on, teamDealerName: a.team_dealer, amountPaise: num(a.amount), paidPaise: num(a.paid) }))
        .sort((x, y) => (x.teamDealerName ?? "").localeCompare(y.teamDealerName ?? "") || x.shopName.localeCompare(y.shopName))
    : null;
  return { period, tdsRateBp, scope, rows, totals, shops, superShops };
}

const rs = (p: number) => (p / 100).toFixed(2);
/** "3%" from an amount and its base; "" when there is no base (order shares). */
export const rateOf = (amountPaise: number, basePaise: number) => (basePaise > 0 ? `${Math.round((amountPaise * 1000) / basePaise) / 10}%` : "");

/** The report as CSV (one row per dealer + a total; for one dealer, his shops follow). */
export function earningsReportCsv(r: EarningsReport): string {
  const q = (v: string | number | null) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const line = (cells: (string | number | null)[]) => cells.map(q).join(",");
  const out = [
    line(["GoKesari commission earnings report"]),
    line(["Period", r.period.label]),
    line(["Scope", r.scope]),
    "",
    line(["Dealer", "Code", "Super dealer", "Shops", "Fees received incl. GST (Rs)", "GST on fees (Rs)", "Order commission (Rs)", "Dealer earned (Rs)", "Zone franchise owners (Rs)", "Super dealer earned (Rs)", "Earned as super dealer (Rs)", "Total earned (Rs)", `TDS ${r.tdsRateBp / 100}% (Rs)`, "Net payable (Rs)", "Paid out (Rs)", "Still due (Rs)", "GoKesari earned (Rs)", "TDS deducted - dealer (Rs)", "TDS deducted - super dealer (Rs)"]),
    ...r.rows.map((x) => line([x.dealerName, x.dealerCode, x.superDealerName, x.shops, rs(x.feesReceivedPaise), rs(x.gstOnFeesPaise), rs(x.orderCommissionPaise), rs(x.dealerEarnedPaise), rs(x.otherEarnedPaise), rs(x.superEarnedPaise), rs(x.asSuperPaise), rs(x.totalEarnedPaise), rs(x.reportTdsPaise), rs(x.netPayablePaise), rs(x.paidPaise), rs(x.dealerEarnedPaise + x.asSuperPaise - x.paidPaise), rs(x.gokesariEarnedPaise), rs(x.dealerTdsPaise), rs(x.superTdsPaise)])),
    line(["Total", "", "", r.totals.shops, rs(r.totals.feesReceivedPaise), rs(r.totals.gstOnFeesPaise), rs(r.totals.orderCommissionPaise), rs(r.totals.dealerEarnedPaise), rs(r.totals.otherEarnedPaise), rs(r.totals.superEarnedPaise), rs(r.totals.asSuperPaise), rs(r.totals.totalEarnedPaise), rs(r.totals.reportTdsPaise), rs(r.totals.netPayablePaise), rs(r.totals.paidPaise), rs(r.totals.dealerEarnedPaise + r.totals.asSuperPaise - r.totals.paidPaise), rs(r.totals.gokesariEarnedPaise), rs(r.totals.dealerTdsPaise), rs(r.totals.superTdsPaise)]),
  ];
  if (r.shops) {
    out.push("", line(["As dealer: shop", "Code", "Fee paid on", "Fees before GST (Rs)", "GST on fees (Rs)", "Order commission (Rs)", "Dealer earned (Rs)", "Of which paid (Rs)", "Zone franchise owners (Rs)", "Super dealer earned (Rs)", "GoKesari earned (Rs)"]));
    for (const s of r.shops) out.push(line([s.shopName, s.shopCode, s.feePaidOn, rs(s.feesBasePaise), rs(s.gstOnFeesPaise), rs(s.orderCommissionPaise), rs(s.dealerEarnedPaise), rs(s.dealerPaidPaise), rs(s.otherEarnedPaise), rs(s.superEarnedPaise), rs(s.gokesariEarnedPaise)]));
  }
  if (r.superShops) {
    out.push("", line(["As super dealer: team dealer", "Shop", "Code", "Fee paid on", "Fee before GST (Rs)", "Rate", "Amount (Rs)", "Of which paid (Rs)"]));
    for (const s of r.superShops) out.push(line([s.teamDealerName, s.shopName, s.shopCode, s.feePaidOn, rs(s.feeBasePaise), rateOf(s.amountPaise, s.feeBasePaise), rs(s.amountPaise), rs(s.paidPaise)]));
  }
  return out.join("\n") + "\n";
}
