/**
 * The whole cron schedule in three entry points (owner, 19 Oct 2026).
 *
 * Every action and notification is triggered by its event (docs/event-driven-2026-10).
 * The scheduler only covers what no event can trigger: a deadline that passed,
 * a retry after a failed send, a gateway webhook that never arrived, a timed
 * send, the nightly subscription orders and the Saturday payout. Instead of one
 * crontab line per job, three routes run every job at its own cadence:
 *
 *   /api/cron/every-minute   every minute
 *   /api/cron/hourly         once an hour
 *   /api/cron/daily          05:00 IST
 *
 * Each job here is the body of its own /api/cron/<job> route, which stays for a
 * manual run or a rollback. Every job is idempotent and safe to overlap, so a
 * late or repeated run is harmless; one job failing never stops the others.
 * Each job loads its service when it runs (dynamic import), so a route loads
 * only what it calls and a module that fails to load fails only its own job.
 */
import { addDays, isoWeekday, todayIn } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { getRule } from "@/server/services/settings";
import { runSingle } from "./single-run";

const SYSTEM = { id: null, role: null };

/** Runs one part; a failure is recorded in `errors` and the rest still run. */
export async function step<T>(tag: string, name: string, errors: string[], run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`[cron:${tag}] ${name} failed`, error);
    return null;
  }
}

/* ------------------------------------------------------------- the jobs */

/** Shop not accepted in time, rider offers and retries, no rider found, return pickups, shop-open alerts. */
export async function timeoutSweep() {
  const errors: string[] = [];
  const shopAcceptance = await step("timeout-sweep", "shop-acceptance", errors, async () => (await import("@/server/services/shop-acceptance")).runShopAcceptanceSweep());
  // batch-2026-10 WS-B: broadcast stale single offers / widen the radius (rule
  // dispatchBroadcast) before stale offers are expired below. Reported only when on.
  const broadcast = await step("timeout-sweep", "dispatch-broadcast", errors, async () => (await import("@/server/services/dispatch-broadcast")).runBroadcastSweep());
  return {
    shopAcceptance,
    ...(broadcast?.enabled ? { dispatchBroadcast: broadcast } : {}),
    dispatch: await step("timeout-sweep", "dispatch", errors, async () => (await import("@/server/services/delivery-assignment")).runDispatchSweep()),
    riderSearchAlerts: await step("timeout-sweep", "rider-search-alerts", errors, async () => (await import("@/server/services/delivery-assignment")).alertOverdueRiderSearches()),
    returnPickups: await step("timeout-sweep", "return-pickups", errors, async () => (await import("@/server/services/return-pickups")).runReturnPickupSweep()),
    // Owner 14-Dec-2026: a delivery a customer booked in advance reminds the shop on the day, ~2 hours before its slot.
    scheduledDeliveryReminders: await step("timeout-sweep", "scheduled-delivery-reminders", errors, async () => (await import("@/server/services/scheduled-delivery-reminders")).sendScheduledDeliveryReminders()),
    shopOpening: await step("timeout-sweep", "shop-opening", errors, async () => (await import("@/server/services/shop-opening")).sendShopOpeningAlerts()),
    // docs/hdms-2026-11: delivery-partner bookings — status poll (webhooks are primary). Only while hdms_enabled is on.
    partnerBookings: await step("timeout-sweep", "partner-bookings", errors, async () => (await import("@/server/delivery/sweep")).runPartnerBookingSweep()),
    // docs/delivery-partner-hub-2026-11: books "Best" for delivery option lists a shop left unanswered past
    // rule deliveryChoice.autoPickMinutes. Only while delivery_options_compare_enabled (and hdms_enabled) is on.
    deliveryOptionsAutoPick: await step("timeout-sweep", "delivery-options-auto-pick", errors, async () => (await import("@/server/delivery/options")).autoPickDueOptions()),
    // docs/pico-xpress-2026-11: safety net for missed Pico webhooks — pulls live shipments silent for 5+ minutes
    // (webhooks are primary and processed at once). Only while delivery_partner_picoxpress_enabled is on.
    picoShipments: await step("timeout-sweep", "pico-shipments", errors, async () => (await import("@/server/delivery/pico/service")).sweepSilentShipments()),
    // docs/shop-staff-duty-2026-11: a shop's own delivery person whose phone location went quiet past rule
    // shopStaffDuty.maxLocationAgeMinutes goes off duty. A no-op while the rule is off.
    shopStaffDuty: await step("timeout-sweep", "shop-staff-duty", errors, async () => (await import("@/server/delivery/staff-duty")).runStaffDutySweep()),
    // docs/flows-v3/wave2.md: no-rider cancels, uncollected pickups, failed-delivery refunds (each a no-op while its flag is off).
    flowsV3: await step("timeout-sweep", "flows-v3", errors, async () => (await import("@/server/flows/sweep")).runFlowsV3Sweep()),
    errors,
  };
}

