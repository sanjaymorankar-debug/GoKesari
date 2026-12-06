/** The CEO's dealer summary e-mail (owner, 06-Dec-2026; docs/dealer-ceo-reports-2026-12). */
import { describe, expect, it } from "vitest";

import { renderCeoDealerReportEmail, type CeoReportData } from "@/server/dealers/ceo-report";

const base: CeoReportData = {
  kind: "MONTH",
  periodLabel: "November 2026",
  nextPayout: "5 Jan 2027",
  generatedAt: new Date("2026-12-01T05:00:00+05:30"),
  adminUrl: "https://gokesari.com/admin/dealers",
  rows: [
    { name: "Saptgiri Events Pvt Ltd", code: "GKD-A2DJRU", emailed: "SENT", live: 0, started: 1, commissionPaise: 0, superPaise: 0, unpaidPaise: 0, missing: ["PAN"] },
    { name: "Sarvottam agarbatti, Dolke & Co.", code: "GKD-4EHBBG", emailed: "SENT", live: 4, started: 0, commissionPaise: 79920, superPaise: 0, unpaidPaise: 79920, missing: ["PAN", "verified bank account"] },
    { name: "Khanduraya consultant", code: "GKD-9JNYZZ", emailed: "NO_SIGN_IN", live: 2, started: 0, commissionPaise: 51948, superPaise: 11988, unpaidPaise: 51948, missing: [] },
  ],
};

describe("renderCeoDealerReportEmail", () => {
  it("totals all dealers in the subject", () => {
    expect(renderCeoDealerReportEmail(base).subject).toBe("Monthly dealer report, November 2026: 6 shops live, ₹1,318.68 commission — GoKesari");
  });

  it("lists every dealer, busiest first, with a total row", () => {
    const { text, html } = renderCeoDealerReportEmail(base);
    const order = ["Sarvottam", "Khanduraya", "Saptgiri"].map((n) => text.indexOf(n));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text).toContain("Total: 6 live, 1 started, ₹1,318.68 earned, ₹1,318.68 unpaid");
    for (const h of ["Dealer", "Live", "Started", "Commission", "Unpaid", "Status", "Total"]) expect(html).toContain(h);
    expect(html).toContain("incl. ₹119.88 team");
  });

  it("flags blocked payouts and dealers who got no statement", () => {
    const { text, html } = renderCeoDealerReportEmail(base);
    expect(text).toContain("1 dealer has an unpaid balance but cannot be paid on 5 Jan 2027");
    expect(text).toContain("Khanduraya consultant (GKD-9JNYZZ): 2 live, 0 started, ₹519.48 earned, ₹519.48 unpaid — statement NOT e-mailed (no sign-in)");
    expect(html).toContain("Not e-mailed: no sign-in");
    expect(html).toContain("Needs PAN, verified bank account");
    expect(html).toContain("Payout ready");
  });

  it("escapes names and handles a quiet week", () => {
    const quiet = renderCeoDealerReportEmail({ ...base, kind: "WEEK", periodLabel: "23-Nov-2026 to 29-Nov-2026", rows: [] });
    expect(quiet.subject).toContain("Weekly dealer report");
    expect(quiet.text).toContain("No approved dealers.");
    expect(renderCeoDealerReportEmail(base).html).toContain("Dolke &amp; Co.");
  });
});
