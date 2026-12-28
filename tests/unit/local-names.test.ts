import { describe, expect, it } from "vitest";

import { cleanLocalName, localNamesLabel } from "@/lib/local-names";

describe("Marathi and Hindi product names", () => {
  it("shows both in brackets, Marathi first, and one name when they are the same", () => {
    expect(localNamesLabel({ nameMr: "साखर", nameHi: "चीनी" })).toBe("(साखर / चीनी)");
    expect(localNamesLabel({ nameMr: "मैदा", nameHi: "मैदा" })).toBe("(मैदा)");
    expect(localNamesLabel({ nameHi: "चीनी" })).toBe("(चीनी)");
    expect(localNamesLabel({ nameMr: " ", nameHi: null })).toBeNull();
  });
  it("takes only names written in Devanagari", () => {
    expect(cleanLocalName("  साखर  ")).toBe("साखर");
    expect(cleanLocalName("sakhar")).toBeNull();
    expect(cleanLocalName("क".repeat(101))).toBeNull();
  });
});