/** Accounting-integration retries; does nothing while inventory sync is descoped (rule inventorySync). */
export async function integrationSync() {
  if (!(await (await import("@/server/integrations/inventory-sync-flag")).integrationSyncEnabled())) return { skipped: true, reason: "INVENTORY_SYNC_DISABLED" };
  return (await import("@/server/integrations/sweep")).integrationSweep();
}

/** Next batches of each running product-data import. */
export async function pmdIngest() {
  const result = await (await import("@/server/pmd/ingest-jobs")).processDueJobs();
  return { jobs: result.jobs, errors: result.errors, progressed: result.progressed.map((p) => ({ id: p.id, status: p.status, percent: p.percent })) };
}

/** Online payments whose webhook never came, queued / pending gateway refunds, and the refund timelines that follow them. */
export async function paymentsReconcile() {
  const payments = await (await import("@/server/payments/processing")).runPaymentReconciliation();
  const orderRefunds = await (await import("@/server/aftercare/refunds")).runRefundSweep();
  // docs/payments-cashfree-audit-2026-11: Cashfree wallet / shop-wallet top-ups and registration fees
  // whose webhook never came are checked with Cashfree itself. A failure here never stops the rest.
  const cashfreeTopUps = await (await import("@/server/services/payments"))
    .reconcileCashfreeTopUps()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  const registrationFees = await (await import("@/server/registration/service"))
    .reconcileRegistrationPayments()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  const bankChecks = await (await import("@/server/services/bank-accounts"))
    .sweepBankVerifications()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  // PAY-SM: paid payments confirmed with the gateway (RECONCILED); a no-op while flag payment_settlement_states is off.
  const settlement = await (await import("@/server/payments/settlement"))
    .runSettlementReconciliation()
    .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  return { ...payments, orderRefunds, cashfreeTopUps, registrationFees, bankChecks, settlement };
}

/** Help-desk deadlines (acknowledge / resolve, auto-close) and refund retries. */
export async function aftercare() {
  const helpdesk = await (await import("@/server/aftercare/support-tickets")).runHelpdeskSlaSweep();
  const refunds = await (await import("@/server/aftercare/refunds")).runRefundSweep();
  return { helpdesk, refunds };
}

/** Document upkeep: vendor retries, GST re-check, expiry, lapse, DPDP erasure, stuck-review reminder, retention purges. */
export async function sellerVerification() {
  const result = await (await import("@/server/services/seller-verification-jobs")).runSellerVerificationSweep();
  // Mandatory legal documents (docs/four-features-2026-10): grace periods and expiry reminders.
  const legalDocuments = await (await import("@/server/services/legal-documents")).runLegalDocumentSweep().catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  // docs/seller-agreements-2026-11: start the signing grace period for shops that still have to sign; remind before it ends.
  const sellerAgreements = await (await import("@/server/legal-agreements/notices")).runAgreementSweep().catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  // docs/document-upload-2026-10: uploads never submitted lose their file and read fields after the retention period.
  const staleUploadsPurged = await (await import("@/server/services/document-uploads")).purgeStaleUploads().catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  // docs/product-import-2026-10: bulk-upload files and staged rows are deleted after the retention period.
  const productImportsPurged = await (await import("@/server/services/product-import")).purgeOldProductImports().catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  return { ...result, legalDocuments, sellerAgreements, staleUploadsPurged, productImportsPurged };
}

