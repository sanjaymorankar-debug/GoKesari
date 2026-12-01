/**
 * The dealer commission statement e-mail (owner, 01-Dec-2026: "make it a good, presentable report").
 *
 * One layout for the weekly (Monday) and monthly (1st) dealer reports: a branded header, the period, three
 * summary figures, the commission breakdown, the dealer's shops (each with its fee and commission), a super
 * franchisee's team (each team dealer's numbers and his share from them), the balance not paid yet and what
 * the dealer must add before it can be paid. Pure: report-extras.ts gathers the numbers.
 *
 * E-mail clients ignore most CSS, so the layout is tables with inline styles only, 600 px wide.
 */

export interface DealerReportShop {
  name: string;
  city: string | null;
  /** LIVE: paid and approved in the period; STARTED: registered with the dealer's code, not live yet. */
  state: "LIVE" | "STARTED";
  at: Date;
  feePaid: boolean;
  /** The dealer's own commission on this shop in the period (0 while the fee is unpaid). */
  commissionPaise: number;
}

/** A shop of a super franchisee's team dealer: same columns as the dealer's own shops, plus whose shop it is. */
export interface DealerReportTeamShop extends DealerReportShop {
  /** The team dealer who brought the shop. */
  dealer: string;
}

export interface DealerReportData {
  kind: "DAY" | "WEEK" | "MONTH";
  /** "November 2026" or "23 Nov – 29 Nov 2026". */
  periodLabel: string;
  dealerName: string;
  /** Greeting name (the dealer's contact); falls back to the dealer name. */
  contactName: string | null;
  code: string | null;
  shops: DealerReportShop[];
  /** The dealer's own commission in the period (his shops), after reversals. */
  ownPaise: number;
  /** A super franchisee: his team's shops in the period (commissionPaise = his share), else null. */
  team: DealerReportTeamShop[] | null;
  /** A super franchisee: how many dealers are in his team. */
  teamSize: number;
  /** The super franchisee share in the period (0 when not one). */
  superPaise: number;
  /** All commission earned and not paid out yet, to date. */
  unpaidPaise: number;
  /**
   * Owner, 01-Dec-2026: what the dealer earned in the Indian financial year (1 April onwards) up to the end of this
   * period, after reversals — "Financial year 2026-27 to date (Apr – Nov 2026)".
   */
  ytd: { label: string; paise: number };
  /** "5 Dec 2026": the next payout day. */
  nextPayout: string;
  /** What stops a payout ("PAN", "verified bank account", …); empty when ready. */
  missing: string[];
  /** Full URL of the dealer page. */
  dealerUrl: string;
}

const BRAND = "#ea580c";
const INK = "#1c1917";
const MUTED = "#57534e";
const LINE = "#e7e5e4";
const SOFT = "#fff7ed";

