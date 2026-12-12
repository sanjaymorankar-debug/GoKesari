// A partner quote with a fee but no ETA must still be bookable (DB-20261212-SXFAW7, 12-Dec-2026).
import { describe, expect, it } from "vitest";

import { HYPERLOCAL_DEFAULT_ETA_MIN, fallbackEtaMinutes, rankCandidates, type Candidate } from "@/server/delivery/allocation";

const weights = { fee: 1, eta: 1, reliability: 1 };

function srQuick(etaMinutes: number | null): Candidate {
  return {
    channel: "EXTERNAL",
    providerCode: "SHIPROCKET_QUICK",
    serviceId: null,
    serviceName: null,
    serviceable: true,
    feePaise: 9700,
    etaMinutes,
    reliabilityX100: 9000,
    reason: null,
    score: null,
    priority: 10,
  };
}

describe("fallbackEtaMinutes", () => {
  it("gives rider partners a same-hour ETA and couriers three days", () => {
    expect(fallbackEtaMinutes("HYPERLOCAL")).toBe(HYPERLOCAL_DEFAULT_ETA_MIN);
    expect(HYPERLOCAL_DEFAULT_ETA_MIN).toBeLessThanOrEqual(60);
    expect(fallbackEtaMinutes("COURIER")).toBe(3 * 24 * 60);
  });
});

describe("rankCandidates with a quote that had no ETA", () => {
  it("drops a candidate whose ETA is still empty (why the fallback is needed)", () => {
    expect(rankCandidates([srQuick(null)], weights)).toHaveLength(0);
  });

  it("ranks the Shiprocket Quick quote once the hyperlocal fallback ETA is filled in", () => {
    const ranked = rankCandidates([srQuick(fallbackEtaMinutes("HYPERLOCAL"))], weights);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].providerCode).toBe("SHIPROCKET_QUICK");
    expect(ranked[0].score).not.toBeNull();
  });
});