/** Closes a payout cycle that has ended (weekly, Saturday) and drafts its batch; retries failed transfers. */
export async function payoutCycle() {
  const emails = await (await import("@/server/documents/email")).deliverDocumentEmails();
  if (!(await getRule("payouts")).enabled) return { skipped: "Automated payouts are off (rule payouts).", emails };
  const closed = await (await import("@/server/payouts/cycle")).closePayoutCycle({ actor: SYSTEM });
  const retried = await (await import("@/server/payouts/batches")).retryFailedPayouts({ actor: SYSTEM });
  return {
    cycle: closed ? { id: closed.cycle.id, start: closed.cycle.cycleStart, end: closed.cycle.cycleEnd, created: closed.created } : null,
    batchId: closed?.batch?.id ?? null,
    items: closed?.items.length ?? 0,
    retried,
    emails,
  };
}

/** Failed payout transfers whose backoff has passed. */
export async function payoutRetries() {
  if (!(await getRule("payouts")).enabled) return { skipped: "Automated payouts are off (rule payouts)." };
  return (await import("@/server/payouts/batches")).retryFailedPayouts({ actor: SYSTEM });
}

/** Rider bank transfers (docs/gig-bank-payouts-2026-10): the monthly run when due, retries, open runs' totals. */
export async function riderMonthlyPayout() {
  const monthly = await import("@/server/rider-wallet/monthly");
  const run = await monthly.runMonthlyRiderPayout({ actor: SYSTEM });
  const retries = await (await import("@/server/rider-wallet/transfers")).retryDueTransfers();
  const openRuns = await monthly.refreshOpenRuns();
  return { run, retries, openRuns };
}

/** Rider payouts and reconciliation for the previous Monday-Sunday week; shop settlements only while automated payouts are off. */
export async function financeWeekly() {
  const finance = await import("@/server/services/finance");
  const weekStart = finance.previousWeekStart();
  // batch-2026-10 WS-E: with automated payouts on, shops are paid by the payout cycle instead.
  const payoutsOn = (await getRule("payouts")).enabled;
  const settlements = payoutsOn ? [] : await finance.prepareShopSettlements(weekStart, SYSTEM);
  const payouts = await finance.prepareRiderPayouts(weekStart, SYSTEM);
  const today = todayIn(getEnv().APP_TIMEZONE);
  const reconciliation = await finance.runReconciliation(addDays(today, -35), addDays(today, 1), SYSTEM);
  return { weekStart, settlements: settlements.length, payouts: payouts.length, reconciliation, ...(payoutsOn ? { shopSettlements: "payout-cycle" } : {}) };
}

/* -------------------------------------------------------------- schedule */

interface Job {
  name: string;
  /** every-minute group only: run when the UTC minute is a multiple of this (1 = every minute). */
  everyMinutes?: number;
  /** daily group only: ISO weekday (1 = Monday) in the app time zone on which it runs. */
  weekday?: number;
  run: () => Promise<unknown>;
}

