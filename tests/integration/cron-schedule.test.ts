/**
 * The whole cron schedule in three entry points (owner, 19 Oct 2026):
 * every-minute, hourly and daily run each job at its own cadence, answer only
 * the scheduler, and run every job even when one fails.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The jobs never sign anyone in; next-auth itself does not load under Vitest.
vi.mock("@/server/auth", () => ({ auth: async () => null, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { GET as dailyGet, POST as dailyPost } from "@/app/api/cron/daily/route";
import { POST as everyMinutePost } from "@/app/api/cron/every-minute/route";
import { POST as hourlyPost } from "@/app/api/cron/hourly/route";
import { DAILY, EVERY_MINUTE, HOURLY, dueDaily, dueEveryMinute } from "@/server/cron/schedule";
import { clearRuleCache } from "@/server/services/settings";
import { resetDatabase } from "../helpers/fixtures";

beforeEach(async () => {
  await resetDatabase();
  clearRuleCache();
});

const cron = (path: string, method: "GET" | "POST", secret = process.env.CRON_SECRET!) =>
  new NextRequest(`http://localhost${path}`, { method, headers: { authorization: `Bearer ${secret}` } });

const names = (jobs: readonly { name: string }[]) => jobs.map((j) => j.name);
const at = (minute: number) => new Date(Date.UTC(2026, 9, 19, 10, minute, 5));

describe("schedule", () => {
  it("covers every job that had its own crontab line", () => {
    expect([...names(EVERY_MINUTE), ...names(HOURLY), ...names(DAILY)].sort()).toEqual(
      [
        "aftercare", "auth-housekeeping", "bill-captures", "billing-daily", "broadcast-dispatch", "daily-orders", "dealer-bank-run-notices", "dealer-monthly-payout", "dispute-escalation",
        // Consultant appointments (20 Nov 2026): times held for a payment that never came are released.
        "consult-holds",
        // docs/referrals-dealer-2026-11: TIERED lapses (daily) and dealer payout retries (hourly).
        "dealer-tiered-daily", "dealer-payout-retries",
        // 0151 territory dealers (20 Nov 2026): expiry, release, renewal reminders and ratings (daily).
        "dealer-territory-daily",
        // Owner, 5 Nov 2026: dealer team reports (daily, and weekly on Mondays).
        "dealer-team-report-daily", "dealer-team-report-weekly",
        // Owner, 23 Dec 2026: each shop owner's daily business e-mail.
        "shop-daily-statement",
        // Owner, 27 Nov 2026: dealers' monthly report on the 1st (daily run, a no-op on other days).
        "dealer-monthly-report",
        // Owner, 6 Dec 2026: the CEO's dealer summary (weekly on Mondays, monthly on the 1st).
        "dealer-ceo-report-weekly", "dealer-ceo-report-monthly",
        "document-emails", "finance-weekly", "gst-reminders", "integration-sync", "notification-retry", "operator-onboarding",
        // 0157 franchise (21 Nov 2026): holds, expiry, reminders, digest and the monthly run (every 5 minutes).
        "franchise",
        // docs/dealer-platform phase 4: scheduled scheme launches (every 5 minutes).
        "dealer-scheme-launches",
        // docs/petpooja-2026-12: Petpooja outbox and store / item turn-on times (every minute).
        "petpooja",
        "payments-reconcile", "payout-cycle", "payout-reconcile", "payout-retries", "pmd-ingest", "purchase-list-reminders", "push-receipts",
        "rider-monthly-payout", "risk-rules", "seller-verification", "shop-document-follow-up", "timeout-sweep",
        // docs/shop-registration-subscription-2026-11: statuses, links, reminders from 09:00 IST and the CC digest (every 15 minutes).
        "shop-registration",
        // docs/smart-shopping-2026-11: list photos deleted after the retention days (daily).
        "smart-list-photo-retention",
        // docs/smart-shopping-2026-11 (Feature 2): add-by-photo photos past the retention days (daily).
        "photo-listing-purge",
        // Module 7 (23 Nov 2026): accounts past the 90-day cooling-off are purged (daily; no-op while the flag is off).
        "account-deletion-purge",
        // docs/rbac: rate activations, change-request reminders / expiry, ticket SLA alerts (hourly; no-op while flags are off).
        "rbac-v2",
        // docs/shop-welcome-kit-2026-11 (26 Nov 2026): live shops without a welcome kit since 0214 get one (every 15 minutes).
        "welcome-kit-safety-net",
        // docs/dual-auth-2026-11: reminders to verify the missing factor (hourly; no-op while dual_auth is not in force).
        "dual-auth-reminders",
        // docs/onboarding-v2-2026-11: orders waiting too long for the customer's delivery location (every 5 minutes).
        "address-pending-orders",
        // docs/onboarding-v2-2026-11: a v2 registration fee captured on the draft but missing from the shop's ledger (every 5 minutes).
        "onboarding-v2-fee-ledger",
        // 0232 (28 Nov 2026): support escalations — franchisee → operator (7 days) → admin (10 days) (hourly).
        "support-escalations",
        // docs/ux-audit-2026-11: "Notify me" — a shop now listed or an item back in stock (hourly).
        "notify-me-sweep",
        // docs/ux-audit-2026-11: Admin → Fix data proposals (daily; nothing is applied).
        "fix-data-scan",
      ].sort(),
    );
  });

  it("keeps each every-minute job at its own cadence", () => {
    const always = ["timeout-sweep", "consult-holds", "notification-retry", "broadcast-dispatch", "integration-sync", "petpooja", "pmd-ingest"];
    expect(names(dueEveryMinute(at(7)))).toEqual(always);
    expect(names(dueEveryMinute(at(5)))).toEqual([...always.slice(0, 6), "payments-reconcile", "operator-onboarding", "document-emails", "onboarding-v2-fee-ledger", "franchise", "dealer-scheme-launches", "address-pending-orders", "pmd-ingest"]);
    expect(names(dueEveryMinute(at(10)))).toContain("bill-captures");
    expect(names(dueEveryMinute(at(5)))).not.toContain("bill-captures");
    expect(names(dueEveryMinute(at(45)))).toContain("push-receipts");
    expect(names(dueEveryMinute(at(15)))).toContain("shop-registration");
    expect(names(dueEveryMinute(at(5)))).not.toContain("shop-registration");
    expect(names(dueEveryMinute(at(20)))).not.toContain("push-receipts");
    expect(names(dueEveryMinute(at(0)))).toEqual(names(EVERY_MINUTE));
  });

  it("runs the finance week on Mondays only; the payout cycle every day (it acts on Saturdays)", () => {
    expect(names(dueDaily("2026-10-19"))).toEqual(["daily-orders", "seller-verification", "gst-reminders", "payout-cycle", "finance-weekly", "dealer-territory-daily", "dealer-monthly-payout", "dealer-bank-run-notices", "dealer-tiered-daily", "shop-daily-statement", "dealer-team-report-daily", "dealer-team-report-weekly", "dealer-monthly-report", "dealer-ceo-report-weekly", "dealer-ceo-report-monthly", "fix-data-scan", "purchase-list-reminders", "shop-document-follow-up", "billing-daily", "smart-list-photo-retention", "photo-listing-purge", "account-deletion-purge"]); // Monday
    expect(names(dueDaily("2026-10-24"))).toEqual(["daily-orders", "seller-verification", "gst-reminders", "payout-cycle", "dealer-territory-daily", "dealer-monthly-payout", "dealer-bank-run-notices", "dealer-tiered-daily", "shop-daily-statement", "dealer-team-report-daily", "dealer-monthly-report", "dealer-ceo-report-monthly", "fix-data-scan", "purchase-list-reminders", "shop-document-follow-up", "billing-daily", "smart-list-photo-retention", "photo-listing-purge", "account-deletion-purge"]); // Saturday
  });
});

describe("entry points", () => {
  it("refuse a caller without the cron secret and answer the probe without acting", async () => {
    for (const [post, path] of [[everyMinutePost, "every-minute"], [hourlyPost, "hourly"], [dailyPost, "daily"]] as const) {
      expect((await post(cron(`/api/cron/${path}`, "POST", "wrong-secret"))).status).toBe(403);
    }
    expect(await (await dailyGet(cron("/api/cron/daily", "GET"))).json()).toEqual({ status: "ready" });
  });

  it("every-minute and hourly run each of their jobs and report each", async () => {
    const minute = await (await everyMinutePost(cron("/api/cron/every-minute", "POST"))).json();
    expect(minute.errors).toEqual([]);
    expect(Object.keys(minute.results).sort()).toEqual([...minute.ran].sort());
    expect(minute.ran).toEqual(expect.arrayContaining(["timeout-sweep", "notification-retry", "pmd-ingest"]));

    const hourly = await (await hourlyPost(cron("/api/cron/hourly", "POST"))).json();
    expect(hourly.errors).toEqual([]);
    expect(hourly.ran).toEqual(names(HOURLY));
    expect(hourly.results["payout-retries"]).toEqual({ skipped: "Automated payouts are off (rule payouts)." });
  });

  it("daily runs today's jobs; payouts stay off until switched on", async () => {
    const daily = await (await dailyPost(cron("/api/cron/daily", "POST"))).json();
    expect(daily.errors).toEqual([]);
    expect(daily.ran.slice(0, 4)).toEqual(["daily-orders", "seller-verification", "gst-reminders", "payout-cycle"]);
    expect(daily.results["payout-cycle"].skipped).toBe("Automated payouts are off (rule payouts).");
  });
});
