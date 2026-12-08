/**
 * Cases added to the plan on 07-Dec-2026 from earlier per-feature test reports
 * (docs/testing/manual/cases-added-2026-12-07.json). Their results are recorded
 * run files in docs/testing/qa-runs; they are declared here so TC-QA-001 sees
 * every case of the plan (Fix #809).
 */
import { manual } from "../lib/record";

manual(
  ["TC-UXA-001", "TC-UXA-002", "TC-UXA-003", "TC-UXA-004", "TC-UXA-005", "TC-UXA-006", "TC-UXA-007", "TC-UXA-008", "TC-UXA-009", "TC-UXA-010", "TC-UXA-011", "TC-UXA-012", "TC-UXA-013", "TC-UXA-014"],
  "UX audit fixes (29-Nov-2026)",
  "results recorded from the UX audit's test report (docs/testing/qa-runs/2026-11-29-*-ux-audit-recorded.json); layout and wording checks by hand on desktop and phone",
);

manual(
  ["TC-DHUB-001", "TC-DHUB-002", "TC-DHUB-003", "TC-DHUB-004", "TC-DHUB-005", "TC-DHUB-006", "TC-DHUB-007", "TC-DHUB-008", "TC-DHUB-009", "TC-DHUB-010", "TC-DHUB-011", "TC-DHUB-012", "TC-DHUB-013", "TC-DHUB-014", "TC-DHUB-015", "TC-DHUB-016", "TC-DHUB-017", "TC-DHUB-018", "TC-DHUB-019", "TC-DHUB-020", "TC-DHUB-021", "TC-DHUB-022", "TC-DHUB-023", "TC-DHUB-024", "TC-DHUB-025"],
  "delivery partner hub (29-Nov-2026)",
  "results recorded from the delivery partner hub test report (2026-11-29-*-delivery-partner-hub-recorded.json); partner set-up needs an admin and a partner account by hand",
);

manual(
  ["TC-DUTY-001", "TC-DUTY-002", "TC-DUTY-003", "TC-DUTY-004", "TC-DUTY-005", "TC-DUTY-006", "TC-DUTY-007", "TC-DUTY-008", "TC-DUTY-009", "TC-DUTY-010", "TC-DUTY-011", "TC-DUTY-012", "TC-DUTY-013", "TC-DUTY-014", "TC-DUTY-015", "TC-DUTY-016", "TC-DUTY-017", "TC-DUTY-018", "TC-DUTY-019"],
  "shop staff On duty switch (30-Nov-2026)",
  "results recorded from the shop staff duty test report (2026-11-30-staging-shop-staff-duty-recorded.json); needs a shop owner and staff accounts by hand",
);

manual(
  ["TC-SSI-001", "TC-SSI-002", "TC-SSI-003", "TC-SSI-004", "TC-SSI-005", "TC-SSI-006", "TC-SSI-008", "TC-SSI-009", "TC-SSI-010", "TC-SSI-011", "TC-SSI-012", "TC-SSI-013", "TC-SSI-014", "TC-SSI-015", "TC-SSI-017", "TC-SSI-018", "TC-SSI-019", "TC-SSI-020", "TC-SSI-021", "TC-SSI-022", "TC-SSI-024", "TC-SSI-025", "TC-SSI-026", "TC-SSI-027", "TC-SSI-028"],
  "shop software import (30-Nov-2026)",
  "results recorded from the shop software import hand run (2026-11-30-staging-shop-software-import-manual.json); needs Tally / Shoper 9 export files uploaded by hand",
);

manual(
  ["TC-DPR-001", "TC-DPR-002", "TC-DPR-003", "TC-DPR-004", "TC-DPR-005", "TC-DPR-006", "TC-DPR-007", "TC-DPR-008", "TC-DPR-009", "TC-DPR-010", "TC-DPR-011", "TC-DPR-012", "TC-DPR-013", "TC-DPR-014", "TC-DPR-015", "TC-DPR-016", "TC-DPR-017", "TC-DPR-018", "TC-DPR-019", "TC-DPR-020", "TC-DPR-021", "TC-DPR-022", "TC-DPR-023", "TC-DPR-024", "TC-DPR-025"],
  "dealership & franchise platform (brief \u00a717)",
  "covered by the vitest integration suite and recorded in 2026-11-30-local-dealer-platform-register-recorded.json; staging UI checks by hand with operator accounts",
);

manual(
  ["TC-SFX-001", "TC-SFX-002", "TC-SFX-003", "TC-SFX-004", "TC-SFX-005", "TC-SFX-006", "TC-SFX-007", "TC-SFX-008", "TC-SFX-009", "TC-SFX-010", "TC-SFX-011", "TC-SFX-012", "TC-SFX-013", "TC-SFX-014", "TC-SFX-015", "TC-SFX-016", "TC-SFX-017", "TC-SFX-018", "TC-SFX-019", "TC-SFX-020", "TC-SFX-021", "TC-SFX-022", "TC-SFX-023", "TC-SFX-024", "TC-SFX-025", "TC-SFX-026", "TC-SFX-027", "TC-SFX-028", "TC-SFX-029", "TC-SFX-030", "TC-SFX-031", "TC-SFX-032", "TC-SFX-033", "TC-SFX-034", "TC-SFX-035", "TC-SFX-036", "TC-SFX-037", "TC-SFX-038", "TC-SFX-039", "TC-SFX-040", "TC-SFX-041", "TC-SFX-042", "TC-SFX-043", "TC-SFX-044", "TC-SFX-045"],
  "Shadowfax courier (01-Dec-2026)",
  "results recorded from the Shadowfax test report (2026-12-01-local-shadowfax-recorded.json); bookings call Shadowfax's staging API directly and cannot run from the suite",
);

manual(
  ["TC-RELAX-001", "TC-RELAX-002", "TC-RELAX-003", "TC-RELAX-004", "TC-RELAX-005", "TC-RELAX-006", "TC-RELAX-007", "TC-RELAX-008", "TC-RELAX-009", "TC-RELAX-010", "TC-RELAX-011"],
  "test site relaxed sign-in (07-Dec-2026)",
  "results recorded from the test-site sign-in relax report (2026-12-07-*-test-site-auth-relax-recorded.json); sign-in flows need fresh accounts and codes by hand",
);