/** The order is the order of urgency: customer-facing timeouts first, long imports last. */
export const EVERY_MINUTE: readonly Job[] = [
  { name: "timeout-sweep", run: timeoutSweep },
  // Consultant appointments: times held for a payment that never came are released (one indexed query when none are due).
  { name: "consult-holds", run: async () => (await import("@/server/consult/bookings")).expireLapsedHolds() },
  {
    name: "notification-retry",
    run: async () => ({
      ...(await (await import("@/server/services/notifications")).deliverPending()),
      // Onboarding Phase 2 (WP4): notices that came due (e.g. registration reminders, set by the owner's own steps).
      scheduled: await (await import("@/server/services/scheduled-notices")).deliverDueScheduledNotices(),
      // docs/smart-shopping-2026-11 (feature 3): shop WhatsApp alerts still queued (normally sent seconds after commit).
      whatsapp: await (await import("@/server/whatsapp/shop-orders/dispatch")).dispatchWhatsAppQueue(),
    }),
  },
  { name: "broadcast-dispatch", run: async () => (await import("@/server/services/broadcasts")).dispatchBroadcasts() },
  { name: "integration-sync", run: integrationSync },
  // docs/petpooja-2026-12: orders / cancels / rider steps still waiting for Petpooja (normally sent seconds after
  // commit), and stores / items Petpooja switched off until a time. One indexed query each when there is nothing.
  {
    name: "petpooja",
    run: async () => ({
      outbox: await (await import("@/server/petpooja/outbox")).dispatchPetpoojaOutbox(),
      resumed: await (await import("@/server/petpooja/webhooks")).resumeDuePetpooja(),
    }),
  },
  { name: "payments-reconcile", everyMinutes: 5, run: paymentsReconcile },
  { name: "operator-onboarding", everyMinutes: 5, run: async () => (await import("@/server/services/operator-limited")).sweepOnboardingFees() },
  { name: "document-emails", everyMinutes: 5, run: async () => (await import("@/server/documents/email")).deliverDocumentEmails() },
  // docs/shop-welcome-kit-2026-11 (26-Nov-2026): shops that went live after 0214 without a welcome kit get one.
  // docs/onboarding-v2-2026-11 (Flow 2): a v2 shop whose draft fee is paid but not yet on its ledger gets it (retry).
  { name: "onboarding-v2-fee-ledger", everyMinutes: 5, run: async () => (await import("@/server/onboarding-v2/shop-flow")).sweepV2FeeLedger() },
  { name: "welcome-kit-safety-net", everyMinutes: 15, run: async () => (await import("@/server/shop-banner/welcome-kit")).runWelcomeKitSafetyNet() },
  { name: "bill-captures", everyMinutes: 10, run: async () => (await import("@/server/accounts/capture/service")).dispatchCaptures(10) },
  { name: "push-receipts", everyMinutes: 15, run: async () => (await import("@/server/notifications/push/receipts")).checkPushReceipts() },
  // 0157 franchise (docs/franchise): holds released, areas expired, reminders from 10:00 IST, the 09:00 IST digest,
  // and the month before calculated on the 1st from 02:00 IST. Each send is logged once, so a late run catches up.
  { name: "franchise", everyMinutes: 5, run: async () => (await import("@/server/franchise/jobs")).runFranchiseJob() },
  // docs/dealer-platform phase 4: scheme versions scheduled to launch are published when their time comes.
  // docs/shop-registration-subscription-2026-11 (0210; replaces the 05:00 shop-membership-reminders job): registration
  // statuses in step with the clock, payment links past their date, open links checked with the gateway, and from
  // 09:00 IST (rule shopRegistrationSubscription.reminderHourIst) the day's reminders and the CC digest — each sent
  // once (claimed per shop, stage and day). Reminders are a no-op while rule shopMembership.remindersEnabled is off.
  { name: "shop-registration", everyMinutes: 15, run: async () => (await import("@/server/services/shop-registration-subscription")).runRegistrationSubscriptionJob() },
  { name: "dealer-scheme-launches", everyMinutes: 5, run: async () => (await import("@/server/dealers/scheme-admin")).runScheduledSchemeLaunches() },
  // docs/onboarding-v2-2026-11: orders still waiting for the customer's delivery location past rule
  // onboardingV2.addressPendingAutoCancelHours are cancelled with a full refund (nothing waits while the flag is off).
  { name: "address-pending-orders", everyMinutes: 5, run: async () => (await import("@/server/onboarding-v2/customer")).cancelStaleAddressPendingOrders() },
  { name: "pmd-ingest", run: pmdIngest },
];