export const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Pure: subject, plain text and HTML of the statement. */
export function renderDealerReportEmail(d: DealerReportData): { subject: string; text: string; html: string } {
  const total = d.ownPaise + d.superPaise;
  const live = d.shops.filter((s) => s.state === "LIVE");
  const started = d.shops.filter((s) => s.state === "STARTED");
  const what = d.kind === "MONTH" ? "Monthly" : d.kind === "WEEK" ? "Weekly" : "Daily";
  const subject = `${what} commission statement, ${d.periodLabel}: ${inr(total)} earned — GoKesari`;
  const greeting = `Dear ${d.contactName?.trim() || d.dealerName},`;
  const intro =
    total > 0
      ? `Here is your GoKesari commission for ${d.periodLabel}. You earned ${inr(total)}${d.superPaise > 0 ? `, including ${inr(d.superPaise)} as super franchisee` : ""}.`
      : `Here is your GoKesari dealer statement for ${d.periodLabel}. No commission was earned in this period.`;
  const payoutLine = d.missing.length
    ? `To receive your payout, add your ${d.missing.join(", ")} on your dealer page. Until then, the balance waits for you.`
    : `Your next payout is on ${d.nextPayout}, to your verified bank account.`;

  /* ------------------------------------------------------------ plain text */
  const text = [
    `GoKesari — ${what.toLowerCase()} commission statement`,
    `${d.dealerName}${d.code ? ` (dealer code ${d.code})` : ""} · ${d.periodLabel}`,
    "",
    greeting,
    intro,
    "",
    `Commission this period: ${inr(total)}`,
    `  From your shops: ${inr(d.ownPaise)}`,
    ...(d.team ? [`  Super franchisee share: ${inr(d.superPaise)}`] : []),
    `Shops live: ${live.length} · Registrations started: ${started.length}`,
    "",
    "Your shops",
    ...(d.shops.length
      ? [...d.shops.map((s) => `  ${day(s.at)}  ${s.name}${s.city ? `, ${s.city}` : ""}${s.state === "STARTED" ? " (registration started)" : ""} — fee ${s.feePaid ? "paid" : "pending"} — ${inr(s.commissionPaise)}`), `  Total: ${inr(d.ownPaise)}`]
      : ["  No shops in this period."]),
    ...(d.team
      ? [
          "",
          "Your team",
          ...(d.team.length
            ? [...d.team.map((s) => `  ${day(s.at)}  ${s.name} (${s.dealer}) — fee ${s.feePaid ? "paid" : "pending"} — ${inr(s.commissionPaise)}`), `  Total: ${inr(d.superPaise)}`]
            : [d.teamSize ? "  No team shops in this period." : "  No dealers in your team yet."]),
        ]
      : []),
    "",
    `${d.ytd.label}: ${inr(d.ytd.paise)}`,
    `Earned and not paid yet: ${inr(d.unpaidPaise)}`,
    payoutLine,
    "",
    `Your dealer page: ${d.dealerUrl}`,
    "Questions? Reply to this e-mail or write to support@gokesari.com.",
  ].join("\n");

  /* ------------------------------------------------------------ HTML */
  const th = (label: string, right = false) =>
    `<th style="padding:8px 10px;background:#fafaf9;border-bottom:1px solid ${LINE};color:${MUTED};font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.4px;text-align:${right ? "right" : "left"}">${label}</th>`;
  const td = (html: string, right = false, strong = false) =>
    `<td style="padding:9px 10px;border-bottom:1px solid ${LINE};color:${INK};font-size:14px;text-align:${right ? "right" : "left"};${right ? "white-space:nowrap;" : ""}${strong ? "font-weight:600;" : ""}">${html}</td>`;
  const pill = (label: string, ok: boolean) =>
    `<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600;background:${ok ? "#dcfce7" : "#fef3c7"};color:${ok ? "#166534" : "#92400e"}">${label}</span>`;
  const heading = (label: string) => `<h3 style="margin:28px 0 10px;font-size:16px;color:${INK}">${label}</h3>`;
  const table = (head: string, rows: string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid ${LINE};border-radius:8px">${head}${rows}</table>`;
  const tile = (label: string, value: string, hint: string) =>
    `<td width="33%" style="padding:6px"><div style="background:${SOFT};border:1px solid #fed7aa;border-radius:10px;padding:14px 12px">` +
    `<div style="font-size:12px;color:${MUTED}">${label}</div>` +
    `<div style="font-size:22px;font-weight:700;color:${INK};margin-top:4px">${value}</div>` +
    `<div style="font-size:12px;color:${MUTED};margin-top:2px">${hint}</div></div></td>`;

  /** One table for the dealer's shops and the team's: Date | Shop name | Fee | Amount, and a total row. */
  const shopTable = (list: (DealerReportShop & { dealer?: string })[], totalPaise: number, amountLabel: string, empty: string) =>
    table(
      `<tr>${th("Date")}${th("Shop name")}${th("Fee")}${th(amountLabel, true)}</tr>`,
      (list.length
        ? list
            .map(
              (s) =>
                `<tr>${td(`<span style="white-space:nowrap">${day(s.at)}</span>`)}` +
                td(
                  `${esc(s.name)}<div style="color:${MUTED};font-size:12px">${[s.dealer ? esc(s.dealer) : null, s.city ? esc(s.city) : null, s.state === "STARTED" ? "registration started" : null].filter(Boolean).join(" · ")}</div>`,
                ) +
                td(pill(s.feePaid ? "Paid" : "Pending", s.feePaid)) +
                td(inr(s.commissionPaise), true, true) +
                `</tr>`,
            )
            .join("")
        : `<tr><td colspan="4" style="padding:14px 10px;color:${MUTED};font-size:14px">${empty}</td></tr>`) +
        `<tr><td colspan="3" style="padding:10px;background:${SOFT};font-weight:700;color:${INK};font-size:14px">Total</td>` +
        `<td style="padding:10px;background:${SOFT};font-weight:700;color:${BRAND};font-size:14px;text-align:right;white-space:nowrap">${inr(totalPaise)}</td></tr>`,
    );

  const teamHtml = d.team
    ? heading("Your team's shops (super franchisee share)") +
      shopTable(d.team, d.superPaise, "Your share", d.teamSize ? "No team shops in this period." : "No dealers in your team yet.")
    : "";

  const breakdown =
    heading("Commission breakdown") +
    table(
      "",
      `<tr>${td("From your shops")}${td(inr(d.ownPaise), true)}</tr>` +
        (d.team ? `<tr>${td("Super franchisee share from your team")}${td(inr(d.superPaise), true)}</tr>` : "") +
        `<tr><td style="padding:10px;background:${SOFT};font-weight:700;color:${INK};font-size:15px">Total for ${esc(d.periodLabel)}</td><td style="padding:10px;background:${SOFT};font-weight:700;color:${BRAND};font-size:15px;text-align:right;white-space:nowrap">${inr(total)}</td></tr>` +
        `<tr>${td(`<strong>${esc(d.ytd.label)}</strong>`)}${td(inr(d.ytd.paise), true, true)}</tr>`,
    );

  const balance =
    `<div style="margin:28px 0 0;border:1px solid ${d.missing.length ? "#fcd34d" : "#bbf7d0"};background:${d.missing.length ? "#fffbeb" : "#f0fdf4"};border-radius:10px;padding:16px">` +
    `<div style="font-size:13px;color:${MUTED}">Earned and not paid yet</div>` +
    `<div style="font-size:24px;font-weight:700;color:${INK};margin:2px 0 8px">${inr(d.unpaidPaise)}</div>` +
    `<div style="font-size:14px;color:${INK};line-height:1.5">${esc(payoutLine)}</div></div>`;

  const html =
    `<div style="background:#f5f5f4;padding:24px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">` +
    `<table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${LINE}">` +
    `<tr><td style="background:${BRAND};padding:20px 24px;color:#fff">` +
    `<div style="font-size:20px;font-weight:700">GoKesari</div>` +
    `<div style="font-size:14px;opacity:.95;margin-top:2px">${what} commission statement · ${esc(d.periodLabel)}</div></td></tr>` +
    `<tr><td style="padding:24px">` +
    `<div style="font-size:13px;color:${MUTED}">${esc(d.dealerName)}${d.code ? ` · Dealer code <strong style="color:${INK}">${esc(d.code)}</strong>` : ""}</div>` +
    `<p style="margin:16px 0 4px;font-size:15px;color:${INK}">${esc(greeting)}</p>` +
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:${INK}">${esc(intro)}</p>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 -6px"><tr>` +
    tile("Commission earned", inr(total), d.periodLabel) +
    tile("Shops live", String(live.length), plural(started.length, "registration") + " started") +
    tile(d.team ? "Team share" : "Not paid yet", d.team ? inr(d.superPaise) : inr(d.unpaidPaise), d.team ? plural(d.teamSize, "team dealer") : "all periods") +
    `</tr></table>` +
    breakdown +
    heading("Your shops") +
    shopTable(d.shops, d.ownPaise, "Amount", "No shops in this period.") +
    teamHtml +
    balance +
    `<p style="margin:24px 0 0"><a href="${esc(d.dealerUrl)}" style="display:inline-block;padding:12px 22px;background:${BRAND};color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Open my dealer page</a></p>` +
    `<p style="margin:20px 0 0;font-size:12px;color:#78716c;line-height:1.5">Commission is 20% of a shop's registration fee before GST, earned once the fee is paid and the shop is live. ` +
    `A shop whose fee is pending earns once it is paid. Questions? Write to support@gokesari.com.</p>` +
    `</td></tr></table></div>`;

  return { subject, text, html };
}
