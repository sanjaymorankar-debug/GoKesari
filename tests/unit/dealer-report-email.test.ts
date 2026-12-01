/** The dealer commission statement e-mail (owner, 01-Dec-2026): Date | Shop name | Fee | Amount tables with totals. */
import { describe, expect, it } from "vitest";

import { renderDealerReportEmail, type DealerReportData } from "@/server/dealers/report-email";
import { financialYearToDate, nextPayoutLabel } from "@/server/dealers/report-extras";

const ist = (iso: string) => new Date(`${iso}T12:00:00+05:30`);

const base: DealerReportData = {
  kind: "MONTH",
  periodLabel: "November 2026",
  dealerName: "Khanduraya consultant",
  contactName: "Dipak Wadabhat",
  code: "GKD-9JNYZZ",
  shops: [
    { name: "Khanduraya consultant", city: "Pune", state: "LIVE", at: ist("2026-11-28"), feePaid: true, commissionPaise: 19980 },
    { name: "Yasana kirana Store", city: "Pune", state: "LIVE", at: ist("2026-11-28"), feePaid: true, commissionPaise: 19980 },
  ],
  ownPaise: 39960,
  team: [
    { name: "Shriniwas foods", city: "Pune", state: "LIVE", at: ist("2026-11-21"), feePaid: true, commissionPaise: 2997, dealer: "Dolke & Co." },
    { name: "KRUSHNA TRADING COMPANY", city: null, state: "LIVE", at: ist("2026-11-28"), feePaid: false, commissionPaise: 0, dealer: "Saptgiri Events" },
  ],
  teamSize: 2,
  superPaise: 2997,
  unpaidPaise: 51948,
  nextPayout: "5 Dec 2026",
  missing: ["PAN", "verified bank account"],
  ytd: { label: "Financial year 2026-27 to date (Apr – Nov 2026)", paise: 51948 },
  dealerUrl: "https://gokesari.com/dealer",
};

describe("renderDealerReportEmail", () => {
  it("states the period total in the subject", () => {
    expect(renderDealerReportEmail(base).subject).toBe("Monthly commission statement, November 2026: ₹429.57 earned — GoKesari");
  });

  it("lists shops as Date | Shop name | Fee | Amount with a total row, for the dealer and the team alike", () => {
    const { html, text } = renderDealerReportEmail(base);
    for (const h of ["Date", "Shop name", "Fee", "Amount", "Your share", "Total"]) expect(html).toContain(h);
    expect(html).toContain("₹399.60"); // own total
    expect(html).toContain("₹29.97"); // team total
    expect(html).toContain("Pending");
    expect(text).toContain("Total: ₹399.60");
    expect(text).toContain("Total: ₹29.97");
  });

  it("tells a dealer what to add before a payout, else the payout date", () => {
    expect(renderDealerReportEmail(base).text).toContain("add your PAN, verified bank account");
    expect(renderDealerReportEmail({ ...base, missing: [] }).text).toContain("next payout is on 5 Dec 2026");
  });

  it("shows no team section for a dealer who is not a super franchisee, and escapes names", () => {
    const { html } = renderDealerReportEmail({ ...base, team: null, teamSize: 0, superPaise: 0, dealerName: "A & <B>" });
    expect(html).not.toContain("Your team's shops");
    expect(html).toContain("A &amp; &lt;B&gt;");
  });
});

describe("nextPayoutLabel", () => {
  it("is this month's payout day until it passes, then next month's", () => {
    expect(nextPayoutLabel(5, ist("2026-12-01"))).toBe("5 Dec 2026");
    expect(nextPayoutLabel(5, ist("2026-12-06"))).toBe("5 Jan 2027");
  });
});

describe("financial year to date", () => {
  it("shows the year-to-date total in the statement", () => {
    const { html, text } = renderDealerReportEmail(base);
    expect(html).toContain("Financial year 2026-27 to date (Apr – Nov 2026)");
    expect(text).toContain("Financial year 2026-27 to date (Apr – Nov 2026): ₹519.48");
  });

  it("runs from 1 April (IST) and crosses the calendar year", () => {
    const nov = financialYearToDate(new Date("2026-11-30T18:30:00Z")); // 1 Dec 00.00 IST: November's report
    expect(nov.start.toISOString()).toBe("2026-03-31T18:30:00.000Z");
    expect(nov.label).toBe("Financial year 2026-27 to date (Apr – Nov 2026)");
    const feb = financialYearToDate(new Date("2027-02-28T18:30:00Z"));
    expect(feb.label).toBe("Financial year 2026-27 to date (Apr 2026 – Feb 2027)");
    const apr = financialYearToDate(new Date("2027-04-30T18:30:00Z"));
    expect(apr.label).toBe("Financial year 2027-28 to date (Apr 2027)");
  });
});