export const HOURLY: readonly Job[] = [
  // docs/ux-audit-2026-11: "Notify me" — tell customers once a shop they asked about is listed or an item is back in stock.
  { name: "notify-me-sweep", run: async () => (await import("@/server/ux-audit/notify-me")).sweepNotifyRequests() },
  // docs/dual-auth-2026-11: shop owners with one verified factor (e.g. mobile-only registrations) are reminded to
  // verify the missing one — in-app + SMS every dualAuth.reminderEveryDays days, 10:00–19:00 IST. Nothing while not in force.
  { name: "dual-auth-reminders", run: async () => (await import("@/server/dual-auth/reminders")).runSecondFactorReminders() },
  { name: "risk-rules", run: async () => (await import("@/server/services/risk")).runRiskRules(SYSTEM) },
  { name: "dispute-escalation", run: async () => (await import("@/server/services/disputes")).runDisputeEscalationSweep() },
  // 0232 (owner, 28-Nov-2026): held v2 / v3 shops, pay-later requests and shops not selling 10 days after go-live —
  // franchisee → operator queue (7 days) → admin team (10 days), rule supportEscalation. Idempotent.
  { name: "support-escalations", run: async () => (await import("@/server/services/support-escalations")).runSupportEscalations() },
  { name: "aftercare", run: aftercare },
  { name: "payout-retries", run: payoutRetries },
  // docs/gig-bank-payouts-2026-10: rider monthly payout on the 5th from 09:00 IST (a no-op at other times
  // and while its flag is off; resumes a stopped run), then due retries of rider transfers.
  { name: "rider-monthly-payout", run: riderMonthlyPayout },
  // Gap report C4: failed dealer commission transfers whose backoff has passed (a no-op while dealerAutoPayout is off).
  { name: "dealer-payout-retries", run: async () => (await import("@/server/dealers/auto-payout")).retryDueDealerPayouts() },
  // 23-Nov-2026: shop, rider and dealer transfers with no answer yet are looked up with the payout provider
  // (src/server/payouts/reconcile.ts); a no-op while nothing is in flight.
  { name: "payout-reconcile", run: async () => (await import("@/server/payouts/reconcile")).reconcilePayouts() },
  // docs/rbac: scheduled rate activations, change-request reminders / expiry, ticket SLA (no-ops while the flags are off).
  { name: "rbac-v2", run: async () => (await import("@/server/rbac-v2/sweep")).runRbacV2Sweep() },
  {
    name: "auth-housekeeping",
    run: async () => ({
      otps: await (await import("@/server/otp/housekeeping")).purgeExpiredOtps(),
      sessions: await (await import("@/server/auth-sessions")).purgeExpiredSessionRevocations(),
    }),
  },
];

/** Runs at 05:00 IST: subscription orders first, before the morning deliveries. */
export const DAILY: readonly Job[] = [
  { name: "daily-orders", run: async () => (await import("@/server/services/subscriptions")).generateDailyOrders() },
  { name: "seller-verification", run: sellerVerification },
  { name: "gst-reminders", run: async () => (await import("@/server/accounts/gst")).sendGstReminders() },
  // Weekly payouts every Saturday morning (rule payouts: 7 days from a Saturday);
  // a no-op on other days, and on a Sunday it closes a Saturday cycle a failed run missed.
  { name: "payout-cycle", run: payoutCycle },
  { name: "finance-weekly", weekday: 1, run: financeWeekly },
  // docs/dealer-programme: dealer commission monthly — on the payout day (default the 5th) the month
  // before is closed once: draft payouts and statements; a no-op on other days.
  // 0151 territory dealers: lapsed territories expire (released after the grace days), renewals are reminded,
  // and every active territory gets today's rating — before the month close, which reads it. A no-op while off.
  { name: "dealer-territory-daily", run: async () => (await import("@/server/dealers/territory")).runTerritoryDaily() },
  { name: "dealer-monthly-payout", run: async () => (await import("@/server/dealers/monthly-payout")).runMonthlyDealerPayout() },
  // docs/dealer-sbi-payout-2026-12: after the close, the commission report to finance, then reminders around the payout
  // day until every payout is settled; a no-op while rule dealerBankRun is off.
  { name: "dealer-bank-run-notices", run: async () => (await import("@/server/dealers/bank-run")).sendBankRunNotices() },
  // TIERED (0136): shops past their TRADING window lapse (part 2 and overrides not earned); a no-op while the rule is off.
  { name: "dealer-tiered-daily", run: async () => (await import("@/server/dealers/tiered")).runTieredDaily() },
  // Owner, 5 Nov 2026: dealer team reports — yesterday's every day, last week's on Mondays (dealer, team leads, admins).
  // Owner 23-Dec-2026: each shop owner's business of yesterday (orders, delivery, platform charges, amount to receive);
  // only shops with delivered orders; a no-op while rule deliveryFees.shopDailyEmail is off.
  { name: "shop-daily-statement", run: async () => (await import("@/server/services/shop-daily-statement")).sendShopDailyStatements() },
  { name: "dealer-team-report-daily", run: async () => (await import("@/server/dealers/team-report")).sendTeamReports("DAY") },
  { name: "dealer-team-report-weekly", weekday: 1, run: async () => (await import("@/server/dealers/team-report")).sendTeamReports("WEEK") },
  // Owner, 27-Nov-2026: on the 1st, every dealer's report for last month (shops by name, commission, a super franchisee's team).
  { name: "dealer-monthly-report", run: async () => (await import("@/server/dealers/report-extras")).sendMonthlyReports() },
  // Owner, 06-Dec-2026 (docs/dealer-ceo-reports-2026-12): after the dealers' own reports, one summary of all dealers to
  // the CEO (rule dealerReports.ceoEmails, default ceo@gokesari.com) — last week's on Mondays, last month's on the 1st.
  { name: "dealer-ceo-report-weekly", weekday: 1, run: async () => (await import("@/server/dealers/ceo-report")).sendCeoDealerSummary("WEEK") },
  { name: "dealer-ceo-report-monthly", run: async () => (await import("@/server/dealers/ceo-report")).sendCeoDealerSummary("MONTH") },
  // docs/ux-audit-2026-11: propose shop-record and product-master corrections for Admin → Fix data (nothing is applied).
  { name: "fix-data-scan", run: async () => (await import("@/server/ux-audit/data-fix")).scanForFixes() },
  // docs/purchase-lists-2026-10: "time to reorder" for weekly / monthly lists that are due again.
  { name: "purchase-list-reminders", run: async () => (await import("@/server/services/purchase-lists")).sendPurchaseListReminders() },
  // docs/shop-documents-2026-10: live shops missing documents — reminders on the 1st and 15th, suspension after the 3rd.
  { name: "shop-document-follow-up", run: async () => (await import("@/server/services/shop-document-follow-up")).runShopDocumentFollowUp() },
  // docs/billing: compliance reminders, s.9(5) invoice catch-up, books posting, statements, GST link reminders,
  // credit-note IRNs — a no-op while billing_v2 is off.
  { name: "billing-daily", run: async () => (await import("@/server/tax/daily")).runBillingDaily() },
  // docs/smart-shopping-2026-11: list photos are deleted after rule smartShopping.photoRetentionDays.
  { name: "smart-list-photo-retention", run: async () => (await import("@/server/services/smart-list/scan")).sweepExpiredScanPhotos() },
  // docs/smart-shopping-2026-11 (Feature 2): add-by-photo photos not used for a product, after rule smartShopping.photoRetentionDays.
  { name: "photo-listing-purge", run: async () => (await import("@/server/services/shop-photo-listing")).purgeExpiredPhotoListingPhotos() },
  // docs/account-deletion-2026-11 (0199): accounts whose deletion cooling-off period (rule accountDeletion.coolingOffDays)
  // is over are anonymised; one where a blocker appeared is held (BLOCKED) and ops are alerted. A no-op when none is due.
  { name: "account-deletion-purge", run: async () => (await import("@/server/services/account-deletion")).runDueAccountPurges() },
];

/** The jobs of an every-minute run at `now`. */
export function dueEveryMinute(now: Date): readonly Job[] {
  const minute = now.getUTCMinutes();
  return EVERY_MINUTE.filter((job) => minute % (job.everyMinutes ?? 1) === 0);
}

/** The jobs of a daily run on `today` (a date in the app time zone). */
export function dueDaily(today: string): readonly Job[] {
  const weekday = isoWeekday(today as Parameters<typeof isoWeekday>[0]);
  return DAILY.filter((job) => job.weekday === undefined || job.weekday === weekday);
}

async function runAll(tag: string, jobs: readonly Job[]) {
  const errors: string[] = [];
  const results: Record<string, unknown> = {};
  for (const job of jobs) results[job.name] = await step(tag, job.name, errors, job.run);
  const summary = { ran: jobs.map((j) => j.name), results, errors };
  console.info(`[cron:${tag}]`, JSON.stringify(summary));
  return summary;
}

const MINUTE = 60_000;

/** Each entry point runs one copy at a time (src/server/cron/single-run.ts); a run older than this is taken as hung. */
export function runEveryMinute(now: Date = new Date()) {
  return runSingle("every-minute", 10 * MINUTE, () => runAll("every-minute", dueEveryMinute(now)));
}

export function runHourly() {
  return runSingle("hourly", 50 * MINUTE, () => runAll("hourly", HOURLY));
}

export function runDaily(now: Date = new Date()) {
  return runSingle("daily", 6 * 60 * MINUTE, () => runAll("daily", dueDaily(todayIn(getEnv().APP_TIMEZONE, now))));
}
