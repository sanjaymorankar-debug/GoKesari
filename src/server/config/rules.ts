/**
 * Registry of admin-configurable business rules and their code defaults.
 * Add a new rule group here; services read it with `getRule("<key>")`
 * (services/settings.ts). Nothing below is a hard-coded business decision —
 * each is only the value used until an admin changes it.
 */
import { z } from "zod";
import { LEGAL_ENTITY } from "@/lib/legal-docs";
import { DEFAULT_TURNOVER_SLABS, MAX_TURNOVER_SLABS, turnoverSlabsProblem, upgradeLegacyTurnoverRule } from "@/lib/registration-fee";

const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const RULES = {
  otp: {
    description: "Mobile-login one-time codes: length, expiry, attempt and resend limits.",
    schema: z.object({
      length: int(4, 8),
      expiryMinutes: int(1, 60),
      maxAttempts: int(1, 10),
      resendCooldownSeconds: int(0, 600),
      maxResendsPerWindow: int(1, 20),
      resendWindowMinutes: int(1, 1440),
      /** Requests per phone number + per IP within `resendWindowMinutes`. */
      maxRequestsPerIpPerWindow: int(1, 200),
      smsEnabled: z.boolean(),
    }),
    defaults: {
      length: 6,
      // batch-2026-10 WS-A (F1.1.2, GS-001): codes live 5 minutes (was 10).
      expiryMinutes: 5,
      maxAttempts: 5,
      resendCooldownSeconds: 60,
      maxResendsPerWindow: 5,
      resendWindowMinutes: 60,
      maxRequestsPerIpPerWindow: 20,
      // batch-2026-10 WS-A: this switch now really gates SMS codes (with SMS_PROVIDER). On by
      // default so nothing changes where SMS_PROVIDER is set (Module 3 shops); off = email only.
      smsEnabled: true,
    },
  },
  /**
   * docs/sms-2fa-2026-11 (3b): a fresh code by SMS before an order is placed.
   * Checked on the server in POST /api/checkout. Works only while SMS codes
   * can be sent (SMS_PROVIDER + rule otp.smsEnabled); otherwise orders are
   * placed without it, so checkout never stops for want of an SMS vendor.
   */
  checkoutOtp: {
    description:
      "Checkout step-up: before placing an order the customer enters a code sent by SMS to their verified mobile (an account without one verifies it in the same step). " +
      "Mode every_checkout = a new code for every order (a code is good for 10 minutes and one order); once_per_hours = one code covers every order for `hours` hours. Only orders of `minOrderPaise` or more ask for it (0 = every order). " +
      "Needs SMS codes (SMS_PROVIDER and rule otp.smsEnabled); without them orders go through without the code. Off by default.",
    schema: z.object({
      enabled: z.boolean(),
      mode: z.enum(["every_checkout", "once_per_hours"]),
      /** once_per_hours: how long one verified code covers further orders. */
      hours: int(1, 720),
      /** Owner 30-Nov-2026 ("only if the order is quite big"): orders whose cart total is below this amount (paise) are
       *  placed without the code; 0 = every order. Default ₹10,000. */
      minOrderPaise: int(0, 100_000_000),
    }),
    defaults: {
      enabled: false,
      mode: "every_checkout" as "every_checkout" | "once_per_hours",
      hours: 12,
      minOrderPaise: 1_000_000,
    },
  },
  /**
   * docs/play-store-2026-12: one fixed sign-in code for the Google Play (or App Store) reviewer, who cannot read the
   * e-mailed code. Only for `email`, only while `enabled` and (when set) up to the end of `until` (IST). The account
   * is an ordinary customer; the code still goes through login_otps (expiry, attempts, limits, audit) and no e-mail is
   * sent. Its sign-in is never asked for a second factor. Switch it off once the store has approved the app.
   */
  storeReviewLogin: {
    description:
      "App store reviewer sign-in (docs/play-store-2026-12): while enabled, `email` signs in with the fixed `code` instead of an e-mailed one " +
      "(same length as otp.length, normally 6 digits), up to the end of `until` (YYYY-MM-DD, IST; empty = no end date). " +
      "For the Google Play / App Store reviewer only; the account is an ordinary customer. Every use is in the audit log. Switch off after approval.",
    schema: z
      .object({
        enabled: z.boolean(),
        email: z.string().trim().toLowerCase().email().max(254),
        code: z.string().regex(/^(\d{4,8})?$/, "4–8 digits, the same length as the normal sign-in code."),
        until: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "A date as YYYY-MM-DD, or empty."),
      })
      .refine((v) => !v.enabled || v.code.length > 0, { message: "Set the code before switching this on.", path: ["code"] }),
    defaults: {
      enabled: false,
      email: "playreview@gokesari.com",
      code: "",
      until: "",
    },
  },
  dispatch: {
    description:
      "Finding a rider: offer lifetime, retry cadence and limits, and when the search stops.",
    schema: z.object({
      /** How long a rider has to accept an offer. */
      offerTtlSeconds: int(30, 900),
      /** Wait between automatic attempts to match a rider for one order. */
      retryIntervalSeconds: int(15, 1800),
      /** Matching attempts (each offer counts) before automatic retries stop. */
      maxAttempts: int(1, 100),
      /** Total search time before automatic retries stop. */
      maxSearchMinutes: int(1, 720),
      /** Keep searching this long past the promised delivery time, then stop. */
      windowGraceMinutes: int(0, 240),
      /** Minimum gap between two manual "Find rider now" presses for one order. */
      manualCooldownSeconds: int(0, 600),
      /** Tell the shop after this many unsuccessful attempts (then once more when the search stops). */
      notifyShopAfterAttempts: int(1, 20),
      /**
       * F3 — off: a rider already holding a delivery is not offered another
       * (the original rule). On: such riders stay in the pool, ranked after
       * every free rider, so they are offered only when no free rider is.
       */
      busyRidersAsFallback: z.boolean(),
      /** With busyRidersAsFallback on: most deliveries one rider may hold at once (offered, accepted or picked up). */
      maxActiveDeliveriesPerRider: int(1, 5),
      /**
       * Event layer (Y): minutes after the rider search starts with nobody
       * accepted before support is alerted (once per search) by the
       * timeout-sweep. Offers keep being retried meanwhile.
       */
      alertSupportAfterMinutes: int(1, 720),
    }),
    defaults: {
      offerTtlSeconds: 120,
      retryIntervalSeconds: 60,
      maxAttempts: 10,
      maxSearchMinutes: 30,
      windowGraceMinutes: 15,
      manualCooldownSeconds: 30,
      notifyShopAfterAttempts: 1,
      busyRidersAsFallback: false,
      maxActiveDeliveriesPerRider: 2,
      alertSupportAfterMinutes: 30,
    },
  },
  riderEarnings: {
    description:
      "Rider earnings: per-order minimum, and how failed or cancelled-after-pickup deliveries and late drops are paid.",
    schema: z.object({
      /** Floor for one order's earning when no slot sets its own. */
      minimumEarningPaise: int(0, 1_000_000),
      /** % of the computed earning paid when the drop failed (the rider made the trip). */
      failedDeliveryPayoutPercent: int(0, 100),
      /** % paid when the customer cancelled after the rider had picked up (D10: rider still paid). */
      cancelledAfterPickupPayoutPercent: int(0, 100),
      /** Flat deduction when a delivery is later than promised by more than the grace; 0 disables. */
      latePenaltyPaise: int(0, 1_000_000),
      lateGraceMinutes: int(0, 240),
    }),
    defaults: {
      minimumEarningPaise: 0,
      failedDeliveryPayoutPercent: 100,
      cancelledAfterPickupPayoutPercent: 100,
      latePenaltyPaise: 0,
      lateGraceMinutes: 15,
    },
  },
  returns: {
    description: "Customer returns: window, per-reason policy, pickup and refund behaviour.",
    schema: z.object({
      /** Hours after delivery within which a return may be requested. */
      windowHours: int(1, 24 * 60),
      /** Per reason: whether it is accepted, evidence needed, and who bears the refund. */
      reasons: z.record(
        z.string(),
        z.object({
          allowed: z.boolean(),
          requiresImages: z.boolean(),
          chargeTo: z.enum(["SHOP", "PLATFORM"]),
        }),
      ),
      /** Riders collect the goods when the shop delivers; otherwise the customer takes them to the shop. */
      pickupByRider: z.boolean(),
      /** Fee credited to the rider for a completed return pickup; null = the default base fee. */
      riderPickupFeePaise: z.number().int().min(0).max(1_000_000).nullable(),
      /** Refund is paid automatically once the inspection accepts the goods. */
      autoRefundAfterInspection: z.boolean(),
      maxImagesPerReturn: int(0, 12),
      /** Wrong PIN/code attempts at handover before only operations can complete the pickup. */
      maxHandoverAttempts: int(1, 10),
    }),
    defaults: {
      windowHours: 48,
      reasons: {
        DAMAGED: { allowed: true, requiresImages: true, chargeTo: "SHOP" },
        WRONG_ITEM: { allowed: true, requiresImages: true, chargeTo: "SHOP" },
        QUALITY_ISSUE: { allowed: true, requiresImages: true, chargeTo: "SHOP" },
        EXPIRED: { allowed: true, requiresImages: true, chargeTo: "SHOP" },
        MISSING_ITEM: { allowed: true, requiresImages: false, chargeTo: "SHOP" },
        NOT_AS_DESCRIBED: { allowed: true, requiresImages: true, chargeTo: "SHOP" },
        CHANGED_MIND: { allowed: false, requiresImages: false, chargeTo: "PLATFORM" },
        OTHER: { allowed: true, requiresImages: false, chargeTo: "PLATFORM" },
      },
      pickupByRider: true,
      riderPickupFeePaise: null,
      autoRefundAfterInspection: true,
      maxImagesPerReturn: 6,
      maxHandoverAttempts: 5,
    },
  },
  /* >>> docs/flows-v3 (wave 2): read only while the matching flow_f* feature flag is on. */
  orderFlowsV3: {
    description:
      "Flow spec v3, wave 2 (docs/flows-v3/wave2.md). Each value is used only while its feature flag is on; with the flag off the older rules (shopAcceptance, dispatch, dispatchBroadcast, cancellation, afterPackingCancellation, returns, Admin → Finance commission) apply unchanged. flow_f19: shopAcceptMinutes (the shop must accept within this; reminder at acceptReminderAtFraction of it, in the app and on the shop's WhatsApp where that is on; a silent shop's order is cancelled with a full refund) and suggestAnotherShop (point the customer to the nearest shop within suggestRadiusKm that lists every item); riderWidenAfterMinutes (the rider offer goes out to a wider radius every this many minutes), riderGiveUpMinutes (the rider search stops), noRiderCancelAfterMinutes (after the search stops, the shop has this long to switch to its own delivery or pickup, else the order is cancelled with a full refund; 0 = never); pickupGraceMinutes (after a pickup slot ends, the shop may cancel an uncollected order). flow_f16: a packed order is cancelled only when the shop agrees, with no charge (owner 27-Nov-2026); returnWindowHours, returnPhotoReasons (the return reasons that need a photo), nonReturnableDepartments / nonReturnableCategorySlugs (product categories — by shop type of the category, or by category slug — that cannot be returned) except for nonReturnableExceptReasons, failedDeliveryRefundAfterMinutes (a failed delivery still not retried after this long is cancelled with a full refund). flow_f3: defaultCommissionBps (commission when Admin → Finance has no rate for the shop). flow_f13: defaultListingStock (stock given to products listed from a chosen category or the master list).",
    schema: z.object({
      shopAcceptMinutes: int(1, 240),
      acceptReminderAtFraction: z.number().min(0.1).max(0.95),
      suggestAnotherShop: z.boolean(),
      suggestRadiusKm: z.number().min(0.5).max(50),
      riderWidenAfterMinutes: int(1, 60),
      riderGiveUpMinutes: int(1, 720),
      noRiderCancelAfterMinutes: int(0, 720),
      pickupGraceMinutes: int(0, 1440),
      returnWindowHours: int(1, 24 * 30),
      returnPhotoReasons: z.array(z.string().min(1).max(40)).max(10),
      nonReturnableDepartments: z.array(z.string().min(1).max(60)).max(100),
      nonReturnableCategorySlugs: z.array(z.string().min(1).max(120)).max(500),
      nonReturnableExceptReasons: z.array(z.string().min(1).max(40)).max(10),
      failedDeliveryRefundAfterMinutes: int(0, 1440),
      defaultCommissionBps: int(0, 5000),
      defaultListingStock: int(0, 100_000),
    }),
    defaults: {
      // Owner 27-Nov-2026: accept within 10 minutes, reminder at half time.
      shopAcceptMinutes: 10,
      acceptReminderAtFraction: 0.5,
      suggestAnotherShop: true,
      // DEFAULT – confirm with Sanjay: suggest a shop within 5 km (the Nearby radius).
      suggestRadiusKm: 5,
      // Owner 27-Nov-2026: widen after 5 minutes, give up after 20.
      riderWidenAfterMinutes: 5,
      riderGiveUpMinutes: 20,
      // DEFAULT – confirm with Sanjay: 10 minutes for the shop to switch to own delivery / pickup.
      noRiderCancelAfterMinutes: 10,
      // Owner 27-Nov-2026: 60 minutes after the pickup slot ends.
      pickupGraceMinutes: 60,
      // Owner 27-Nov-2026: 2 days.
      returnWindowHours: 48,
      // Owner 27-Nov-2026: photo optional except damaged / wrong item.
      returnPhotoReasons: ["DAMAGED", "WRONG_ITEM"] as string[],
      // Owner 27-Nov-2026: food and medicines are not returnable. DEFAULT – confirm with Sanjay: the shop types
      // counted as food / medicine below (mixed-goods types such as kirana and supermarket are left out).
      nonReturnableDepartments: [
        "FRUIT_VEGETABLE",
        "DAIRY",
        "BAKERY",
        "MEAT_SHOP",
        "SWEET_SHOP",
        "RESTAURANT",
        "FAST_FOOD",
        "CAFE",
        "PHARMACY",
      ] as string[],
      nonReturnableCategorySlugs: [] as string[],
      // DEFAULT – confirm with Sanjay: a damaged, wrong or expired food / medicine item may still be returned.
      nonReturnableExceptReasons: ["DAMAGED", "WRONG_ITEM", "EXPIRED"] as string[],
      // DEFAULT – confirm with Sanjay: a failed delivery not retried within 30 minutes is refunded automatically.
      failedDeliveryRefundAfterMinutes: 30,
      // Owner (seller agreements, 26-Nov-2026): commission 2% on every shop.
      defaultCommissionBps: 200,
      // Owner policy: starter shelf / listings start at stock 100.
      defaultListingStock: 100,
    },
  },
  /* <<< docs/flows-v3 (wave 2) */
  images: {
    description: "Uploaded images: size and dimension limits and counts.",
    schema: z.object({
      maxBytes: int(50_000, 10_000_000),
      maxDimensionPx: int(200, 8000),
      minDimensionPx: int(1, 2000),
      maxPerProduct: int(1, 30),
    }),
    defaults: { maxBytes: 2_000_000, maxDimensionPx: 4096, minDimensionPx: 100, maxPerProduct: 8 },
  },
  notifications: {
    description:
      "Notification delivery: every notification is sent the moment its event happens; a failed send stays in the outbox (notification_deliveries) and the notification-retry job tries again on this schedule. maxAttempts (N) sends, then the message is marked dead and support is alerted in the app.",
    schema: z.object({
      /** Delivery attempts (N) per outbound notification before it is marked dead. */
      maxAttempts: int(1, 10),
      /** Seconds to wait before attempt 2, 3, ...; the last value repeats. */
      retryBackoffSeconds: z.array(int(10, 86_400)).min(1).max(10),
      batchSize: int(1, 500),
      /** Event layer: tell support (operators, in the app) when a message is given up on. */
      alertSupportOnDead: z.boolean(),
    }),
    defaults: { maxAttempts: 4, retryBackoffSeconds: [60, 300, 1800], batchSize: 50, alertSupportOnDead: true },
  },
  suspension: {
    description:
      "Shop suspension policy: what happens to each open order by its status when a shop is suspended.",
    schema: z.object({
      /**
       * Per order status: CANCEL_REFUND (cancel with a full refund and restock),
       * CONTINUE (the shop finishes it) or REVIEW (held until an operator decides).
       * Statuses not listed are left alone.
       */
      actions: z.record(z.string(), z.enum(["CANCEL_REFUND", "CONTINUE", "REVIEW"])),
      defaultExpectedAction: z.string().min(3).max(300),
    }),
    defaults: {
      actions: {
        CONFIRMED: "CANCEL_REFUND",
        ACCEPTED: "REVIEW",
        PREPARING: "REVIEW",
        READY: "REVIEW",
        ASSIGNED: "REVIEW",
        PICKED_UP: "CONTINUE",
        OUT_FOR_DELIVERY: "CONTINUE",
      },
      defaultExpectedAction: "Contact Gokesari support to resolve the reason above so your shop can be reinstated.",
    },
  },
  mrp: {
    description:
      "MRP governance: when a shop's selling price is refused for being above the master MRP.",
    schema: z.object({
      /** VERIFIED: enforce only against a verified MRP. ANY: also unverified. NONE: never refuse. */
      enforceOn: z.enum(["VERIFIED", "ANY", "NONE"]),
      /** Paise a selling price may exceed the MRP by (rounding), normally 0. */
      tolerancePaise: int(0, 1000),
    }),
    defaults: { enforceOn: "VERIFIED", tolerancePaise: 0 },
  },
  externalPrices: {
    description:
      "Who sees external reference prices. Customer display stays off until the licensed-source decision (D7) is made.",
    schema: z.object({
      showToCustomers: z.boolean(),
      showToShops: z.boolean(),
      /** References older than this are not shown outside operations. */
      maxAgeDays: int(1, 3650),
    }),
    defaults: { showToCustomers: false, showToShops: true, maxAgeDays: 90 },
  },
  disputes: {
    description:
      "When a dispute case is escalated to an administrator automatically (GS-058). Both triggers are off at 0, which leaves escalation entirely to a reviewer.",
    schema: z.object({
      /** A live case older than this is escalated by the sweep. 0 disables the age trigger. */
      escalateAfterHours: int(0, 720),
      /** A case opened for more than this is escalated at once. 0 disables the amount trigger. */
      escalateAbovePaise: int(0, 100_000_000),
      /** How long a reviewer has to resolve an escalated case before it is flagged as overdue. */
      resolveTargetHours: int(1, 720),
      /**
       * Event layer (dispute SLA): a live L1 case left without a reply from
       * the shop or support for this many hours — since it opened or since
       * the customer last wrote — is escalated to an administrator by the
       * hourly SLA check. 0 disables it.
       */
      responseSlaHours: int(0, 720),
    }),
    defaults: {
      // 48 h matches the return window, so a dispute and a return on the same
      // order age out on the same clock.
      escalateAfterHours: 48,
      // ₹2,000. Above this an administrator decides, not operations.
      escalateAbovePaise: 200_000,
      resolveTargetHours: 120,
      responseSlaHours: 24,
    },
  },
  customerReferrals: {
    description:
      "Customer referral rewards. On: every customer gets a referral code and link; when a friend who joined with it has their first order delivered, both get the reward as promotional wallet credit. Off: no codes are shown and nothing is credited.",
    schema: z.object({
      enabled: z.boolean(),
      referrerRewardPaise: int(0, 1_000_000),
      refereeRewardPaise: int(0, 1_000_000),
      /** Most rewards one customer can earn by referring. */
      maxRewardsPerReferrer: int(1, 1000),
      /** A code can only be applied this many days after joining, before any order. */
      applyWithinDays: int(1, 365),
    }),
    defaults: {
      enabled: false,
      referrerRewardPaise: 5000,
      refereeRewardPaise: 5000,
      maxRewardsPerReferrer: 20,
      applyWithinDays: 30,
    },
  },
  dualAuth: {
    description:
      "Dual authentication (docs/dual-auth-2026-11; flag dual_auth): mobile SMS code + e-mail (code, link or Google) for every account; code lifetimes, resend limits, lockout, device trust and the two-code check for sensitive actions.",
    schema: z.object({
      /** DEFAULT – confirm with Sanjay: brief section 5 — mobile code 5 min, e-mail code 10 min (the e-mail link is fixed at 15 min, single use). */
      smsExpiryMinutes: int(1, 30),
      emailExpiryMinutes: int(1, 60),
      /** DEFAULT – confirm with Sanjay: resend after 30 s; at most 3 resends (4 codes) per 15 minutes per number / e-mail. */
      resendCooldownSeconds: int(0, 600),
      maxCodesPerWindow: int(1, 20),
      windowMinutes: int(1, 1440),
      /** DEFAULT – confirm with Sanjay: 5 wrong codes lock that number / e-mail for 15 minutes. */
      lockoutWrongAttempts: int(1, 50),
      lockoutMinutes: int(1, 1440),
      /** DEFAULT – confirm with Sanjay: codes per IP per window (all numbers and e-mails together). */
      maxCodesPerIpPerWindow: int(1, 500),
      /** DEFAULT – confirm with Sanjay: a device that finished both factors is trusted for 30 days (shop owners, dealers, riders, society admins; fixed). */
      trustDays: int(1, 365),
      /** Owner 27-Nov-2026: customers' devices are trusted for 180 days, renewed at every sign-in on that device (rolling). */
      customerTrustDays: int(1, 730),
      /** DEFAULT – confirm with Sanjay: a customer's rolling trust never runs past 365 days from the first trust. */
      customerTrustMaxDays: int(1, 1095),
      /** Owner 30-Nov-2026 ("every login only one factor, 2FA periodically"): admin, operator and every staff role give
       *  the second code at sign-in once in this many days (any device), not at every sign-in. */
      staffEveryDays: int(1, 365),
      /** DEFAULT – confirm with Sanjay: the two codes of a sensitive action stay good for 10 minutes. */
      stepUpMinutes: int(1, 60),
      /** DEFAULT – confirm with Sanjay: mobile-only shop owners get the "add your e-mail" SMS reminder every 3 days. */
      reminderEveryDays: int(1, 60),
      /** Owner 27-Nov-2026 23.40 IST ("for admin make mobile number optional as of now"): an ADMIN account counts as
       *  verified with its e-mail alone — no mobile asked at sign-in, on admin pages or before orders. Turn off to ask
       *  admins for the mobile again. Sensitive actions (bank, withdrawal …) still need a verified mobile. */
      adminMobileOptional: z.boolean(),
    }),
    defaults: {
      smsExpiryMinutes: 5,
      emailExpiryMinutes: 10,
      resendCooldownSeconds: 30,
      maxCodesPerWindow: 4,
      windowMinutes: 15,
      lockoutWrongAttempts: 5,
      lockoutMinutes: 15,
      maxCodesPerIpPerWindow: 30,
      trustDays: 30,
      customerTrustDays: 180,
      customerTrustMaxDays: 365,
      staffEveryDays: 7,
      stepUpMinutes: 10,
      reminderEveryDays: 3,
      adminMobileOptional: true,
    },
  },
  onboardingV2: {
    description:
      "Onboarding v2 (docs/onboarding-v2-2026-11; flag onboarding_v2). The base delivery fee shown at checkout before the address is known, team invitations and whether team leads may add agents under themselves.",
    schema: z.object({
      /** DEFAULT – confirm with Sanjay: delivery fee estimate when neither GPS nor a saved address is available (default ₹30). */
      baseDeliveryFeePaise: int(0, 1_000_000),
      /** Default 5 (brief "Defaults chosen" #5): team leads may add agents under themselves. */
      teamLeadsCanAddAgents: z.boolean(),
      /** DEFAULT – confirm with Sanjay: a team invitation link stays valid 7 days. */
      teamInviteExpiryDays: int(1, 90),
      /**
       * DEFAULT – confirm with Sanjay: the customer mobile code is mandatory, but where no SMS provider is set up
       * (gokesari.com has none today) the mobile is saved unverified instead of blocking every new customer.
       * Switch off once SMS is live to make the code strictly required.
       */
      mobileOtpFallbackWhenNoSms: z.boolean(),
      /**
       * DEFAULT – confirm with Sanjay: a delivery order still waiting for the customer's delivery location (given
       * after payment) this many hours after it was placed is cancelled automatically with a full refund, and the
       * shop is told. 0 = never.
       */
      addressPendingAutoCancelHours: int(0, 72),
      /**
       * Owner, 28-Nov-2026: the order a NEW shop registration follows while onboarding_v2 is on — "v3" (referral →
       * identity → seller agreement → GST / PAN → fee → type → address + pin → live → licences after go-live) or "v2"
       * (the order before). Drafts already started keep theirs.
       * DEFAULT – confirm with Sanjay: a switch back to "v2" is kept as a safety valve; default "v3".
       */
      shopRegistrationOrder: z.enum(["v2", "v3"]),
    }),
    defaults: {
      shopRegistrationOrder: "v3",
      baseDeliveryFeePaise: 3_000,
      teamLeadsCanAddAgents: true,
      teamInviteExpiryDays: 7,
      mobileOtpFallbackWhenNoSms: true,
      addressPendingAutoCancelHours: 2,
    },
  },
  referralSharing: {
    description:
      "Referral sharing (docs/referral-sharing-2026-11). On: dealers, team leads, agents, franchise owners, shops and customers see Share buttons (WhatsApp, SMS, email, the phone's share sheet, copy link) for their own referral link /r/<code>; every share and link click is logged, a link opened before the app was installed is offered to the new account (deferred link), and the sign-up pages show \"Referred by <name>\". Off: the original WhatsApp / Copy link buttons only and nothing is logged. Rewards and commission are not changed by this switch.",
    schema: z.object({
      enabled: z.boolean(),
      /** How long after a link click a new account on the same network may be offered that code (deferred link after an app install). */
      deferredMatchHours: int(1, 168),
    }),
    defaults: { enabled: true, deferredMatchHours: 24 },
  },
  /* >>> docs/flows-v3 (wave 4): read only while the matching flow_f* feature flag is on. */
  franchiseFlowsV3: {
    description:
      "Flow spec v3, wave 4 (docs/flows-v3/wave4.md). Each value is used only while its feature flag is on; with the flag off the franchise settings (Admin → Franchise), the dealer commission settings and the payout rules apply unchanged. flow_f21: holdGraceMinutes (a zone held for payment is released this long after its 15-minute hold ends, even while the gateway page is still open; a payment that arrives later takes a slot that is still free, else it is refunded automatically). flow_f10: tailCapYears (a paid franchise's commission after it lapses stops this many years after its first start, renewals included). flow_f22: commissionHoldDays (a commission entry becomes payable only this many days after it is earned — the return window + 1 day); commissionGstRateBp (GST added to the commission payout of a GST-registered dealer; the CA confirms the rate), commissionSac (the service code printed on the commission invoice) and commissionInvoicePrefix (its number series).",
    schema: z.object({
      holdGraceMinutes: int(0, 30),
      tailCapYears: int(1, 10),
      commissionHoldDays: int(0, 60),
      commissionGstRateBp: int(0, 2800),
      commissionSac: z.string().regex(/^\d{4,8}$/),
      commissionInvoicePrefix: z.string().regex(/^[A-Z0-9]{1,4}$/, "1–4 capital letters or digits."),
    }),
    defaults: {
      // DEFAULT – confirm with Sanjay: the slot is released 2 minutes after the 15-minute hold (owner: "15 min + small grace").
      holdGraceMinutes: 2,
      // Owner 27-Nov-2026: 12 months + 2-year tail = commission stops 3 years after the first start.
      tailCapYears: 3,
      // Owner 27-Nov-2026: the return window (2 days) + 1 day = 3 days, the same as the settlement hold.
      commissionHoldDays: 3,
      // DEFAULT – confirm with Sanjay (and the CA): 18% GST on commission (SAC 996111) for GST-registered dealers.
      commissionGstRateBp: 1800,
      commissionSac: "996111",
      // DEFAULT – confirm with Sanjay: number series GKC/<yyYY>/<000001>.
      commissionInvoicePrefix: "GKC",
    },
  },
  /* <<< docs/flows-v3 (wave 4) */
  shopWelcomeKit: {
    description:
      "Shop welcome kit (docs/shop-welcome-kit-2026-11). Every shop gets one welcome e-mail with its printable banners when it goes live. Safety net on: every 15 minutes, live shops approved since `safetyNetFrom` (set by migration 0214 to the moment that release ran) that never had the kit get it — normally none. Shops that were live before that time are never e-mailed automatically (Admin → Shops → Send welcome kit).",
    schema: z.object({
      safetyNetEnabled: z.boolean(),
      /** ISO time; empty = the safety net does nothing. */
      safetyNetFrom: z.string().max(40),
    }),
    defaults: { safetyNetEnabled: true, safetyNetFrom: "" },
  },
  imageModeration: {
    description:
      "Product photo moderation. Off: shop owners' photos go live at once (the original behaviour). On: photos a shop owner adds or replaces wait in Admin → Image moderation and are shown publicly only once approved; rejected photos carry a reason. Photos already live stay live.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  homePriceComparison: {
    description:
      "Home-page price comparison. On: customers with a location see products sold by two or more of the shops that deliver to them, with each shop's price and the cheapest highlighted (loose goods without a price are skipped). Off: the section is hidden.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  shopOffers: {
    description:
      "Shop offers (a shop's own discount on a product or category, with dates). Off: offers are hidden and prices are the shop's normal online price (the original behaviour). On: live offers show on the shop page and apply to the unit price in the cart and at checkout. Shop-funded.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  coupons: {
    description:
      "Order-level coupon codes (Admin → Coupons). Off: the coupon box is hidden and codes are refused (the original checkout). On: a valid code takes a flat amount or a percentage off the order's goods, split across shops in proportion to their goods value. Platform-funded — shops are paid on their full goods value.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  parentOrders: {
    description:
      "One order reference for a multi-shop checkout. Off: one order number per shop only (the original behaviour). On: a cart from several shops also gets a single parent reference (GK-…) covering all of them; each shop still gets and manages its own order.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  deliverySlots: {
    description:
      "Delivery slot capacity. Off: no limit (the original behaviour). On: each delivery window takes at most the set number of orders per hour (express, standard) or per day (scheduled) for a shop; full windows show as unavailable at checkout. Per-shop and per-area limits are set under Admin → Delivery slots; these are the defaults (empty = unlimited).",
    schema: z.object({
      enabled: z.boolean(),
      defaultExpressPerHour: int(0, 10_000).nullable(),
      defaultStandardPerHour: int(0, 10_000).nullable(),
      defaultScheduledPerDay: int(0, 100_000).nullable(),
      /** GS-027: per chosen time slot of a scheduled delivery (empty = only the day limit). */
      defaultScheduledPerSlot: int(0, 10_000).nullable(),
    }),
    defaults: {
      enabled: false,
      defaultExpressPerHour: null,
      defaultStandardPerHour: null,
      defaultScheduledPerDay: null,
      defaultScheduledPerSlot: null,
    },
  },
  shopAcceptance: {
    description:
      "Shop acceptance timeout (NEW-007). Off: an order waits for the shop indefinitely (operations sees it in the exceptions queue — the original behaviour). On: a shop must accept a new order within acceptMinutes (X) — counted from when it opens, for an order placed while closed — or, per onTimeout, the order is cancelled with a full refund (customer and shop told) or escalated to support. The shop gets a reminder part-way through. Subscription orders are not affected.",
    schema: z.object({
      enabled: z.boolean(),
      /** Minutes the shop has to accept a new order. */
      acceptMinutes: int(1, 240),
      /** Remind the shop when this share of the time has passed (0.5 = half-way). */
      reminderAtFraction: z.number().min(0.1).max(0.95),
      /**
       * Event layer: what the timeout-sweep does when the time (X) is up.
       * CANCEL — cancel with a full refund and tell the customer and shop.
       * ESCALATE — alert support (once) and leave the order for an operator.
       */
      onTimeout: z.enum(["CANCEL", "ESCALATE"]),
    }),
    defaults: { enabled: false, acceptMinutes: 30, reminderAtFraction: 0.5, onTimeout: "CANCEL" },
  },
  deliveryProof: {
    description:
      "Photo proof of delivery (NEW-007). Off: a rider marks an order delivered with the customer's code, as before. On: the rider must also take or upload a photo at the door (JPEG, PNG or WebP, within the image size limit) before the order can be marked delivered. The photo is shown to the customer, the shop and operations only. An operator's override is unchanged. Module 4 (23-Nov-2026), all off by default: signatureEnabled shows a 'Customer signature' pad on the rider's screen before 'Mark delivered' (stored privately like the photo, with an optional signer name, shown with its time next to the photo); signatureRequired (only with signatureEnabled) refuses 'Mark delivered' until a signature is in. captureGps records the rider's position (with permission; nothing when refused) when an order is delivered or reported failed, shown to operations only. failureReasons gives the rider a fixed list of failed-delivery reasons (customer not available, wrong address, refused, phone unreachable, other + note) instead of free text; old free-text reports keep working.",
    schema: z.object({
      photoRequired: z.boolean(),
      /** Module 4: show the customer-signature pad on the rider's screen. */
      signatureEnabled: z.boolean(),
      /** Module 4: with signatureEnabled, a signature is needed before "Mark delivered". */
      signatureRequired: z.boolean(),
      /** Module 4: record the rider's GPS position at delivery / failure (operations only). */
      captureGps: z.boolean(),
      /** Module 4: the rider picks a failed-delivery reason from a fixed list. */
      failureReasons: z.boolean(),
    }),
    defaults: { photoRequired: false, signatureEnabled: false, signatureRequired: false, captureGps: false, failureReasons: false },
  },
  invoicing: {
    description:
      "Tax invoice per order (NEW-007). On: when an order is delivered the shop's invoice is issued — a tax invoice for a shop with a verified GSTIN (CGST+SGST, or IGST across states), otherwise a bill of supply — numbered per shop per financial year, and the customer and the shop can download it. Prices are tax-inclusive; tax is worked out of each line at the product's GST rate. GoKesari's delivery fee is not on the shop's invoice. Confirm rates and wording with a CA before relying on these invoices for filing.",
    schema: z.object({
      enabled: z.boolean(),
      /** GST rate (basis points) for a product with no rate on record — such lines are marked "rate not set". */
      defaultGstRateBp: int(0, 2800),
      /** Ad-valorem compensation cess from the listing or the dated HSN table goes on the line (tax-inclusive). Off: no cess, as before. */
      applyCess: z.boolean(),
      /** A GST-registered shop's line with no HSN or GST rate: ALLOW (invoiced at the default rate, marked, listed at /admin/product-gst) or BLOCK (checkout refused for it). */
      missingTaxData: z.enum(["ALLOW", "BLOCK"]),
    }),
    defaults: { enabled: false, defaultGstRateBp: 0, applyCess: true, missingTaxData: "ALLOW" as const },
  },
  batching: {
    description:
      "Rider batching (GA-005): one rider carries several orders in one trip. Off: one order per rider at a time (the original behaviour; busy riders only as a fallback when dispatch.busyRidersAsFallback is on). On: a rider whose current orders are all still waiting for pickup can be offered another order when it fits the trip — pickup within the set distance of the trip's pickups, drop in the same direction, and every order still delivered by its promised time. Such a rider is preferred over an idle rider up to the preference distance further away. The rider gets one ordered list of pickups and drops; each order keeps its own status.",
    schema: z.object({
      enabled: z.boolean(),
      /** Orders one rider may carry in one trip. */
      maxOrdersPerTrip: int(2, 6),
      /** A new pickup must be this close (km) to every pickup already in the trip. */
      maxPickupDistanceKm: z.number().min(0).max(10),
      /** Drop bearings from the pickups may differ by at most this many degrees. */
      maxDropBearingDegrees: int(0, 180),
      /** Drops closer than this to the pickups (km) are compatible in any direction. */
      directionFreeWithinKm: z.number().min(0).max(10),
      /** Time allowed per stop (pickup or drop), minutes, for the promised-time check. */
      stopMinutes: int(0, 30),
      /** A rider on a compatible trip wins over an idle rider who is less than this much (km) further away. */
      batchPreferenceKm: z.number().min(0).max(10),
    }),
    defaults: {
      enabled: false,
      maxOrdersPerTrip: 2,
      maxPickupDistanceKm: 0.5,
      maxDropBearingDegrees: 45,
      directionFreeWithinKm: 1,
      stopMinutes: 3,
      batchPreferenceKm: 1,
    },
  },
  scheduledSlots: {
    description:
      "Scheduled delivery with a chosen date and time (GS-027). Off: 'Scheduled' is a single option with no time (the original behaviour). On: the customer picks a date and a time slot at checkout; only future slots inside the shop's opening hours, after the cut-off and with places left (Delivery slots limits) are offered, and the place is re-checked when the order is placed. A rider is sought for such an order only shortly before its slot.",
    schema: z.object({
      enabled: z.boolean(),
      /** Length of one slot. */
      slotMinutes: int(30, 480),
      /** How many days ahead, today included, a customer can book. */
      daysAhead: int(1, 14),
      /** A slot must start at least this long after the order (on top of the shop's preparation time). */
      cutoffMinutes: int(0, 1440),
      /** Hours used for a shop with no opening hours set ("HH:MM", IST). */
      defaultOpen: z.string().regex(/^\d{2}:\d{2}$/),
      defaultClose: z.string().regex(/^\d{2}:\d{2}$/),
      /** Look for a rider this long before the slot starts. */
      dispatchLeadMinutes: int(0, 240),
    }),
    defaults: {
      enabled: true,
      slotMinutes: 120,
      daysAhead: 3,
      cutoffMinutes: 60,
      defaultOpen: "08:00",
      defaultClose: "20:00",
      dispatchLeadMinutes: 45,
    },
  },
  routing: {
    description:
      "Road routing for delivery distance and arrival-time estimates. Off: straight-line distance at the assumed average speed (the original calculation). On: a routing service, falling back to straight-line whenever it fails.",
    schema: z.object({
      enabled: z.boolean(),
      /** google: Routes API with GOOGLE_MAPS_SERVER_API_KEY. osrm: an OSRM server (free / self-hosted). */
      provider: z.enum(["google", "osrm"]),
      /** Base URL of the OSRM server. The public demo server is rate-limited and not for production. */
      osrmBaseUrl: z.string().url(),
      /** Give up on the routing call after this long and use straight-line. */
      timeoutMs: int(500, 10_000),
      /** Reuse a route between nearby points (~100 m) for this long. */
      cacheSeconds: int(0, 3600),
    }),
    defaults: {
      enabled: false,
      provider: "google",
      osrmBaseUrl: "https://router.project-osrm.org",
      timeoutMs: 3000,
      cacheSeconds: 60,
    },
  },
  statusModels: {
    description:
      "Lifecycle status models for shops, riders and subscriptions: when enforcement is on, the database refuses a status change that is not in the allowed-transition table (it is always logged).",
    schema: z.object({
      /** Read by the database trigger (migration 0042). Off: disallowed changes go through, logged as unenforced. */
      enforceTransitions: z.boolean(),
    }),
    defaults: { enforceTransitions: true },
  },
  subscriptionRenewal: {
    description:
      "Subscription states (SM-004). A subscription with an end date becomes 'renewal pending' this many days before it ends, and one whose wallet will not cover the deliveries in the payment window becomes 'renewal pending' until the customer tops up. Deliveries continue while renewal is pending; a subscription past its end date completes. The schedule horizon is how many days of upcoming deliveries carry their own 'scheduled' / 'skipped' status.",
    schema: z.object({
      termEndEnabled: z.boolean(),
      /** Days before the end date that renewal becomes due (0 = on the end date). */
      termEndNoticeDays: int(0, 60),
      paymentDueEnabled: z.boolean(),
      /** Days of upcoming deliveries the wallet must cover (1 = the next delivery day). */
      paymentDueDays: int(1, 30),
      /** Days ahead each scheduled delivery is written with its own status. */
      scheduleHorizonDays: int(1, 60),
    }),
    defaults: {
      termEndEnabled: true,
      termEndNoticeDays: 3,
      paymentDueEnabled: true,
      paymentDueDays: 1,
      scheduleHorizonDays: 7,
    },
  },
  supportEscalation: {
    description:
      "Support escalation ladder (owner, 28-Nov-2026; 0232). A held onboarding-v2 / v3 shop (another owner's shop has the same GSTIN or PAN), a pay-later request waiting for a decision, and a v2 / v3 shop live for noSalesAfterDays with no product listed or no sale yet go first to the franchisee behind the shop's referral code (the code's free dealer / franchisee, or the franchisee above a team member). Not closed within franchiseeDays it moves to the operator queue, within adminDays (counted from the day it opened) to the admin team. Each step tells whoever now has it (in-app + e-mail) and reminds the shop owner; every hand-over is audited. A shop with no franchisee starts with the operators. Run by the hourly job.",
    schema: z.object({
      enabled: z.boolean(),
      /** Owner: "if he did not act within 1 week it should be escalated to operator". */
      franchiseeDays: int(1, 60),
      /** Owner: "in 10 days it should be escalated to admin team" (from the day it opened). */
      adminDays: int(1, 90),
      /** Owner: "if shop did not upload product list and start selling in 10 days" (from go-live). */
      noSalesAfterDays: int(1, 90),
    }),
    defaults: { enabled: true, franchiseeDays: 7, adminDays: 10, noSalesAfterDays: 10 },
  },
  shopDocumentFollowUp: {
    description:
      "Shop documents (owner decision, 29 Oct 2026). The registration fee is paid only once the shop's documents are verified (at least one); an owner without the rest ticks \"I will provide all relevant documents within <promiseDays> days\" (promiseDays; 90 since the owner decision of 29 Oct 2026, was 30) and the shop waits for an admin or operator to approve it. When enabled, on each day in reminderDaysOfMonth (the 1st and 15th, India time) every live shop still missing a mandatory document (PAN, GSTIN or the no-GST declaration, Shop Act, FSSAI for food) is e-mailed a reminder; at the run after the last of remindersBeforeSuspension reminders, and not before its promised date, it is suspended and the owner is e-mailed. These e-mails are sent even when the owner has switched shop e-mails off. A shop approved without its documents (an admin's waiver) or on the promise has graceDays (3 months, owner decision 29 Oct 2026) from its latest waiver or its approval: it is reminded on every reminder day until then and suspended at the first run after.",
    schema: z.object({
      enabled: z.boolean(),
      reminderDaysOfMonth: z.array(int(1, 28)).min(1).max(4),
      remindersBeforeSuspension: int(1, 10),
      promiseDays: int(1, 90),
      graceDays: int(15, 365),
    }),
    defaults: { enabled: true, reminderDaysOfMonth: [1, 15], remindersBeforeSuspension: 3, promiseDays: 90, graceDays: 90 },
  },
  sellerVerification: {
    description:
      "Seller document verification (PAN, GSTIN, Udyam, FSSAI, Shop Act): when a vendor result is accepted without a person, how often documents are re-checked, and when a lapsed document takes a shop offline.",
    schema: z.object({
      /** A record name scoring at least this against the seller's names (0–100) passes the name check. */
      nameMatchAutoApprove: int(50, 100),
      /** Cross-document consistency score (0–100) needed to verify without an admin. */
      consistencyAutoApprove: int(0, 100),
      /** Re-check a verified GSTIN with the vendor this often (cancellations show up here). */
      gstRecheckDays: int(1, 365),
      /**
       * Who checks FSSAI licences. "cashfree": Cashfree Verification (needs CASHFREE_VERIFICATION_CLIENT_ID and
       * _CLIENT_SECRET; until they are set FSSAI goes to manual review). "kyc_provider": KYC_PROVIDER's vendor,
       * which for Sandbox.co.in means manual review. "off" (owner, 23-Dec-2026: FSSAI on hold until an admin
       * starts it): no vendor is asked; a submitted FSSAI goes straight to an admin's review queue (manual
       * review, fssai_check_on_hold) and the periodic FSSAI re-check is skipped. gokesari.com starts "off"
       * (migration 0262). "gridlines": Gridlines for FSSAI only (needs GRIDLINES_API_KEY), whatever KYC_PROVIDER is.
       * Admins switch it on or off, and choose the vendor, on Admin → Seller verification.
       */
      fssaiProvider: z.enum(["cashfree", "gridlines", "kyc_provider", "off"]),
      /**
       * Documents besides FSSAI that Cashfree Secure ID checks instead of KYC_PROVIDER's vendor (Sandbox.co.in)
       * (owner, 12-Dec-2026: move KYC to Cashfree). Each needs that check activated on the Cashfree account and the
       * Cashfree Verification keys set; without the keys the document waits for an admin (pending,
       * config_not_configured), never Sandbox. Owner 23-Dec-2026: "all checks to Cashfree", so the default is all
       * three. [] = all Sandbox.
       */
      cashfreeDocTypes: z.array(z.enum(["PAN", "GSTIN", "UDYAM"])).max(3),
      /** Cashfree gives no FSSAI expiry date: re-check a verified licence this often so a lapse shows up. */
      fssaiRecheckDays: int(1, 365),
      /** Warn the seller this many days before an FSSAI or Shop Act document expires. */
      expiryWarningDays: int(1, 180),
      /** A document left PENDING because the vendor was down is retried after this long. */
      pendingRetryMinutes: int(5, 1440),
      /** Paid verification calls one shop may trigger per hour. */
      maxChecksPerShopPerHour: int(1, 100),
      /** Take an approved shop offline when a mandatory document expires or is cancelled. */
      autoSuspendOnLapse: z.boolean(),
      /** Days after expiry before that suspension, so a renewal in progress isn't cut off at once. */
      suspendGraceDays: int(0, 60),
      /**
       * DPDP Act 2023 s.8(7): erase verification data (numbers, certificates,
       * history) this long after a shop is closed, rejected or deleted.
       * CONFIRM THE PERIOD WITH A LAWYER/CA against tax and dispute limitation periods.
       */
      retentionDaysAfterClosure: int(30, 3650),
      /**
       * Event layer: approve a pending shop the moment its last mandatory
       * document is verified and nothing else blocks approval (registration
       * fee paid or waived, details complete). Off: an admin approves.
       */
      autoApproveShop: z.boolean(),
      /** The Kesari/Green classification an automatically approved shop gets, unless it already has one. Operators can change it later. */
      autoApproveClassification: z.enum(["KESARI", "GREEN"]),
      /** Event layer: remind support (daily job) of documents waiting in manual review longer than this. */
      manualReviewReminderHours: int(1, 720),
    }),
    defaults: {
      nameMatchAutoApprove: 85,
      consistencyAutoApprove: 80,
      gstRecheckDays: 30,
      fssaiProvider: "cashfree",
      cashfreeDocTypes: ["PAN", "GSTIN", "UDYAM"],
      fssaiRecheckDays: 7,
      expiryWarningDays: 30,
      pendingRetryMinutes: 15,
      maxChecksPerShopPerHour: 10,
      autoSuspendOnLapse: true,
      suspendGraceDays: 0,
      retentionDaysAfterClosure: 1095,
      autoApproveShop: false,
      autoApproveClassification: "GREEN",
      manualReviewReminderHours: 24,
    },
  },
  cancellation: {
    description:
      "Customer cancellation of their own order (D10 / D6). Any cancellation before the order is packed refunds the full amount, delivery fee included; after pickup a customer's own cancellation refunds the goods only (unchanged). CONFIRMED: a customer may cancel only until the shop accepts the order (the original D10 rule). PREPARING: a customer may cancel at any time before the order is packed (accepted or being picked); the shop is told.",
    schema: z.object({
      customerMayCancelUntil: z.enum(["CONFIRMED", "PREPARING"]),
    }),
    defaults: { customerMayCancelUntil: "CONFIRMED" },
  },
  shopContact: {
    description:
      "Shop phone numbers shown to customers (C1). CONTACT_OR_REGISTERED (default, owner 26-Dec-2026): the contact phone the shopkeeper entered for the shop (My shop → details), and for a shop without one the mobile it was registered with. SHOP_CONTACT: only the contact phone and WhatsApp number the shopkeeper entered; with neither entered customers see GoKesari customer care instead, and the registration phone is never shown. REGISTERED_PHONE: the original behaviour — the registration phone is always shown as the shop's customer care number.",
    schema: z.object({
      customerVisible: z.enum(["SHOP_CONTACT", "CONTACT_OR_REGISTERED", "REGISTERED_PHONE"]),
    }),
    defaults: { customerVisible: "CONTACT_OR_REGISTERED" },
  },
  societyRiders: {
    description:
      "Society rider lists (C2). On: only a society Gokesari has verified can add riders to its list or mark one preferred, and only riders Gokesari has approved can be added — enforced by the server for every caller, platform staff included. Removing a rider is always allowed. Off: the original behaviour (any society admin could add an approved rider, verified or not).",
    schema: z.object({
      requireVerifiedSociety: z.boolean(),
    }),
    defaults: { requireVerifiedSociety: true },
  },
  openOrderCheck: {
    description:
      "Existing open order prompt at checkout (C3). On: before paying, a customer who already has an open order (placed directly, not yet delivered or cancelled) sees its status and chooses to cancel it (where they may cancel it themselves) or to ignore it and continue. ANY_SHOP: any open order; SAME_SHOP: only an open order from a shop in the cart. Off: no prompt (the original behaviour). Checkout itself is unchanged either way.",
    schema: z.object({
      enabled: z.boolean(),
      scope: z.enum(["ANY_SHOP", "SAME_SHOP"]),
    }),
    defaults: { enabled: true, scope: "ANY_SHOP" },
  },
  riderFiles: {
    description:
      "Rider photos, identity documents and ID card (C5). protectPhotos — on: a rider's photo opens only for the rider, Gokesari staff who manage riders, and the staff of a verified society that lists the rider, through a signed-in, access-checked link; a new photo must be uploaded (outside links are refused). Off: the original behaviour (anyone with the photo link can open it). kycDocuments — riders can upload photos of their identity documents; only an admin can open them (always, whatever this switch). idCard — approved riders get a digital ID card with their photo, name, rider ID and the verified societies that list them, to show at the society gate.",
    schema: z.object({
      protectPhotos: z.boolean(),
      kycDocuments: z.boolean(),
      idCard: z.boolean(),
    }),
    defaults: { protectPhotos: true, kycDocuments: true, idCard: true },
  },
  /* ---------------------------------------------------------------------
   * Item B (7 Oct 2026): business limits that used to be fixed in code. Each
   * default is the value the code used, so nothing changes until an admin
   * edits one.
   * ------------------------------------------------------------------- */
  cod: {
    description:
      "Cash on delivery limits (GS-030): largest COD order, open COD orders a customer may have at once, and how many failed or returned COD deliveries in how many days pause COD for that customer.",
    schema: z.object({
      maxOrderPaise: int(100, 100_000_000),
      maxOpenOrders: int(1, 50),
      failureWindowDays: int(1, 365),
      maxFailures: int(1, 50),
    }),
    defaults: { maxOrderPaise: 200_000, maxOpenOrders: 2, failureWindowDays: 90, maxFailures: 2 },
  },
  walletTopup: {
    description: "Wallet top-up: smallest and largest single top-up (paise).",
    schema: z
      .object({
        minPaise: int(100, 10_000_000),
        maxPaise: int(100, 100_000_000),
      })
      .refine((v) => v.minPaise <= v.maxPaise, { message: "The minimum cannot be above the maximum.", path: ["minPaise"] }),
    defaults: { minPaise: 100, maxPaise: 10_000_000 },
  },
  ratings: {
    description: "Ratings (GS-059/060): how many days after delivery a customer may rate the shop and the rider.",
    schema: z.object({ windowDays: int(1, 365) }),
    defaults: { windowDays: 30 },
  },
  marketing: {
    description:
      "Shop marketing campaigns: campaigns a shop may send a week, messages a customer may get from one shop and in total a week, and the largest audience per campaign.",
    schema: z.object({
      shopCampaignsPerWeek: int(0, 50),
      perShopPerCustomerPerWeek: int(0, 50),
      totalPerCustomerPerWeek: int(0, 100),
      maxRecipients: int(1, 1_000_000),
    }),
    defaults: { shopCampaignsPerWeek: 2, perShopPerCustomerPerWeek: 1, totalPerCustomerPerWeek: 3, maxRecipients: 5000 },
  },
  vouchers: {
    description: "Wallet vouchers: the highest bonus percentage a voucher may give.",
    schema: z.object({ maxBonusPercent: int(1, 100) }),
    defaults: { maxBonusPercent: 100 },
  },
  settlement: {
    description:
      "Shop settlement: days a delivered order is held before it can join a settlement batch, and days after delivery an order with no settlement is flagged as missing one.",
    schema: z.object({
      holdDays: int(0, 60),
      missingAlertDays: int(1, 120),
    }),
    defaults: { holdDays: 2, missingAlertDays: 9 },
  },
  deliveryOtp: {
    description:
      "Customer delivery code (GS-043): wrong attempts a rider may make before the drop is locked (a support ticket is raised and only operations can confirm it), and how often the customer may ask for a new code: seconds between requests and new codes per delivery. Also used by the exceptions queue and the OTP_LOCKOUTS risk rule. required (gig worker flow) — on: the rider enters the customer's code to mark a delivery done; off: no code is issued and the rider marks it delivered without one (use deliveryProof.photoRequired for photo proof instead).",
    schema: z.object({
      maxAttempts: int(1, 20),
      resendCooldownSeconds: int(0, 3600),
      maxResends: int(0, 20),
      required: z.boolean(),
    }),
    defaults: { maxAttempts: 5, resendCooldownSeconds: 60, maxResends: 3, required: true },
  },
  deliveryFees: {
    description:
      "Delivery groups + platform fee (docs/delivery-groups-2026-12). When enabled, a NEW order's customer delivery fee is the flat fee of the shop's delivery group (Admin → Delivery groups; pickup 0) and every order carries the customer's platform fee: platformFeePaise flat (owner 23-Dec-2026, second brief: ₹5 to every customer; GoKesari revenue, never shared). platformFeeBp, when above 0, makes it the higher of the two (0 by default). The shop's platform charge is its commission (2% of the items, Admin → Commission), never shown to the customer. Delivery groups with a shop share (Admin → Delivery groups): below the small-order limit the customer pays the trip's actual cost; above it the shop pays the trip up to its % of the items (grocery 5%, food 15%) and the customer the rest. The customer's quote is locked for quoteLockMinutes. When the shop chooses GoKesari delivery it pays max(0, actual delivery cost − customer fee) from its settlement (online) or wallet (COD); a shop whose wallet cannot cover the share cannot choose it. Commission stays on item value only. Orders placed before this is enabled are never recalculated. recoverDeliveryGst: the GST GoKesari owes on the customer's delivery fee (feature flags billing_v2 and delivery_9_5; rate under Admin → Statutory, GST_S95_LOCAL_DELIVERY) is paid by the shop on top of its share; on a small order, where the customer pays the actual cost, it is added to the customer's price. Keep it off until the CA confirms. shopDailyEmail: every morning each shop owner with delivered orders the day before gets one e-mail (order, value, delivery collected / paid, platform charge, amount to receive); none on a day without orders. Off by default. refundOwnDelivery (owner, 23-Dec-2026): when the shop delivers the order itself, the delivery charges the customer paid (only those; not the platform fee) are refunded to the customer automatically at delivery and taken from the shop's payout; the cart says so next to the delivery charges. On by default. returnToWallet: a delivery fee a shop returns is always credited to the customer's GoKesari wallet, also when the order was paid online (owner, 29-Dec-2026; off: back the way it was paid). On by default.",
    schema: z.object({
      enabled: z.boolean(),
      platformFeePaise: int(0, 100_000),
      platformFeeBp: int(0, 2_000).default(0),
      quoteLockMinutes: int(1, 120),
      recoverDeliveryGst: z.boolean().default(false),
      shopDailyEmail: z.boolean().default(false),
      refundOwnDelivery: z.boolean().default(true),
      returnToWallet: z.boolean().default(true),
    }),
    defaults: { enabled: false, platformFeePaise: 500, platformFeeBp: 0, quoteLockMinutes: 15, recoverDeliveryGst: false, shopDailyEmail: false, refundOwnDelivery: true, returnToWallet: true },
  },
  shopWallet: {
    description:
      "Shop prepaid wallet. When enabled, a delivered order's commission (rates under Admin → Finance) and a delivery charge (orders a GoKesari rider delivered: deliveryChargePaise + deliveryChargePerKmPaise × the shop-to-customer distance, to 0.1 km — the distance the rider is paid for; deliveryChargeUnknownDistancePaise when that distance is not known) are debited from the shop's wallet, and settlement no longer withholds that commission. A refund the shop bears returns the commission on the refunded goods to the wallet. A shop whose balance is below minBalancePaise cannot accept new orders and customers cannot check out from it; the owner is alerted when a charge takes the balance below lowBalanceThresholdPaise. topupMinPaise / topupMaxPaise limit one top-up. Amounts in paise.",
    schema: z
      .object({
        enabled: z.boolean(),
        deliveryChargePaise: int(0, 1_000_000),
        deliveryChargePerKmPaise: int(0, 100_000),
        deliveryChargeUnknownDistancePaise: int(0, 1_000_000),
        minBalancePaise: int(0, 100_000_000),
        lowBalanceThresholdPaise: int(0, 100_000_000),
        topupMinPaise: int(100, 10_000_000),
        topupMaxPaise: int(100, 100_000_000),
      })
      .refine((v) => v.topupMinPaise <= v.topupMaxPaise, {
        message: "The minimum top-up cannot be above the maximum.",
        path: ["topupMinPaise"],
      })
      .refine((v) => v.lowBalanceThresholdPaise >= v.minBalancePaise, {
        message: "Alert at or above the minimum balance, so the shop hears before it is blocked.",
        path: ["lowBalanceThresholdPaise"],
      }),
    // Agreed amounts: delivery charge ₹5 per km (no flat part; ₹25 when the
    // distance is unknown), ₹200 minimum, reminder at ₹300 (so a shop is warned
    // before it is blocked). Commission (1%) is the platform rate under Admin →
    // Finance → Commission, not set here.
    defaults: {
      enabled: false,
      deliveryChargePaise: 0,
      deliveryChargePerKmPaise: 500,
      deliveryChargeUnknownDistancePaise: 2_500,
      minBalancePaise: 20_000,
      lowBalanceThresholdPaise: 30_000,
      topupMinPaise: 10_000,
      topupMaxPaise: 5_000_000,
    },
  },
  returnPickup: {
    description: "Return pickups: how many days ahead a customer may schedule the pickup.",
    schema: z.object({ scheduleWithinDays: int(1, 30) }),
    defaults: { scheduleWithinDays: 3 },
  },
  grievances: {
    description: "Grievances: days after which an open grievance counts as overdue on the dashboard (consumer-rules redressal period).",
    schema: z.object({ overdueAfterDays: int(1, 90) }),
    defaults: { overdueAfterDays: 15 },
  },
  discovery: {
    description: "Shop discovery: distance (km) within which a shop is shown as nearby.",
    schema: z.object({ nearbyRadiusKm: z.number().min(0.5).max(50) }),
    defaults: { nearbyRadiusKm: 5 },
  },
  selfRegistration: {
    description:
      "Shop self-registration (Module 3; its /shop/join form is retired and forwards to /shop/register, so this governs registrations already started there): a shop registers with its name, an OTP-verified mobile and a referral code, picks a fee tier and pays online; the payment webhook approves it. enabled: the page accepts registrations. holdHours: how long an unpaid registration keeps its place on a referral code's usage limit. maxPendingPerMobile: unpaid registrations one mobile may have at once. classification: Kesari/Green given to a self-registered shop (operators can change it).",
    schema: z.object({
      enabled: z.boolean(),
      holdHours: int(1, 168),
      maxPendingPerMobile: int(1, 20),
      classification: z.enum(["KESARI", "GREEN"]),
    }),
    defaults: { enabled: false, holdHours: 24, maxPendingPerMobile: 3, classification: "GREEN" },
  },
  dealerProgramme: {
    description:
      "Dealer programme (docs/dealer-programme). leadWindowDays: how long a dealer's documented lead (with the owner's consent) reserves a shop that registers without a code. maxOpenLeadsPerDealer: open leads a dealer may hold at once (stops mass reservation). duplicateDistanceMeters: a new shop this close to another with a similar name (nameSimilarity 0–100) is flagged as a likely duplicate. assistedConsentMinutes: how long the owner's code keeps a dealer-assisted registration open. The programme itself is switched on in Admin → Settings → Feature flags.",
    schema: z.object({
      leadWindowDays: int(1, 365),
      maxOpenLeadsPerDealer: int(1, 10_000),
      duplicateDistanceMeters: int(10, 5_000),
      nameSimilarity: int(50, 100),
      assistedConsentMinutes: int(5, 24 * 60),
    }),
    defaults: { leadWindowDays: 30, maxOpenLeadsPerDealer: 200, duplicateDistanceMeters: 150, nameSimilarity: 80, assistedConsentMinutes: 60 },
  },
  referralMoves: {
    description:
      "Referral moves (Admin → Dealers → Referral moves; owner 22-Nov-2026, switch 28-Nov-2026): moving shops — or a team member with his code and shops — from one referral code / dealer team to another. enabled: off = no new move request can be raised and no waiting request can be approved (waiting ones stay as they are). requireConsents: on = the signed consent letters (each shop owner, the old dealer, the new dealer; for a member move the member too) must be uploaded before approval; off = the letters are optional. A different admin than the one who raised it always approves; commission already earned stays where it was earned.",
    schema: z.object({ enabled: z.boolean(), requireConsents: z.boolean() }),
    defaults: { enabled: true, requireConsents: true },
  },
  dealerApplication: {
    description:
      "Becoming a dealer / franchisee (owner, 27-Nov-2026): requireLiveShop — only an account with its own live (approved) GoKesari shop may submit a dealer application or a free franchisee request; without one he is sent to register his shop first. Free franchisee requests from a live shop wait for an admin's approval (Admin → Dealers → Pending approval), who then issues the dealer code.",
    schema: z.object({ requireLiveShop: z.boolean() }),
    defaults: { requireLiveShop: true },
  },
  superFranchisee: {
    description:
      "Super franchisee (owner, 27-Nov-2026; docs/super-franchisee/). Only an admin makes a dealer a super franchisee (Admin → Dealers → the dealer) and assigns or moves other dealers (free or paid franchisees) into his team; a dealer is in at most one team. GoKesari pays the super franchisee EXTRA — nothing is taken from the franchisee's share — on his own team only: feeShareBp of every fee paid in his team (a team dealer's shop registration fee before GST after coupons, and a team dealer's own joining or franchise fee before GST), earned when the fee is paid and reversed if it is refunded; and orderShareBp of GoKesari's order commission on his team's activated shops, every month at the month close (net of refunds). A super franchisee may have his own rates (Admin → the dealer); empty = these. 0 switches that part off. Off: nothing is earned; an admin can still set up super franchisees and their teams.",
    schema: z.object({
      enabled: z.boolean(),
      feeShareBp: int(0, 10_000),
      orderShareBp: int(0, 10_000),
    }),
    defaults: { enabled: false, feeShareBp: 300, orderShareBp: 200 },
  },
  dealerTieredCommission: {
    description:
      "TIERED dealer commission (docs/dealer-programme/TIERED_COMMISSION.md), for dealers an admin moved to TIERED (Admin → Dealers → Commission). A network has at most 3 levels: main dealer → team lead → agent. On every paid shop registration (% of the fee actually paid, before GST, after coupons): directBp to whoever signed the shop (moved by the dealer's rating, as today), leadOverrideBp to the agent's team lead, mainOverrideBp to the main dealer — a missing level is not paid and nobody earns twice on a shop. With tradingOrders 0 (owner, 5 Nov 2026) everything — the whole direct part and every override — is earned when the shop pays and is activated, and paid with that month's payout. With tradingOrders above 0, firstPartBp of the direct part is earned at ACTIVATED; the rest of it, and the overrides, at TRADING: tradingOrders delivered orders within tradingDays of activation, or it lapses. Renewal (renewalEnabled): when a shop that is still active pays its renewal, renewalBp of it (before GST) to whoever signed it, renewalLeadBp to the agent's team lead and renewalMainBp to the main dealer (a missing level is not paid) — for renewals paid within renewalYears of the shop's activation. Promotion: an agent with promotionMinShops activated shops and at least promotionMinAgents active agents he recruited who have accepted the agent agreement can be made a team lead (an admin may override with a reason); his former lead earns developmentBp on the new team's shops for developmentMonths — for each calendar month in which the new team (the lead and his agents) activates at least developmentMinShopsPerMonth shops (0 = no minimum); a month below it pays no development bonus. Monthly target bonuses (targetBonusesEnabled), counted afresh every calendar month: targets lists { role, minShops, bonusPaise, bonusBp } — an agent counts the shops he signed, a team lead his team's (his own and his agents'), the main dealer the whole network; the highest target reached in the month is paid: bonusPaise plus bonusBp of the direct and override commission the person earned in that month. Everyone accepts the agent agreement before earning; no joining fees and no payment for recruiting. Off: no dealer can be moved to TIERED, and TIERED dealers earn under the standard model. Defaults per dealer can be set on the dealer.",
    schema: z
      .object({
        enabled: z.boolean(),
        directBp: int(0, 10_000),
        leadOverrideBp: int(0, 10_000),
        mainOverrideBp: int(0, 10_000),
        firstPartBp: int(0, 10_000),
        tradingOrders: int(0, 10_000),
        tradingDays: int(1, 730),
        renewalEnabled: z.boolean(),
        renewalBp: int(0, 10_000),
        renewalLeadBp: int(0, 10_000),
        renewalMainBp: int(0, 10_000),
        renewalYears: int(1, 50),
        promotionMinShops: int(0, 10_000),
        promotionMinAgents: int(0, 1_000),
        developmentBp: int(0, 10_000),
        developmentMonths: int(1, 60),
        developmentMinShopsPerMonth: int(0, 100_000),
        targetBonusesEnabled: z.boolean(),
        // Franchise brief §2.3 (21-Nov-2026): the main dealer's override follows his distance from the signer —
        // one level up (the signer reports to him directly) earns leadOverrideBp (4%), two levels up mainOverrideBp (3%).
        // false: the main dealer always earns mainOverrideBp (the rule before 21-Nov-2026).
        overrideByDistance: z.boolean(),
        targets: z
          .array(
            z.object({
              role: z.enum(["MAIN_DEALER", "TEAM_LEAD", "AGENT"]),
              minShops: int(1, 100_000),
              bonusPaise: int(0, 100_000_000).default(0),
              // Owner, 5 Nov 2026: a % of the month's direct and override commission (1000 = 10%).
              bonusBp: int(0, 10_000).default(0),
            }),
          )
          .max(30),
      })
      .refine((v) => v.directBp + v.leadOverrideBp + v.mainOverrideBp <= 10_000, { message: "Direct and overrides together cannot pass 100% of the fee.", path: ["directBp"] })
      .refine((v) => v.renewalBp + v.renewalLeadBp + v.renewalMainBp <= 10_000, { message: "The renewal shares together cannot pass 100% of the renewal fee.", path: ["renewalBp"] }),
    // Owner, 5 Nov 2026: 20% / 4% / 2%; owner, 20 Nov 2026 (DT-23): the main dealer's share is 3% — so
    // 20% / 4% / 3% (at most 27% a shop, 28% with a development bonus), all of it earned
    // when the shop pays and is activated (no TRADING wait) and paid on the 5th of the next month; the former
    // lead's 1% for 6 months only in a month the new team activates 100 shops.
    // Owner, 5 Nov 2026 (later): renewal 10% / 2% / 1% for 3 years from activation; promotion at 50 shops with
    // 3 ready agents of his own; a monthly target of 50 shops for every role, paid 10% of that month's commission.
    defaults: {
      enabled: false,
      directBp: 2000,
      leadOverrideBp: 400,
      mainOverrideBp: 300,
      firstPartBp: 10_000,
      tradingOrders: 0,
      tradingDays: 90,
      renewalEnabled: true,
      renewalBp: 1000,
      renewalLeadBp: 200,
      renewalMainBp: 100,
      renewalYears: 3,
      promotionMinShops: 50,
      promotionMinAgents: 3,
      developmentBp: 100,
      developmentMonths: 6,
      developmentMinShopsPerMonth: 100,
      targetBonusesEnabled: true,
      // Owner, 21-Nov-2026: the dealer earns 4% when the signer reports to him directly (a team lead, or an
      // agent placed straight under him) and 3% two levels up. false = 3% on every member's shop.
      overrideByDistance: true,
      targets: [
        { role: "AGENT", minShops: 50, bonusPaise: 0, bonusBp: 1000 },
        { role: "TEAM_LEAD", minShops: 50, bonusPaise: 0, bonusBp: 1000 },
        { role: "MAIN_DEALER", minShops: 50, bonusPaise: 0, bonusBp: 1000 },
      ],
    },
  },
  territoryDealer: {
    description:
      "RETIRED 21-Nov-2026 (owner: a territory and a franchise are the same thing): territories are sold and paid only as franchise zones (Admin → Franchise; recurring share franchise.recurringBaseBp). This rule stays off and cannot be switched on from Admin → Settings. Former description: Territory dealers (docs/dealer-programme/TERRITORY_DEALER.md; owner, 20 Nov 2026). An admin gives a TIERED dealer an exclusive territory — a set of pincodes no other territory may hold — for a yearly fee (GST included), paid online by the dealer or recorded by an admin; each fee paid extends the territory by termMonths. He keeps his team's TIERED registration commission and also earns a share of GoKesari's commission on every order delivered by a shop in his territory while it is paid up (net of refunds): baseShareBp at a performance rating of 5, + stepBp per rating point, at most maxShareBp. The rating, worked out every day, is 5 plus up to 5 points: (1 − productWeight) of them from shop onboarding (the dealer's own rating above 5) and productWeightBp of them from product-upload support (the share of approved shops in the territory with at least liveMinProducts active products). A day's orders use that day's rating. The share is worked out per order and paid with the month's dealer payout on the payout day; a refund recorded later is taken back at a later close. An unpaid territory keeps its pincodes for graceDays, then releases them. Off: no territory can be given or paid, and no order income is worked out.",
    schema: z
      .object({
        enabled: z.boolean(),
        baseShareBp: int(0, 10_000),
        stepBp: int(0, 2_000),
        maxShareBp: int(0, 10_000),
        productWeightBp: int(0, 10_000),
        liveMinProducts: int(1, 10_000),
        termMonths: int(1, 60),
        graceDays: int(0, 365),
      })
      .refine((v) => v.maxShareBp >= v.baseShareBp, { message: "The most a territory dealer can earn must not be below the base share.", path: ["maxShareBp"] }),
    // Owner, 20 Nov 2026: 20% of GoKesari's 2% order commission, up to 25% by performance (onboarding and
    // product-upload support); yearly fee; defaults confirmed the same day.
    defaults: { enabled: false, baseShareBp: 2000, stepBp: 100, maxShareBp: 2500, productWeightBp: 5000, liveMinProducts: 10, termMonths: 12, graceDays: 30 },
  },
  health: {
    description:
      "GoKesari Health (docs/health/; owner brief 20 Nov 2026). Built on consultant appointments (consultBooking must be on too): patients keep one lifelong health record for themselves and their family; verified doctors issue e-prescriptions (PDF e-mailed, printed on their letterhead); patients forward prescriptions to medical stores for pickup or delivery; home-care providers (nurse, physiotherapist, massage therapist, attendant …) take home visits with OTP check-in / check-out; medical equipment stores rent equipment with a deposit; doctors, providers and stores can buy Prime listing plans (prices in Admin → Health → Prime plans, never in code). storeResponseMinutes: how long a medical store has to reply to a forwarded prescription. rxValidityDays: how long a prescription can be used at a store. rxCommissionBp / rentalCommissionBp: GoKesari's commission on store orders and rentals (default 2%), taken from the store's weekly payout. reminderHours: appointment reminders (the consultant rule's reminders are used). rentalDueReminderDays: reminder before a rental is due back. primeGraceDays: after a Prime plan ends, bookings already made stay valid; the profile drops to Free after the grace days. primeGstBp: GST on Prime plans (18%). payPerBooking: no subscription, a fee per new-patient booking billed to the provider's payout (feePerBookingPaise). videoProvider / telephonyProvider / printProvider: 'jitsi' / 'mock' / 'browser' until accounts are configured. breakGlassEnabled: admins may open a clinical record in an emergency with a reason (logged, patient told). freeListingManualApproval: a doctor on the Free listing gets booking requests the clinic confirms; Prime turns on instant booking. primeForAll (launch mode, on): every verified clinic, care provider and equipment store gets the Prime plan's features (instant booking, analytics …) without buying a plan; Prime plans are not sold; no Prime boost or label in search (everyone is equal); the standard registration fee and 2% commission apply. Off: My Health and the health screens say 'coming soon'; prescriptions already issued can still be opened and verified. Prescribing safeguards: remoteFreeTextMedicines — by video or phone, a medicine typed by hand is matched to the drug master by name; one that matches nothing is REFUSE (cannot be prescribed remotely) or WARN (the doctor confirms). Schedule X and NDPS medicines are never prescribed by video or phone. onlineSaleFreeText: a medicine typed by hand (not from the drug master) may be ordered online from a store (decision H-43). onlineSaleOnlyReviewed: only drug-master medicines a pharmacist has marked reviewed (and OTC medicines) may be ordered online. requireRegistryCheck: a doctor can issue prescriptions only after staff record a check of the medical registration against the NMC / State Medical Council register (Admin → Health → Doctors).",
    schema: z.object({
      enabled: z.boolean(),
      storeResponseMinutes: int(2, 240),
      rxValidityDays: int(1, 365),
      rxCommissionBp: int(0, 5000),
      rentalCommissionBp: int(0, 5000),
      careCommissionBp: int(0, 5000),
      rentalDueReminderDays: int(0, 14),
      primeGraceDays: int(0, 60),
      primeGstBp: int(0, 2800),
      primeTermDiscountBp: z.object({ QUARTERLY: int(0, 5000), YEARLY: int(0, 5000) }),
      payPerBooking: z.boolean(),
      feePerBookingPaise: int(0, 100_000_00),
      maxDocumentBytes: int(100_000, 20_000_000),
      shareLinkHours: int(1, 720),
      videoProvider: z.enum(["jitsi", "external"]),
      telephonyProvider: z.enum(["mock", "exotel", "knowlarity"]),
      printProvider: z.enum(["browser", "printnode", "qz"]),
      breakGlassEnabled: z.boolean(),
      freeListingManualApproval: z.boolean(),
      primeForAll: z.boolean(),
      careOtpMaxAttempts: int(1, 20),
      familyLinkCodeMinutes: int(2, 60),
      remoteFreeTextMedicines: z.enum(["REFUSE", "WARN"]),
      onlineSaleFreeText: z.boolean(),
      onlineSaleOnlyReviewed: z.boolean(),
      requireRegistryCheck: z.boolean(),
    }),
    // Owner brief 20-Nov-2026: store timeout 15 minutes, 2% commission, Prime GST 18%, everything admin-editable.
    defaults: {
      enabled: false,
      storeResponseMinutes: 15,
      rxValidityDays: 30,
      rxCommissionBp: 200,
      rentalCommissionBp: 200,
      careCommissionBp: 200,
      rentalDueReminderDays: 2,
      primeGraceDays: 7,
      primeGstBp: 1800,
      primeTermDiscountBp: { QUARTERLY: 1000, YEARLY: 1700 },
      payPerBooking: false,
      feePerBookingPaise: 5000,
      maxDocumentBytes: 10_000_000,
      shareLinkHours: 72,
      videoProvider: "jitsi",
      telephonyProvider: "mock",
      printProvider: "browser",
      breakGlassEnabled: true,
      freeListingManualApproval: true,
      // Owner decision 20-Nov-2026 13.20 IST: launch with every Prime feature for every verified provider — no Prime
      // plan is sold; providers pay GoKesari's standard registration fee (₹999 slab) and 2% on order value.
      primeForAll: true,
      careOtpMaxAttempts: 5,
      familyLinkCodeMinutes: 10,
      // Telemedicine Practice Guidelines 2020: a remote prescription is checked against the drug master's lists,
      // so a hand-typed medicine that matches nothing is refused by video / phone (WARN restores the old warning).
      remoteFreeTextMedicines: "REFUSE",
      // H-43 (owner, 20-Nov-2026): hand-typed medicines may be ordered online; switch off to send them to the counter.
      onlineSaleFreeText: true,
      // Off until the pharmacist review of the drug master is done; on = only reviewed (or OTC) medicines sell online.
      onlineSaleOnlyReviewed: false,
      // Off until staff have checked every live doctor; on = prescribing needs a recorded register check.
      requireRegistryCheck: false,
    },
  },
  consultBooking: {
    description:
      "Consultant appointments (docs/consult-booking-2026-11; owner brief, 20 Nov 2026). Shops that are professional practices or firms (doctors, advocates, CAs, IT consultants, salons, home-service experts …) publish a booking profile with their team, services, weekly hours and cancellation policy; customers find them (\"Find a Consultant\", nearby first) and book a time — one-to-one, a team appointment or a place in a group session — paying online (the fee or an advance), at the visit, or nothing for a free service. A time is held for holdMinutes while the customer pays; a failed or abandoned payment frees it. GoKesari's commission is the category's rate, else defaultCommissionBp (2%), taken from the firm's next payout (online money is paid out with it). Reminders go reminderHours before each appointment. completionOtpModes: the modes whose completion needs the customer's code (as with delivery). Off: no consultant pages, no new bookings; existing bookings can still be viewed, cancelled and refunded.",
    schema: z.object({
      enabled: z.boolean(),
      holdMinutes: int(2, 60),
      defaultCommissionBp: int(0, 5000),
      reminderHours: z.array(int(1, 168)).max(4),
      completionOtpModes: z.array(z.enum(["IN_PERSON", "VIDEO", "PHONE", "HOME_VISIT"])),
      otpMaxAttempts: int(1, 20),
      maxFileBytes: int(100_000, 20_000_000),
      maxFilesPerBooking: int(0, 20),
      nearbyRadiusKm: int(1, 100),
      autoVerifyWithoutDocs: z.boolean(),
    }),
    // Owner brief 20-Nov-2026: 10-minute hold, flat 2% commission by default, reminders 24 h and 1 h before.
    defaults: {
      enabled: false,
      holdMinutes: 10,
      defaultCommissionBp: 200,
      reminderHours: [24, 1],
      completionOtpModes: ["IN_PERSON", "HOME_VISIT"],
      otpMaxAttempts: 5,
      maxFileBytes: 5_000_000,
      maxFilesPerBooking: 5,
      nearbyRadiusKm: 25,
      autoVerifyWithoutDocs: true,
    },
  },
  commissionReportTds: {
    description:
      "TDS shown in Admin → Dealers → Commission earnings report and its CSV (owner, 09-Dec-2026): each dealer's total earned (as dealer + as super dealer) less this rate = net payable. Display only: the TDS actually deducted from a payout still comes from dealerPayoutTds and Admin → TDS on commission.",
    schema: z.object({ rateBp: int(0, 5000) }),
    // Owner, 09-Dec-2026: 20%.
    defaults: { rateBp: 2000 },
  },
  dealerPayoutTds: {
    description:
      "Income-tax TDS on dealer and team-member commission payouts (every model). Off until the CA confirms. On: each payout is taxed by the dated rows in Admin → TDS on commission (payee type, PAN status, rate, annual threshold, CATCH_UP or EXCESS_ONLY, the section, the CA's confirmation), summed per PAN over the financial year (April–March), with a payee's lower / nil certificate where one applies. A payout taxed under a row the CA has not confirmed is blocked until an admin overrides it with a reason. The statement shows gross, TDS and net; the bank transfer is the net. rateBp and annualThresholdPaise are the starting values the first rows were seeded with (no longer read).",
    schema: z.object({ enabled: z.boolean(), rateBp: int(0, 5000), annualThresholdPaise: int(0, 1_000_000_000) }),
    // Starting values (owner brief, 2 Nov 2026): 2% above ₹20,000 a year — to be confirmed by the CA.
    defaults: { enabled: false, rateBp: 200, annualThresholdPaise: 2_000_000 },
  },
  dealerPayouts: {
    description:
      "Dealer commission payouts (gap report Part C), every model: one payout per PAN per month — a person who earns in two roles is paid once. Every payee — dealer, franchise owner and team member — is paid only with a PAN and a verified bank account (and, TIERED, the agent agreement) while enforcePayeeChecks is on (the default); otherwise the month's amount is held and carried to the next month, and with reminderEnabled the payee is told at the month's close (app and e-mail) what is missing. A payout is paid only once a second admin has approved it. Team members are checked even with enforcePayeeChecks off. A net below minPayoutPaise is carried forward too (0 = no minimum, as before).",
    schema: z.object({ enforcePayeeChecks: z.boolean(), minPayoutPaise: int(0, 10_000_000), reminderEnabled: z.boolean() }),
    // Checks on for every payee (23-Nov-2026; migration 0185 sets the stored value too).
    // Owner to set the minimum (₹100 suggested, as riders).
    defaults: { enforcePayeeChecks: true, minPayoutPaise: 0, reminderEnabled: true },
  },
  dealerAutoPayout: {
    description:
      "Automatic bank transfer of dealer commission payouts (gap report C4) through the shop payout providers. Off: an admin pays by hand and records the bank reference, as today. On: a drafted payout is approved by an admin other than the one who drafted it (the monthly job counts as the drafter), then sent to provider (SANDBOX never on gokesari.com; RAZORPAYX or CASHFREE with their payout keys) by mode; the signed webhook brings the UTR and marks it paid. A failure is retried maxRetries times, retryBackoffMinutes × attempt apart, then flagged for finance (retry, pay by hand, or cancel). bankFile: approved payouts can always be downloaded as a bank upload file.",
    schema: z.object({
      enabled: z.boolean(),
      provider: z.enum(["SANDBOX", "RAZORPAYX", "CASHFREE"]),
      mode: z.enum(["IMPS", "NEFT"]),
      maxRetries: int(0, 10),
      retryBackoffMinutes: int(1, 1440),
      sandboxAutoWebhook: z.boolean(),
    }),
    defaults: { enabled: false, provider: "SANDBOX", mode: "IMPS", maxRetries: 3, retryBackoffMinutes: 60, sandboxAutoWebhook: true },
  },
  dealerBankRun: {
    description:
      "Dealer commission paid from GoKesari's own SBI account by a payment file (owner, 20-Dec-2026; docs/dealer-sbi-payout-2026-12; Admin → Dealers → Commission → Pay through SBI). On: the month is closed on closeDay (the 1st) instead of the payout day; the payout day stays the day dealers are paid (the 5th). The commission report is e-mailed to notifyEmails after the close, with reminders from two days before the payout day until every payout is settled. An admin approves the payouts and makes the payment file; SBI's authoriser releases it at the bank; the bank's result file (or each UTR by hand) marks the payouts paid. Use it with dealerAutoPayout off. fileFormat / delimiter / headerRow / columns: the layout SBI gives for its file upload — fields srNo, payeeName, accountNumber, ifsc, amount, paymentType, payDate, debitAccount, reference, narration, blank, each with its heading. sameBankType / otherBankType: what paymentType prints for an SBI account and for any other bank. separateSbiFile: SBI accounts and other banks in two files. secondApprover: the administrator who approved a payout cannot be the one who puts it in the payment file.",
    schema: z.object({
      enabled: z.boolean(),
      closeDay: int(1, 28),
      secondApprover: z.boolean(),
      notifyEmails: z.array(z.string().email()).max(10),
      debitAccountNumber: z.string().trim().regex(/^\d{0,20}$/),
      fileFormat: z.enum(["XLSX", "CSV", "TXT"]),
      delimiter: z.enum([",", "|", "#", ";", "~", "\t"]),
      headerRow: z.boolean(),
      separateSbiFile: z.boolean(),
      sameBankType: z.string().trim().max(20),
      otherBankType: z.string().trim().max(20),
      columns: z
        .array(z.object({ field: z.enum(["srNo", "payeeName", "accountNumber", "ifsc", "amount", "paymentType", "payDate", "debitAccount", "reference", "narration", "blank"]), heading: z.string().trim().max(60) }))
        .min(3)
        .max(30),
    }),
    defaults: {
      enabled: false,
      closeDay: 1,
      secondApprover: true,
      notifyEmails: ["ceo@gokesari.com"],
      debitAccountNumber: "",
      fileFormat: "XLSX",
      delimiter: ",",
      headerRow: true,
      separateSbiFile: false,
      sameBankType: "SBI",
      otherBankType: "NEFT",
      // A readable general layout until SBI gives its own template.
      columns: [
        { field: "srNo", heading: "Sr No" },
        { field: "payeeName", heading: "Beneficiary Name" },
        { field: "accountNumber", heading: "Beneficiary Account No" },
        { field: "ifsc", heading: "IFSC" },
        { field: "amount", heading: "Amount" },
        { field: "paymentType", heading: "Payment Type" },
        { field: "payDate", heading: "Payment Date" },
        { field: "reference", heading: "Reference" },
        { field: "narration", heading: "Narration" },
      ],
    },
  },
  shopReferrals: {
    description:
      "Shop-refers-shop rewards (not the same as shopReferral, the operator-issued codes a shop needs to register; docs/dealer-programme/TIERED_COMMISSION.md, Part B), like the customer referral reward. On: every approved shop has its own code (SHOP…) and link (/r/CODE) on its manage page. A registering shop enters one code — a dealer code or a shop code, never both; the first code entered is locked. The referred shop gets referredDiscountBp off its registration fee (referredMode DISCOUNT) or referredCreditPaise of promotional wallet credit (WALLET_CREDIT). The referring shop gets referrerCreditPaise of promotional wallet credit (referrerMode WALLET_CREDIT) or referrerExtensionMonths more membership (MEMBERSHIP_EXTENSION), once the referred shop is approved and its first order is delivered. Promotional credit pays GoKesari commission and delivery charges only; it is never paid out to a bank. No reward when the two shops share a PAN, GSTIN, mobile, bank account or owner, or the new shop looks like a branch or a duplicate; at most maxRewardsPerYear rewards per referring shop in 12 months. An admin can reverse a reward (Admin → Shop referrals).",
    schema: z.object({
      enabled: z.boolean(),
      referredMode: z.enum(["DISCOUNT", "WALLET_CREDIT"]),
      referredDiscountBp: int(0, 10_000),
      referredCreditPaise: int(0, 10_000_000),
      referrerMode: z.enum(["WALLET_CREDIT", "MEMBERSHIP_EXTENSION"]),
      referrerCreditPaise: int(0, 10_000_000),
      referrerExtensionMonths: int(1, 24),
      maxRewardsPerYear: int(1, 1000),
    }),
    defaults: {
      enabled: false,
      referredMode: "DISCOUNT",
      referredDiscountBp: 1000,
      referredCreditPaise: 10_000,
      referrerMode: "WALLET_CREDIT",
      referrerCreditPaise: 20_000,
      referrerExtensionMonths: 1,
      maxRewardsPerYear: 20,
    },
  },
  dealerPerformanceScore: {
    description:
      "Dealer performance score (docs/dealer-programme, GKS-AN-001) — for analysis and ranking only; the onboarding rating drives commission. Weights in % (they must add up to 100): activatedShops — shops that went live, against the best dealer in the same district; registrationQuality — registrations not rejected, not duplicates and not reversed; activity30 — live shops with an order in the last 30 days; costPerActivatedShop — commission per live shop, cheapest in the district scores highest; coverage — areas of the dealer's territory with at least one of its shops (not a duplicate or rejected one). Shown in Admin → Dealers → Analytics.",
    schema: z
      .object({
        activatedShops: int(0, 100),
        registrationQuality: int(0, 100),
        activity30: int(0, 100),
        costPerActivatedShop: int(0, 100),
        coverage: int(0, 100),
      })
      .refine((w) => w.activatedShops + w.registrationQuality + w.activity30 + w.costPerActivatedShop + w.coverage === 100, { message: "The weights must add up to 100." }),
    defaults: { activatedShops: 35, registrationQuality: 20, activity30: 20, costPerActivatedShop: 15, coverage: 10 },
  },
  pujaSamagri: {
    description:
      "Puja Samagri & Temple Supplies (docs/puja-samagri-2026-11). edibleNeedsFssai: a shop that lists an edible catalogue line (prasad and dry items, the edible kits and bulk lines) must hold an FSSAI licence — on: FSSAI is added to that shop's required documents (shop_sells_food); off: puja shops never need FSSAI for those lines. seedDefaultStock: the stock each product gets when a shop takes the puja catalogue (the brief: 100). The shop type itself is switched on or off in Admin → Shop types / Puja Samagri → Configuration.",
    schema: z.object({ edibleNeedsFssai: z.boolean(), seedDefaultStock: int(0, 100000) }),
    defaults: { edibleNeedsFssai: true, seedDefaultStock: 100 },
  },
  starterShelf: {
    description:
      "Starter shelf for a new shop (onboarding Phase B): after it chooses its categories, the registration offers up to size products from those categories — the ones most other shops stock — already ticked, priced at their MRP and with defaultStock units, for the owner to adjust and publish in one go. Off: the products step only links to Excel upload and adding one by one.",
    schema: z.object({ enabled: z.boolean(), size: int(1, 200), defaultStock: int(0, 100000) }),
    // Owner, 05-Nov-2026 (D2): 100 products, shown with stock 100; the owner edits his own quantity.
    defaults: { enabled: true, size: 100, defaultStock: 100 },
  },
  registrationFeeByTurnover: {
    description:
      "One-time shop registration fee on Add my shop (/shop/register), by the annual turnover the owner declares, in slabs (src/lib/registration-fee.ts): slabs is a list of { upToRupees, feePaise } — turnover up to a slab's upToRupees pays its feePaise; the last slab has upToRupees null and covers everything above. An admin adds or removes slabs (up to 20) in Admin → Registration fees → Fee by turnover. Fees are before GST (added at the PLATFORM_FEE_GST rate). enabled: off (the default since 28-Nov-2026) → the flat registration fee schedule (Admin → Registration fee, ₹999 + GST) applies instead. enabled is switched only with the four-eye Turnover slabs button in Admin → Registration fees (an admin or operator asks, a different admin or operator approves); saving the slabs here never changes it. Each shop keeps the fee it registered with; a change here never alters it. A value saved in the older three-slab form (slab1UpToRupees … slab3FeePaise) is read as the same three slabs.",
    schema: z.preprocess(
      upgradeLegacyTurnoverRule,
      z
        .object({
          enabled: z.boolean(),
          slabs: z
            .array(z.object({ upToRupees: int(1, 1_000_000_000_000).nullable(), feePaise: int(0, 100_000_000) }))
            .min(1)
            .max(MAX_TURNOVER_SLABS),
        })
        .superRefine((v, ctx) => {
          const problem = turnoverSlabsProblem(v.slabs);
          if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["slabs"] });
        }),
    ),
    // Owner, 28 Oct 2026: up to ₹2 crore, up to ₹10 crore, above ₹10 crore. The fees are starting values; the admin
    // sets them, and adds slabs, in Admin → Registration fees.
    // Owner, 28-Nov-2026: "Remove turnover slab itself and create a button to switch it on or off by admin / operator
    // with four-eye principle for later enablement" and "fee should be flat 999 as default fee" — off by default (the
    // flat fee, ₹999 from migration 0230); the slabs are kept for when it is switched on again
    // (src/server/services/turnover-fee-switch.ts).
    defaults: {
      enabled: false,
      slabs: DEFAULT_TURNOVER_SLABS,
    },
  },
  shopProductMedia: {
    description:
      "Shop product photos and descriptions (Module 1): photos per shop listing, upload size, the three WebP sizes made from every photo, description lengths, and bulk ZIP/CSV limits. The first photo of a listing is its main photo; a listing with none shows the master product's photos.",
    schema: z.object({
      maxPhotos: int(1, 10),
      maxUploadBytes: int(100_000, 20_000_000),
      minDimensionPx: int(50, 2000),
      maxInputPixels: int(1_000_000, 200_000_000),
      thumbPx: int(64, 800),
      mediumPx: int(200, 2000),
      largePx: int(400, 4000),
      webpQuality: int(40, 100),
      shortDescriptionMax: int(20, 500),
      longDescriptionMax: int(100, 20_000),
      zipMaxBytes: int(1_000_000, 500_000_000),
      zipMaxFiles: int(1, 5000),
      csvMaxRows: int(1, 50_000),
    }),
    defaults: {
      maxPhotos: 5,
      maxUploadBytes: 5 * 1024 * 1024,
      minDimensionPx: 100,
      maxInputPixels: 50_000_000,
      thumbPx: 200,
      mediumPx: 600,
      largePx: 1200,
      webpQuality: 80,
      shortDescriptionMax: 160,
      longDescriptionMax: 4000,
      zipMaxBytes: 50 * 1024 * 1024,
      zipMaxFiles: 500,
      csvMaxRows: 5000,
    },
  },
  uploads: {
    description:
      "File upload limits: spreadsheet size and rows (product, price and voucher sheets) and seller document size, in bytes.",
    schema: z.object({
      spreadsheetMaxBytes: int(100_000, 50_000_000),
      spreadsheetMaxRows: int(10, 100_000),
      sellerDocumentMaxBytes: int(100_000, 50_000_000),
    }),
    defaults: { spreadsheetMaxBytes: 2 * 1024 * 1024, spreadsheetMaxRows: 5_000, sellerDocumentMaxBytes: 5_000_000 },
  },
  productImport: {
    description:
      "Bulk product upload (docs/product-import-2026-10): a shop owner, operator or admin uploads an Amazon Seller Central inventory template, the GoKesari simple template or a CSV to create or update a shop's products and set its stock. maxFileBytes / maxRows bound one file; rows are written batchSize at a time, each batch in its own transaction; product images are downloaded after the import (imageMaxBytes each, imageTimeoutMs per download, at most maxImagesPerRow per row); uploaded files and staged rows are deleted retentionDays after the upload. With enabled off the Bulk Upload screens and API refuse new uploads.",
    schema: z.object({
      enabled: z.boolean(),
      maxFileBytes: int(100_000, 50_000_000),
      maxRows: int(1, 50_000),
      batchSize: int(10, 1000),
      retentionDays: int(1, 3650),
      imageMaxBytes: int(100_000, 20_000_000),
      imageTimeoutMs: int(1000, 120_000),
      maxImagesPerRow: int(0, 20),
    }),
    defaults: {
      enabled: true,
      maxFileBytes: 10 * 1024 * 1024,
      maxRows: 5_000,
      batchSize: 200,
      retentionDays: 90,
      imageMaxBytes: 5 * 1024 * 1024,
      imageTimeoutMs: 15_000,
      maxImagesPerRow: 9,
    },
  },
  opsExceptions: {
    description:
      "Operations exceptions queue: minutes / hours before an order is flagged (and when it becomes critical) at each stage. A dispute becomes critical after the settlement hold; the delivery-code lockout follows deliveryOtp.",
    schema: z.object({
      shopAcceptExpress: int(1, 240),
      shopAcceptOther: int(1, 240),
      shopAcceptCritical: int(1, 1440),
      shopAcceptSubscriptionHours: int(1, 72),
      shopAcceptSubscriptionCriticalHours: int(1, 72),
      prepGraceAfterPrepTime: int(0, 240),
      substitutionWait: int(1, 240),
      noRiderWarning: int(1, 240),
      noRiderCritical: int(1, 480),
      selfDeliveryReady: int(1, 480),
      riderPickupWait: int(1, 240),
      riderStaleLocation: int(1, 120),
      dropNotStarted: int(1, 240),
      outForDeliveryGrace: int(0, 240),
      failedDecisionGrace: int(0, 240),
      returnLegFallback: int(1, 240),
      returnedDecision: int(1, 1440),
      disputeWarningHours: int(1, 720),
      dispatchSweepIntervalSeconds: int(10, 3600),
      legSpeedKmh: int(5, 80),
    }),
    defaults: {
      shopAcceptExpress: 5,
      shopAcceptOther: 10,
      shopAcceptCritical: 30,
      shopAcceptSubscriptionHours: 4,
      shopAcceptSubscriptionCriticalHours: 8,
      prepGraceAfterPrepTime: 10,
      substitutionWait: 10,
      noRiderWarning: 5,
      noRiderCritical: 10,
      selfDeliveryReady: 30,
      riderPickupWait: 20,
      riderStaleLocation: 5,
      dropNotStarted: 10,
      outForDeliveryGrace: 10,
      failedDecisionGrace: 15,
      returnLegFallback: 15,
      returnedDecision: 60,
      disputeWarningHours: 24,
      dispatchSweepIntervalSeconds: 60,
      legSpeedKmh: 20,
    },
  },
  riskRules: {
    description:
      "Fraud / risk flags (GS-068): the counts, windows and amounts at which each rule raises a flag. Flags never act on their own except a HIGH flag pausing cash on delivery.",
    schema: z.object({
      codRefusals: z.object({ count: int(1, 100), days: int(1, 365) }),
      highRefundRate: z.object({ count: int(1, 100), days: int(1, 365), minPercent: int(1, 100) }),
      repeatedDisputes: z.object({ count: int(1, 100), days: int(1, 365) }),
      topupFailures: z.object({ count: int(1, 100), hours: int(1, 720) }),
      sharedPhone: z.object({ accounts: int(2, 100) }),
      highValueOutlier: z.object({
        recentDays: int(1, 90),
        minPaise: int(0, 100_000_000),
        multiple: int(2, 100),
        baselineDays: int(1, 365),
        minPriorOrders: int(1, 100),
        newCustomerPaise: int(0, 1_000_000_000),
      }),
      otpOverrides: z.object({ count: int(1, 100), days: int(1, 365) }),
      otpLockouts: z.object({ count: int(1, 100), days: int(1, 365) }),
      failedDeliveries: z.object({ count: int(1, 100), days: int(1, 365) }),
      codCashOverdueDays: int(1, 90),
      highRejection: z.object({ minOrders: int(1, 1000), percent: int(1, 100), days: int(1, 365) }),
      referralAbuse: z.object({ count: int(1, 100), rejected: int(1, 100), days: int(1, 365) }),
    }),
    defaults: {
      codRefusals: { count: 2, days: 90 },
      highRefundRate: { count: 3, days: 30, minPercent: 50 },
      repeatedDisputes: { count: 2, days: 30 },
      topupFailures: { count: 5, hours: 24 },
      sharedPhone: { accounts: 2 },
      highValueOutlier: { recentDays: 7, minPaise: 200_000, multiple: 5, baselineDays: 90, minPriorOrders: 3, newCustomerPaise: 1_000_000 },
      otpOverrides: { count: 3, days: 30 },
      otpLockouts: { count: 2, days: 30 },
      failedDeliveries: { count: 3, days: 7 },
      codCashOverdueDays: 7,
      highRejection: { minOrders: 10, percent: 30, days: 30 },
      referralAbuse: { count: 3, rejected: 1, days: 30 },
    },
  },
  tracking: {
    description:
      "Live delivery tracking (event layer). Once the rider starts the drop, the rider's phone sends its location every riderPingSeconds and the customer's open tracking map refreshes every buyerPollSeconds. Location is shown only to the order's customer, its shop and support, and is no longer accepted or shown once the order is delivered or cancelled.",
    schema: z.object({
      riderPingSeconds: int(5, 60),
      buyerPollSeconds: int(5, 60),
    }),
    defaults: { riderPingSeconds: 5, buyerPollSeconds: 5 },
  },
  /* -------------------------------- docs/four-features-2026-10 (all off by default) */
  fulfilmentOptions: {
    description:
      "Fulfilment options. When enabled, a shop marking an order ready chooses customer pickup (completed with a pickup code the customer shows), its own delivery person (the existing delivery-code completion) or a GoKesari delivery partner (the existing rider dispatch), with a date and time slot. Slots are slotMinutes long between firstSlotHour and lastSlotHour (IST), up to maxDaysAhead days ahead. A GoKesari delivery scheduled later starts its rider search gokesariLeadMinutes before the slot. With refundDeliveryFeeOnPickup, choosing pickup gives the customer their delivery fee back once (to the wallet; a cash order is charged that much less).",
    schema: z
      .object({
        enabled: z.boolean(),
        slotMinutes: z.union([z.literal(30), z.literal(60), z.literal(120)]),
        firstSlotHour: int(0, 23),
        lastSlotHour: int(1, 24),
        maxDaysAhead: int(0, 30),
        gokesariLeadMinutes: int(0, 240),
        refundDeliveryFeeOnPickup: z.boolean(),
      })
      .refine((v) => v.lastSlotHour > v.firstSlotHour, {
        message: "The last slot must end after the first one starts.",
        path: ["lastSlotHour"],
      }),
    defaults: { enabled: false, slotMinutes: 60, firstSlotHour: 7, lastSlotHour: 22, maxDaysAhead: 7, gokesariLeadMinutes: 45, refundDeliveryFeeOnPickup: true },
  },
  legalDocuments: {
    description:
      "Mandatory legal documents by shop category. When enabled, a shop that sells food needs an FSSAI licence, a pharmacy a drug licence and a doctor a medical registration (number, expiry or issuing council, and an uploaded copy). Every shop category in a Health doctor group (General & family, Specialists, Women & child, Dental, Eye & ENT, Mind, AYUSH, Animal care) needs the medical registration whatever the lists below say (owner, 22-Nov-2026); medicalRegistrationShopTypes / medicalRegistrationCategorySlugs add more. A new shop cannot be approved until they are submitted; a live shop gets graceDays to upload before it can no longer accept orders. Owners are reminded expiryReminderDays before a licence expires. The shop types and shop-category slugs that need each document are listed here. otherRequirements makes an optional licence (trade licence, legal metrology, fire NOC, seeds / fertiliser / pesticide) mandatory for the shop types or categories it lists; empty, they stay optional.",
    schema: z.object({
      enabled: z.boolean(),
      graceDays: int(0, 90),
      expiryReminderDays: int(1, 120),
      drugLicenceShopTypes: z.array(z.string().max(60)).max(20),
      drugLicenceCategorySlugs: z.array(z.string().max(80)).max(50),
      medicalRegistrationShopTypes: z.array(z.string().max(60)).max(20),
      medicalRegistrationCategorySlugs: z.array(z.string().max(80)).max(50),
      /** On top of the food detection seller verification already uses (food shop types and food aisles). */
      fssaiExtraCategorySlugs: z.array(z.string().max(80)).max(50),
      /**
       * The optional licences (trade licence, legal metrology, fire NOC, seeds / fertiliser /
       * pesticide) made mandatory for some shop types or category slugs. Empty: all optional.
       */
      otherRequirements: z
        .array(
          z.object({
            docType: z.enum(["TRADE_LICENCE", "LEGAL_METROLOGY", "FIRE_NOC", "AGRI_INPUT_LICENCE"]),
            shopTypes: z.array(z.string().max(60)).max(20),
            categorySlugs: z.array(z.string().max(80)).max(50),
          }),
        )
        .max(20),
    }),
    defaults: {
      enabled: false,
      graceDays: 15,
      expiryReminderDays: 30,
      drugLicenceShopTypes: ["PHARMACY"],
      drugLicenceCategorySlugs: ["pharmacy"],
      medicalRegistrationShopTypes: [],
      medicalRegistrationCategorySlugs: ["doctor-clinic"],
      fssaiExtraCategorySlugs: [],
      otherRequirements: [],
    },
  },
  shopMembership: {
    description:
      "Shop membership (D-69). Recording a registration fee or renewal payment extends the shop's membership by periodMonths (from the end of the current one, or from the payment when that has passed). When enabled, a shop whose membership ended more than graceDays ago is not online: customers see it as not taking orders and cannot check out from it, until a renewal is recorded. Shops with no end date (every shop registered before this rule, and shops that never paid a fee) are never affected. reminderDays: the owner's shop page warns this many days before the end. Renewal (0197, docs/shop-membership-renewal-2026-11): a period is added only once its fee is fully paid (part payments wait; a refund or reversal that leaves the fee unpaid takes the period back). renewalFeePaise: the renewal base fee before GST (0 = the shop's own registration base fee, without its coupon; a shop registered before the fee breakdown was kept renews at its registration total). addGst: GST on top at the PLATFORM_FEE_GST rate for REGISTRATION_FEE. renewalCheckoutEnabled (default off): the owner can pay online from renewalWindowDays before the end (switching it off stops new checkouts only). remindersEnabled (default off): in-app and e-mail reminders reminderDays, 7 and 1 day(s) before the end, on the day and when the grace ends. exemptShopTypes / exemptCategorySlugs, and the per-shop exemption (Admin → Shop memberships): never closed for a lapsed membership and not reminded. Switching enabled off closes nobody.",
    schema: z.object({
      enabled: z.boolean(),
      periodMonths: int(1, 60),
      graceDays: int(0, 90),
      reminderDays: int(0, 90),
      /* >>> 0197 shop membership renewal (docs/shop-membership-renewal-2026-11) */
      /** 0: the shop's own registration base fee (without its coupon); more than 0: this base fee for every shop. Before GST. */
      renewalFeePaise: int(0, 100_000_000),
      /** GST added on the renewal fee at the PLATFORM_FEE_GST rate for REGISTRATION_FEE (as on the registration fee). */
      addGst: z.boolean(),
      /** The owner can pay the renewal online (Shop → Registration → Renew now). Off: no new checkout starts. */
      renewalCheckoutEnabled: z.boolean(),
      /** Daily reminders (in-app + e-mail) before and after the end. Off: none are sent. */
      remindersEnabled: z.boolean(),
      /** Renew now opens this many days before the end (and at any time after it). */
      renewalWindowDays: int(0, 365),
      /** Never closed for a lapsed membership and not reminded: these shop types / shop category slugs. */
      exemptShopTypes: z.array(z.string().max(60)).max(50),
      exemptCategorySlugs: z.array(z.string().max(80)).max(100),
      /* <<< 0189 */
    }),
    defaults: {
      enabled: true,
      periodMonths: 12,
      // Owner brief 25-Nov-2026 (registration subscription): 7 days' grace by default (was 15).
      graceDays: 7,
      reminderDays: 30,
      renewalFeePaise: 0,
      addGst: true,
      renewalCheckoutEnabled: false,
      remindersEnabled: false,
      renewalWindowDays: 30,
      exemptShopTypes: [],
      exemptCategorySlugs: [],
    },
  },
  shopRegistrationSubscription: {
    description:
      "Shop registration subscription (owner brief 25-Nov-2026; docs/shop-registration-subscription-2026-11). The registration fee buys 1 year (rule shopMembership: periodMonths, graceDays, renewal checkout and the remindersEnabled switch). Reminders go out once a day from reminderHourIst (IST): to shops whose registration fee is not paid on unpaidReminderDays after registration, then every unpaidRepeatEveryDays until paid; to paid shops expiryReminderDays before the expiry (0 = the expiry day), and every day of the grace period when graceDaily. Each reminder is in-app + push + e-mail (English and Marathi) with a Pay Now link, created when none is active (autoCreateLink). paymentLinkValidityDays: how long a payment link works. ccEmails: copied on the daily expiry digest. renewalFeeByShopType: renewal fee before GST for a shop type (paise), overriding the shop's own registration base fee; a shop's own renewal fee (Admin → Unpaid & expiring registrations) overrides both. payCommissionOnRenewals: dealer / franchise commission on renewal payments (registration commission is unchanged). An expired shop (after the grace, while shopMembership is enabled) is hidden from search, nearby and its shop / QR page; orders already placed finish normally.",
    schema: z.object({
      reminderHourIst: int(0, 23),
      unpaidReminderDays: z.array(int(0, 365)).max(20),
      unpaidRepeatEveryDays: int(0, 90),
      expiryReminderDays: z.array(int(0, 365)).max(40),
      graceDaily: z.boolean(),
      autoCreateLink: z.boolean(),
      paymentLinkValidityDays: int(1, 30),
      ccEmails: z.array(z.string().email()).max(10),
      renewalFeeByShopType: z.record(z.string().max(60), int(0, 100_000_000)),
      payCommissionOnRenewals: z.boolean(),
    }),
    defaults: {
      reminderHourIst: 9,
      unpaidReminderDays: [1, 3, 7],
      unpaidRepeatEveryDays: 7,
      expiryReminderDays: [30, 15, 7, 6, 5, 4, 3, 2, 1, 0],
      graceDaily: true,
      autoCreateLink: true,
      paymentLinkValidityDays: 7,
      ccEmails: ["ceo@gokesari.com"],
      renewalFeeByShopType: {},
      payCommissionOnRenewals: false,
    },
  },
  dealerReports: {
    description:
      "Dealer report copies for the CEO (owner, 06-Dec-2026; docs/dealer-ceo-reports-2026-12). ceoEmails: who gets them (default ceo@gokesari.com). copyEachStatement: every dealer's weekly (Monday) and monthly (1st) commission statement is also e-mailed to the list, exactly as the dealer receives it. ceoSummary: one weekly (Monday) and one monthly (1st) summary of all dealers to the list — shops live and started, commission, unpaid balance, missing payout details and whether each dealer's statement was e-mailed. Sent at the 05:00 IST daily run; each once per period and address.",
    schema: z.object({
      ceoEmails: z.array(z.string().email()).max(10),
      copyEachStatement: z.boolean(),
      ceoSummary: z.boolean(),
    }),
    defaults: {
      ceoEmails: ["ceo@gokesari.com"],
      copyEachStatement: true,
      ceoSummary: true,
    },
  },
  sellerAgreements: {
    description:
      "Seller agreements (docs/seller-agreements-2026-11; flag seller_agreements_enabled; templates under Admin → Agreements). graceDays: days an existing shop may keep accepting new orders after it is first asked to sign (or re-confirm) its agreements. noticeDays: minimum days between publishing a new version and its effective date (the change notice). linkExpiryDays: how long the signing link sent to an owner (when staff or a dealer registered the shop) works. platformSignatoryName / platformSignatoryDesignation / boardResolutionDate / eSealAssetId: the Platform's signature block on every agreement (e-seal uploaded on the Agreements page). ccEmails: copied on every signed-copy e-mail. supportPhone: printed in that e-mail. maxEmailBytes: attachments above this are replaced by secure download links (English agreements and banners stay attached). Fee and penalty figures printed in the agreements: the registration fee and commission come from Admin → Finance; settlement days from settlement.holdDays; the wallet minimum from shopWallet.minBalancePaise; order acceptance minutes from shopAcceptance; the rest from here (paise; 0 = not offered: billingManagementFeePaise prints 'As agreed separately', perOrderCommissionPaise is left out).",
    schema: z.object({
      graceDays: int(0, 90),
      noticeDays: int(0, 365),
      linkExpiryDays: int(1, 30),
      platformSignatoryName: z.string().trim().min(2).max(120),
      platformSignatoryDesignation: z.string().trim().min(2).max(80),
      boardResolutionDate: z.string().trim().max(40),
      eSealAssetId: z.string().trim().max(40),
      ccEmails: z.array(z.string().email()).max(10),
      supportPhone: z.string().trim().min(5).max(30),
      maxEmailBytes: int(1_000_000, 25_000_000),
      medicineShelfLifeMonths: int(1, 36),
      wholesaleRegistrationFeePaise: int(0, 100_000_000),
      billingManagementFeePaise: int(0, 100_000_000),
      perOrderCommissionPaise: int(0, 10_000_000),
      slaChargesPaise: z.object({
        lateReady: int(0, 10_000_000),
        sellerCancel: int(0, 10_000_000),
        lateThenCancel: int(0, 10_000_000),
        defect: int(0, 10_000_000),
        medicineBreach: int(0, 10_000_000),
      }),
    }),
    defaults: {
      graceDays: 7,
      noticeDays: 30,
      linkExpiryDays: 7,
      platformSignatoryName: "Sonali Sanjay Morankar",
      platformSignatoryDesignation: "Director",
      boardResolutionDate: "",
      eSealAssetId: "",
      ccEmails: ["ceo@gokesari.com"],
      supportPhone: "+91 91751 93009",
      maxEmailBytes: 10_000_000,
      medicineShelfLifeMonths: 3,
      wholesaleRegistrationFeePaise: 250_000,
      billingManagementFeePaise: 0,
      perOrderCommissionPaise: 0,
      slaChargesPaise: { lateReady: 1_500, sellerCancel: 3_000, lateThenCancel: 4_500, defect: 3_000, medicineBreach: 50_000 },
    },
  },
  bankAccounts: {
    description:
      "Bank account verification. When enabled, shop owners and customers are prompted to add a bank account (holder name, account number and IFSC, or a UPI ID) and verify it with a payment of verificationAmountPaise through the payment gateway (UPI, debit card, credit card or net banking), refunded automatically. requireVerifiedForShopPayouts stops a shop settlement being sent to the bank or marked paid until the shop has a verified account. nameMatchThreshold is the name-match score (0–100) needed when the gateway reports the payer's name.",
    schema: z.object({
      enabled: z.boolean(),
      verificationAmountPaise: int(100, 1000),
      requireVerifiedForShopPayouts: z.boolean(),
      requireVerifiedForBankRefunds: z.boolean(),
      nameMatchThreshold: int(50, 100),
      maxAttemptsPerDay: int(1, 20),
    }),
    // Owner, 05-Nov-2026 (onboarding Phase B, D4): a shop is paid out only to a verified bank account.
    defaults: {
      enabled: true,
      verificationAmountPaise: 100,
      requireVerifiedForShopPayouts: true,
      requireVerifiedForBankRefunds: true,
      nameMatchThreshold: 80,
      maxAttemptsPerDay: 5,
    },
  },
  bankRefunds: {
    description:
      "Refunds to a customer's bank. When enabled, a customer can have a refund (its customer-funded part, never promotional credit) sent to their bank account instead of keeping it in the wallet, within windowDays of the refund. The amount leaves the wallet at once; finance sends it from the bank and records the reference (Admin → Refunds to bank), or marks it failed and it returns to the wallet. bankAccounts.requireVerifiedForBankRefunds decides whether the account must be verified first. Update the Wallet Terms and Refund Policy before switching this on.",
    schema: z.object({
      enabled: z.boolean(),
      windowDays: int(1, 365),
      minAmountPaise: int(100, 1_000_000),
      /** Shown to the customer: when to expect the money. */
      expectedWorkingDays: int(1, 30),
    }),
    defaults: { enabled: false, windowDays: 30, minAmountPaise: 100, expectedWorkingDays: 5 },
  },
  shopReferral: {
    description:
      "Shop registration referral code requests. `required` is no longer read: whether a code is mandatory is the admin's Referral settings (Settings → Referral settings, referral_required_shop). Owners without one can request a code: the request is saved and emailed to notifyEmails; a second request from the same mobile within duplicateWindowHours is refused.",
    schema: z.object({
      required: z.boolean(),
      duplicateWindowHours: int(1, 720),
      notifyEmails: z.array(z.string().email()).min(1).max(5),
    }),
    defaults: { required: false, duplicateWindowHours: 24, notifyEmails: ["referrals@gokesari.com"] },
  },
  customerSignupReferral: {
    description:
      "Referral code at customer registration. `enabled` and `required` are no longer read: the code is always asked, and whether it is mandatory is the admin's Referral settings (Settings → Referral settings, referral_required_customer). A new customer's first-time setup asks for a referral code and checks it: a code GoKesari issued (Admin → Referral codes, the same codes shop registration uses) is recorded against the customer; a friend's code (customerReferrals on) starts the friend reward. Only before the customer's first order. With required on, a customer needs a code before their first order (checkout and new subscriptions are refused without one; browsing and search stay open); requiredFrom (YYYY-MM-DD, IST) limits that to customers who joined on or after the date, so existing customers are not stopped — leave it empty to require it of every customer without an order. A customer without a code can request one (location, PIN code, city, contact number), emailed to shopReferral.notifyEmails — one request per customer or mobile within requestDuplicateWindowHours.",
    schema: z.object({
      enabled: z.boolean(),
      required: z.boolean(),
      requiredFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").nullable(),
      requestDuplicateWindowHours: int(1, 720),
    }),
    defaults: { enabled: false, required: false, requiredFrom: null, requestDuplicateWindowHours: 24 },
  },
  bankAccountCheck: {
    description:
      "Bank account check with Cashfree's Verification Suite (the owner's decision O-7). When enabled and the Verification Suite keys are set (CASHFREE_VERIFICATION_CLIENT_ID / _CLIENT_SECRET, or _APP_ID / _SECRET_KEY), a bank account (account number + IFSC) is checked with the bank as soon as it is saved: the bank says whether it is valid and whose name it is in. A valid account whose name matches (Cashfree's match, or bankAccounts.nameMatchThreshold) is verified at once, without the ₹1 payment; an invalid account or a name mismatch fails with the reason and the bank's name. Errors leave the account to the ₹1 check, as before. UPI IDs keep the ₹1 check. maxChecksPerDay limits checks per person (each costs a fee).",
    schema: z.object({ enabled: z.boolean(), maxChecksPerDay: int(1, 20) }),
    defaults: { enabled: false, maxChecksPerDay: 3 },
  },
  documentUpload: {
    description:
      "Shop document upload with auto-read (docs/document-upload-2026-10). With enabled on, shop registration shows \"Upload your documents\": the owner uploads a file or takes a photo of each mandatory document, the server reads it (number, name, address, validity), the owner reviews and clicks Verify & Approve. Unreadable, expired or wrong documents are refused with a request to re-upload; a name that scores below nameMatchWarnBelow (0–100) against the registered owner / shop name is flagged for the admin. With fssaiMandatoryForFood on, a food shop (dairy, bakery, grocery, sweets, fruits & vegetables, restaurants and the other food types, or any food aisle) cannot complete registration — profile completion or approval — without an FSSAI licence on file that has not expired. An admin may still approve such a shop with a written reason (\"Approve without documents\" on the approval card, owner request 21-Nov-2026): the owner then has fssaiWaiverDays to upload the licence, is reminded on the shopDocumentFollowUp days, and the shop is suspended automatically if it is still missing after that. An admin or operator can also upload a document the owner sent to GoKesari, from the shop's card in the approval queue. maxUploadsPerShopPerHour limits reads per shop; unconfirmed uploads are erased after draftRetentionDays.",
    schema: z.object({
      enabled: z.boolean(),
      fssaiMandatoryForFood: z.boolean(),
      fssaiWaiverDays: int(7, 180),
      nameMatchWarnBelow: int(0, 100),
      maxUploadBytes: int(500_000, 10_000_000),
      maxUploadsPerShopPerHour: int(1, 200),
      draftRetentionDays: int(1, 90),
    }),
    defaults: { enabled: true, fssaiMandatoryForFood: true, fssaiWaiverDays: 30, nameMatchWarnBelow: 70, maxUploadBytes: 10_000_000, maxUploadsPerShopPerHour: 30, draftRetentionDays: 7 },
  },
  /* >>> batch-2026-10 WS-A (payments, OTP, reference prices) — add entries below this line only */
  /** F1.7.3 / F1.8.4 (GS-028, NEW-007, SM-005): orders paid directly at a payment gateway. */
  onlinePayments: {
    description:
      "Pay online (UPI / card / netbanking) at checkout through the payment gateway chosen by PAYMENT_GATEWAY. " +
      "PRODUCTION STAYS OFF until the gateway is chosen, the merchant account is open, and the live keys and the webhook secret are set " +
      "(see docs/payments-gateway-2026-10.md). On staging it runs against the sandbox gateway. Off: checkout offers wallet and cash on delivery exactly as before.",
    schema: z.object({
      enabled: z.boolean(),
      /** Methods offered on the gateway page. WALLET = Paytm / PhonePe / Amazon Pay … (docs/payments-cashfree-audit-2026-11). */
      methods: z.array(z.enum(["UPI", "CARD", "NETBANKING", "WALLET"])).min(1).max(4),
      /** How long the customer has to pay before the attempt expires (and the order's stock is released). */
      intentExpiryMinutes: int(5, 1440),
      /** An attempt still CREATED / PENDING this long after it started is checked with the gateway by the reconciliation job. */
      reconcileAfterMinutes: int(1, 1440),
      /** The job stops asking about an attempt (and a refund) after this many checks; support is alerted instead. */
      maxReconcileAttempts: int(1, 500),
      /** The sandbox gateway is refused in production unless PAYMENT_GATEWAY=SANDBOX and this is on. */
      allowSandboxInProduction: z.boolean(),
    }),
    defaults: {
      enabled: false,
      methods: ["UPI", "CARD", "NETBANKING", "WALLET"],
      intentExpiryMinutes: 15,
      reconcileAfterMinutes: 10,
      maxReconcileAttempts: 48,
      allowSandboxInProduction: false,
    },
  },
  /** PAY-2 (docs/payments-topups-via-intents-2026-11): wallet top-ups through payment intents. */
  topupPaymentIntents: {
    description:
      "Wallet top-ups and shop wallet recharges use the same payment path as orders (payment intents: one create path, one webhook, one status check) " +
      "through the gateway chosen by PAYMENT_GATEWAY. Off: top-ups use the older Cashfree top-up flow exactly as before. " +
      "Top-ups already started finish on the path they started on either way.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  /** PAY-SM (docs/payment-settlement-states-2026-11.md): timing of the reconcile step. Switched by flag payment_settlement_states. */
  paymentSettlement: {
    description:
      "How the payments job confirms paid online payments with the gateway (Reconciled). Used only while the feature flag payment_settlement_states is on.",
    schema: z.object({
      /** A payment is first checked this long after it was captured. */
      checkAfterMinutes: int(1, 7 * 24 * 60),
      /** A payment the gateway did not confirm is asked about again after this long. */
      recheckMinutes: int(5, 7 * 24 * 60),
      /** Payments captured longer ago than this are not checked any more. */
      lookbackDays: int(1, 365),
      /** After this many unconfirmed checks the job stops and support is alerted. */
      maxChecks: int(1, 100),
      /** Payments checked per run (the job runs every 5 minutes). */
      batchSize: int(1, 500),
    }),
    defaults: { checkAfterMinutes: 30, recheckMinutes: 360, lookbackDays: 45, maxChecks: 12, batchSize: 50 },
  },
  /** F1.1.2 (GS-001, GS-074): clean-up of used and expired sign-in codes. */
  /** Owner, 30-Dec-2026. src/server/users/shared-mobile.ts. */
  mobileExceptions: {
    description:
      "Mobile numbers (10 digits) that may be used by more than one account, and whose accounts may register another shop while one still waits for its fee or approval. The account that had the number first keeps the mobile sign-in; the others sign in with their e-mail. Empty: every number belongs to one account.",
    schema: z.object({ mobiles: z.array(z.string().regex(/^[6-9]\d{9}$/, "10-digit mobile number")).max(10) }),
    defaults: { mobiles: [] as string[] },
  },
  otpHousekeeping: {
    description:
      "Expired and used one-time codes are deleted by the auth-housekeeping job after this many hours (the audit log keeps the record). " +
      "Keep it at least as long as the otp rule's resend window, which counts recent codes.",
    schema: z.object({
      purgeEnabled: z.boolean(),
      retainHours: int(1, 24 * 90),
    }),
    defaults: { purgeEnabled: true, retainHours: 24 },
  },
  /* <<< end WS-A */
  //
  /* >>> batch-2026-10 WS-B (dispatch, QR pickup, navigation) — add entries below this line only */
  dispatchBroadcast: {
    description:
      "Broadcast rider offers (F3.3.2). Off (default): one rider at a time, as before. On: when the rider offered an order has not accepted within singleOfferSeconds (or dispatch.offerTtlSeconds, if shorter), the offer goes to every eligible rider (approved, online, free — or busy within the dispatch busy-rider fallback — not among those who declined it, and allowed by the society) within the first radius in radiiKm around the shop. Every stepSeconds the radius widens to the next value, up to maxRadiusKm, adding at most maxRecipientsPerStep riders per step. The first rider to accept gets the order; everyone else sees \"Offer taken\" (for takenNoticeSeconds). After the last step nobody accepted: the normal rider search carries on. Riders' dashboards check for open offers every riderPollSeconds. Run by the timeout-sweep job (every minute).",
    schema: z
      .object({
        enabled: z.boolean(),
        /** How long the first, single rider has before the offer is broadcast. */
        singleOfferSeconds: int(15, 900),
        /** Broadcast radii around the shop, smallest first, one per step (km). */
        radiiKm: z.array(z.number().min(0.5).max(50)).min(1).max(10),
        /** How long each radius step stays open before the next (or, after the last, the broadcast ends). */
        stepSeconds: int(15, 900),
        /** Radii beyond this are not used. */
        maxRadiusKm: z.number().min(0.5).max(50),
        /** Most riders newly reached in one step (nearest first). */
        maxRecipientsPerStep: int(1, 200),
        /** How often an open rider dashboard checks for broadcast offers. */
        riderPollSeconds: int(3, 60),
        /** How long a rider still sees "Offer taken" after another rider accepted. */
        takenNoticeSeconds: int(10, 900),
      })
      .refine((v) => v.radiiKm.every((r, i) => i === 0 || r > v.radiiKm[i - 1]), {
        message: "List the radii smallest first, each larger than the one before.",
        path: ["radiiKm"],
      }),
    defaults: {
      enabled: false,
      singleOfferSeconds: 60,
      radiiKm: [2, 4, 6],
      stepSeconds: 60,
      maxRadiusKm: 6,
      maxRecipientsPerStep: 20,
      riderPollSeconds: 10,
      takenNoticeSeconds: 120,
    },
  },
  /* >>> Rider App v2 (docs/rider-app-v2-2026-11; drizzle/0212) — every switch ON by default (owner, 26-Nov-2026) */
  riderAppV2: {
    description:
      "Rider App v2 screens. Off: the rider dashboard as before. On (default): riders get the bottom bar (Home · Earnings · My Slots · Refer · More), the header with Online/Offline, Help, SOS and tier badge, the Home tiles, the high-earning-slot banner, the daily incentive ladder, and the Mon–Sun earnings week with cash in hand shown apart.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: true },
  },
  riderPayPlans: {
    description:
      "Rider pay plans (admin: Rider pay plans). Off: riders are paid the flat base + per-km rate with slots and incentives, exactly as before. On (default): every new offer is priced from the active pay plan for the shop's zone, city or the default plan (km slabs, first mile, wait pay, extra drops, long-distance bonus, surge, minimum and cap). The rider sees 'You earn ₹X' on the offer and that quote is locked when they accept; deliveries quoted before the switch keep their amounts.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: true },
  },
  riderJobBoard: {
    description:
      "Available Deliveries list. Off: riders only get the offers sent to them. On (default): an online, verified rider also sees open jobs near them (within their operating radius, at most maxRadiusKm from the shop, allowed by the society), nearest first, each with 'You earn ₹X', and can accept one (the first rider to accept gets it) or pass with a reason. The list refreshes every pollSeconds.",
    schema: z.object({
      enabled: z.boolean(),
      maxJobs: int(5, 200),
      maxRadiusKm: z.number().min(0.5).max(50),
      pollSeconds: int(3, 120),
    }),
    defaults: { enabled: true, maxJobs: 50, maxRadiusKm: 8, pollSeconds: 10 },
  },
  riderSlotBooking: {
    description:
      "Optional slot booking. Off: no booking, as before. On (default): riders see the bookable slots (Rider earnings → slots marked bookable) for the next daysAhead days with their pay boost and may book or cancel (cancel up to cancelCutoffMinutes before the start). A booked rider who is online in that slot is offered jobs before riders who did not book. Riders are reminded reminderMinutes before the slot. Shifts stay optional.",
    schema: z.object({
      enabled: z.boolean(),
      daysAhead: int(1, 14),
      cancelCutoffMinutes: int(0, 1440),
      reminderMinutes: int(5, 120),
    }),
    defaults: { enabled: true, daysAhead: 7, cancelCutoffMinutes: 60, reminderMinutes: 15 },
  },
  riderReferral: {
    description:
      "Rider Refer & Earn. Off: no rider referral codes. On (default): every approved rider has a code and link; a new rider who signs up with it and completes deliveriesRequired deliveries within withinDays of approval earns the referrer rewardPaise (paid as an earnings adjustment with the next payout). Terms are fixed for each referral when it is made.",
    schema: z.object({
      enabled: z.boolean(),
      rewardPaise: int(0, 10_000_000),
      deliveriesRequired: int(1, 1000),
      withinDays: int(1, 365),
    }),
    defaults: { enabled: true, rewardPaise: 50_000, deliveriesRequired: 20, withinDays: 30 },
  },
  riderTiers: {
    description:
      "Rider tier badge. Off: no tiers. On (default): each rider's tier is worked out from the last 7 days (deliveries, rating, acceptance %, on-time %) against the tiers below, highest first; the rider sees the tier and what the next one needs. Tiers with priority on are offered jobs before lower tiers; extraIncentivePct is shown as a perk (paid through incentive rules).",
    schema: z.object({
      enabled: z.boolean(),
      tiers: z
        .array(
          z.object({
            name: z.string().min(1).max(40),
            minDeliveries: int(0, 10_000),
            minRatingX100: int(0, 500),
            minAcceptancePct: int(0, 100),
            minOnTimePct: int(0, 100),
            extraIncentivePct: int(0, 100),
            priority: z.boolean(),
          }),
        )
        .min(1)
        .max(8),
    }),
    defaults: {
      enabled: true,
      tiers: [
        { name: "Bronze", minDeliveries: 0, minRatingX100: 0, minAcceptancePct: 0, minOnTimePct: 0, extraIncentivePct: 0, priority: false },
        { name: "Silver", minDeliveries: 30, minRatingX100: 400, minAcceptancePct: 70, minOnTimePct: 80, extraIncentivePct: 2, priority: false },
        { name: "Gold", minDeliveries: 70, minRatingX100: 440, minAcceptancePct: 80, minOnTimePct: 90, extraIncentivePct: 5, priority: true },
        { name: "Kesari Star", minDeliveries: 120, minRatingX100: 470, minAcceptancePct: 90, minOnTimePct: 95, extraIncentivePct: 8, priority: true },
      ],
    },
  },
  riderSos: {
    description:
      "Rider SOS. Off: no SOS button. On (default): the rider header shows SOS — one tap, confirm, the phone dials emergencyNumber and operations are alerted at once with the rider's live location, active order and phone; ops acknowledge it on Admin → Rider SOS and the rider is told.",
    schema: z.object({ enabled: z.boolean(), emergencyNumber: z.string().regex(/^\d{3,12}$/) }),
    defaults: { enabled: true, emergencyNumber: "112" },
  },
  riderInsurance: {
    description:
      "Rider insurance screen. Off: hidden. On (default): riders see the active insurance policy (Admin → Rider insurance) — covers, eligibility, nominee, network hospitals, raise a claim (a support ticket). With no active policy the screen says 'Coming soon'.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: true },
  },
  /* <<< Rider App v2 */
  pickupQr: {
    description:
      "Pickup by QR code (F4.1.3). Off (default): the rider types the 4-digit pickup code the shop reads out, as before. On: every packed order (ready or rider assigned) shows a signed, single-use QR on the shop's order screen and its printable packing slip; the rider scans it with the phone camera to confirm pickup (the scan's time and the rider's location are recorded and the customer is told at once). A QR stops working after tokenTtlMinutes, once used, or when the order is no longer waiting for pickup. The typed code always remains as a fallback. With requireGps on, a scan without the rider's location is refused (the code still works). Needs the secret PICKUP_QR_SECRET in production.",
    schema: z.object({
      enabled: z.boolean(),
      tokenTtlMinutes: int(10, 2880),
      requireGps: z.boolean(),
    }),
    defaults: { enabled: false, tokenTtlMinutes: 720, requireGps: false },
  },
  riderNavigation: {
    description:
      "In-app turn-by-turn navigation for riders (F4.2.2). Off (default): riders get the \"Navigate\" links that open Google Maps, as before. On: the rider's delivery has an in-app navigation screen — the route to the shop, then to the customer (the customer's exact location only after pickup), next turn, remaining distance and time, voice prompts (voiceDefaultOn), and a fresh route when the rider is more than offRouteMeters off it (at most once per rerouteCooldownSeconds). provider: mock (straight line, for testing/offline), google (Routes API with GOOGLE_MAPS_SERVER_API_KEY) or osrm (an OSRM-compatible server at osrmBaseUrl). Routes are cached for cacheSeconds; a provider failure falls back to the straight-line route. \"Open in Google Maps\" always stays available. multiStop (Module 4, off by default): when the rider carries a batched trip (rule batching), the screen lists the trip's stops in order and offers \"Next stop\" after each one is done; the route goes to the next stop (none of the providers is sent waypoints).",
    schema: z.object({
      enabled: z.boolean(),
      provider: z.enum(["mock", "google", "osrm"]),
      osrmBaseUrl: z.string().url(),
      offRouteMeters: int(20, 1000),
      rerouteCooldownSeconds: int(5, 600),
      voiceDefaultOn: z.boolean(),
      cacheSeconds: int(0, 3600),
      timeoutMs: int(500, 10_000),
      /** Module 4: on a batched trip (rule batching), show the ordered stop list and a "Next stop" link. */
      multiStop: z.boolean(),
    }),
    defaults: {
      multiStop: false,
      enabled: false,
      provider: "mock",
      osrmBaseUrl: "https://router.project-osrm.org",
      offRouteMeters: 60,
      rerouteCooldownSeconds: 20,
      voiceDefaultOn: true,
      cacheSeconds: 60,
      timeoutMs: 4000,
    },
  },
  /* <<< end WS-B */
  //
  /* >>> batch-2026-10 WS-C (cancellation fee, refunds, help desk) — add entries below this line only */
  afterPackingCancellation: {
    description:
      "F6.1.3 (NEW-006, D10): a customer may cancel an order AFTER it is packed (Ready, or a rider assigned) for a delivery/handling fee, shown before they confirm. Off: the original rule (packed orders cannot be cancelled by the customer). The default fee is FLAT (defaultFeePaise) or PERCENT of the goods (defaultFeeBp, 1000 = 10%) capped at defaultCapPaise. With shopOverrideAllowed, a shop owner sets its own fee within maxFeePaise / maxFeeBp (the server refuses anything higher; a lower limit set later also caps existing shop fees). The fee is never more than what was paid, is written to the order ledger, and goes to feeBeneficiary (SHOP: paid in its next settlement; PLATFORM: platform revenue). Cancelling before packing stays a full refund; after pickup the customer's goods-only refund is unchanged (the fee is not added on top).",
    schema: z.object({
      enabled: z.boolean(),
      defaultFeeType: z.enum(["FLAT", "PERCENT"]),
      defaultFeePaise: int(0, 1_000_000),
      defaultFeeBp: int(0, 10_000),
      defaultCapPaise: int(0, 1_000_000),
      shopOverrideAllowed: z.boolean(),
      maxFeePaise: int(0, 1_000_000),
      maxFeeBp: int(0, 10_000),
      feeBeneficiary: z.enum(["SHOP", "PLATFORM"]),
    }),
    defaults: {
      enabled: false,
      defaultFeeType: "FLAT",
      defaultFeePaise: 2_000,
      defaultFeeBp: 1_000,
      defaultCapPaise: 5_000,
      shopOverrideAllowed: true,
      maxFeePaise: 10_000,
      maxFeeBp: 2_000,
      feeBeneficiary: "SHOP",
    },
  },
  refundChoice: {
    description:
      "F6.2.3 (GS-073): where a customer's refund goes. The GoKesari wallet is always available and instant. originalMethodEnabled lets a customer whose order was paid online have the refund sent back to the original payment method through the payment gateway (keep OFF until a live gateway is configured). Orders paid from the wallet or in cash always refund to the wallet. A gateway refund is tried up to maxGatewayAttempts times by the aftercare job; if it still fails and fallbackToWallet is on, the amount is credited to the wallet instead. The customer is told of every refund status by email and push.",
    schema: z.object({
      originalMethodEnabled: z.boolean(),
      maxGatewayAttempts: int(1, 10),
      fallbackToWallet: z.boolean(),
    }),
    defaults: { originalMethodEnabled: false, maxGatewayAttempts: 3, fallbackToWallet: true },
  },
  helpdesk: {
    description:
      "F6.3.3 (SM-006): help desk and grievance portal. Consumer Protection (E-Commerce) Rules, 2020, Rule 4: acknowledge a complaint within 48 hours and redress it within one month of receipt — acknowledgeWithinHours / resolveWithinDays set the SLA clock each ticket gets when it is received (the clock is not paused while waiting for a reply). With escalateOnBreach, the hourly help-desk job escalates a ticket that misses either deadline and alerts administrators. A resolved ticket closes itself after autoCloseResolvedAfterDays; the requester may reopen it within reopenWithinDays of resolution. csatEnabled asks for a 1–5 rating when a ticket closes. ticketForGrievances: a complaint filed on the grievance form also opens a linked ticket (its GRV- number is kept). maxAttachmentBytes / maxAttachmentsPerTicket limit files (photos or PDF).",
    schema: z.object({
      enabled: z.boolean(),
      acknowledgeWithinHours: int(1, 48),
      resolveWithinDays: int(1, 30),
      escalateOnBreach: z.boolean(),
      autoCloseResolvedAfterDays: int(1, 60),
      reopenWithinDays: int(1, 60),
      csatEnabled: z.boolean(),
      ticketForGrievances: z.boolean(),
      maxAttachmentBytes: int(100_000, 10_000_000),
      maxAttachmentsPerTicket: int(1, 20),
    }),
    defaults: {
      enabled: true,
      acknowledgeWithinHours: 48,
      resolveWithinDays: 30,
      escalateOnBreach: true,
      autoCloseResolvedAfterDays: 7,
      reopenWithinDays: 14,
      csatEnabled: true,
      ticketForGrievances: true,
      maxAttachmentBytes: 5_000_000,
      maxAttachmentsPerTicket: 10,
    },
  },
  grievanceOfficer: {
    description:
      "The Grievance Officer shown on the Grievance Redressal page, the Contact page and the support portal, and checked on the compliance dashboard (IT Rules 2021 / Consumer Protection (E-Commerce) Rules 2020, Rule 4). A field left empty falls back to the value in src/lib/legal-docs.ts.",
    schema: z.object({
      name: z.string().max(120),
      designation: z.string().max(120),
      email: z.union([z.string().email(), z.literal("")]),
      phone: z.string().max(30),
      address: z.string().max(400),
      hours: z.string().max(200),
    }),
    defaults: {
      name: "Sonali",
      designation: "Grievance Officer",
      email: "grievance@gokesari.com",
      phone: "9175193009",
      address: "Flat No B-1102, Yin Yang CHS, Opp EoN IT Park Phase II, Kharadi, Pune 411014",
      hours: "Monday to Saturday, 10:00 am – 6:00 pm IST",
    },
  },
  /* <<< end WS-C */
  //
  /* >>> batch-2026-10 WS-D (operator-limited, product master data) — add entries below this line only */
  rbacV2: {
    description:
      "RBAC v2 (docs/rbac). highValueJournalPaise: a journal entry of this total or more needs a CA and then an admin (default ₹50,000). Change requests sent to a shop owner are reminded after reminderHours (24 and 72) and expire after expiryDays (nothing is applied on expiry). Ticket SLA due times by priority are slaHoursByPriority. A Support Manager confirms a resolved Operations ticket when the Operations User has not after confirmHours.",
    schema: z.object({
      highValueJournalPaise: int(100, 10_000_000_000),
      reminderHours: z.array(int(1, 720)).min(1).max(5),
      expiryDays: int(1, 90),
      slaHoursByPriority: z.object({ LOW: int(1, 720), NORMAL: int(1, 720), HIGH: int(1, 720), URGENT: int(1, 720) }),
      confirmHours: int(1, 720),
    }),
    defaults: {
      highValueJournalPaise: 5_000_000,
      reminderHours: [24, 72],
      expiryDays: 7,
      slaHoursByPriority: { LOW: 120, NORMAL: 48, HIGH: 24, URGENT: 4 },
      confirmHours: 48,
    },
  },
  operatorLimited: {
    description:
      "Operator-Limited shop onboarding (F8.4.2). An Operator-Limited user onboards a shop for its owner only after the owner reads back the code emailed to them: the verified code is good for consentValidMinutes. The registration fee is paid online — a payment link emailed to the owner (valid paymentLinkExpiryHours) or in session. A fee that fails or whose link expires leaves the shop PENDING_APPROVAL for an administrator, who is told at once.",
    schema: z.object({
      consentValidMinutes: int(5, 1440),
      paymentLinkExpiryHours: int(1, 720),
    }),
    defaults: { consentValidMinutes: 60, paymentLinkExpiryHours: 72 },
  },
  pmdSources: {
    description:
      "Product master data sources and large imports (F9.1.2 / F9.1.4). manufacturerPortalEnabled: manufacturers upload their catalogue at /manufacturer or by API key (apiRequestsPerMinute per key). gs1Enabled: GS1 India DataKart look-ups (a mock answers until GS1_DATAKART_API_KEY / GS1_DATAKART_BASE_URL are set; the mock never runs in production). openFoodFactsEnabled: Open Food Facts barcode look-ups for packaged food — ODbL 1.0, offAttribution is stored with every record. Imports are staged and processed ingestBatchSize rows at a time by the pmd-ingest worker (ingestBatchesPerTick per run), resumable after an interruption; maxRowsPerFile caps one file. With imagesEnabled, image URLs are fetched (public addresses only), resized to imageMaxEdgePx and kept in the object store.",
    schema: z.object({
      manufacturerPortalEnabled: z.boolean(),
      gs1Enabled: z.boolean(),
      openFoodFactsEnabled: z.boolean(),
      offAttribution: z.string().min(10).max(500),
      offRequestsPerMinute: int(1, 600),
      apiRequestsPerMinute: int(1, 6000),
      maxRowsPerFile: int(100, 1_000_000),
      ingestBatchSize: int(10, 10_000),
      ingestBatchesPerTick: int(1, 1000),
      imagesEnabled: z.boolean(),
      imageMaxEdgePx: int(100, 4000),
      imageMaxBytes: int(100_000, 20_000_000),
      imagesPerRow: int(0, 10),
    }),
    defaults: {
      manufacturerPortalEnabled: true,
      gs1Enabled: false,
      openFoodFactsEnabled: false,
      offAttribution:
        "Data from Open Food Facts (https://world.openfoodfacts.org), © Open Food Facts contributors, available under the Open Database License (ODbL 1.0); product images under CC BY-SA.",
      offRequestsPerMinute: 60,
      apiRequestsPerMinute: 60,
      maxRowsPerFile: 200_000,
      ingestBatchSize: 1000,
      ingestBatchesPerTick: 5,
      imagesEnabled: true,
      imageMaxEdgePx: 800,
      imageMaxBytes: 5_000_000,
      imagesPerRow: 3,
    },
  },
  objectStore: {
    description:
      "Where imported product images are kept. Off: the platform's own store (database, or MEDIA_DIR on disk). s3Enabled: an S3-compatible bucket configured by OBJECT_STORE_ENDPOINT, OBJECT_STORE_BUCKET, OBJECT_STORE_REGION, OBJECT_STORE_ACCESS_KEY_ID and OBJECT_STORE_SECRET_ACCESS_KEY (ignored until all are set).",
    schema: z.object({ s3Enabled: z.boolean() }),
    defaults: { s3Enabled: false },
  },
  inventorySync: {
    description:
      "Inventory / accounting-software sync (Module 2: Tally, Odoo, Zoho Books…). Descoped — stock is the shop owner's responsibility. Off: the integration-sync job, automatic dispatch and the desktop connector stop, and the connect screen is hidden. No connection or data is deleted; switching it on resumes everything.",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
  /* <<< end WS-D */
  //
  /* >>> batch-2026-10 WS-E (invoicing, payouts, statutory) — add entries below this line only */
  invoiceDelivery: {
    description:
      "F9.2.6 customer invoice extras (needs invoicing.enabled). Off: invoices are issued and shown exactly as before. On: the invoice PDF carries a QR code (the e-invoice signed QR when an IRN exists, else a B2C QR with the supplier GSTIN/PAN, invoice number, date, value and tax), a supplier without GSTIN is described as unregistered / PAN-only (or composition) on the bill of supply, the place of supply is the delivery address's state (from the PIN code when the address has no state; the shop's state for pickups — when it is truly unknown the shop's state is used and the invoice says so), the customer is emailed the PDF (emailCustomer) and the shop owner gets a copy with the order (copyToShopOwner), and a cancelled or fully refunded invoiced order gets a credit note (creditNoteOnCancellation). emailMaxAttempts: tries per email before it is given up. Confirm wording with the CA.",
    schema: z.object({
      enabled: z.boolean(),
      qrOnPdf: z.boolean(),
      emailCustomer: z.boolean(),
      copyToShopOwner: z.boolean(),
      pincodeStateLookup: z.boolean(),
      creditNoteOnCancellation: z.boolean(),
      emailMaxAttempts: int(1, 10),
    }),
    defaults: {
      enabled: false,
      qrOnPdf: true,
      emailCustomer: true,
      copyToShopOwner: true,
      pincodeStateLookup: true,
      creditNoteOnCancellation: true,
      emailMaxAttempts: 5,
    },
  },
  payouts: {
    description:
      "F10.2.4 automated shop payouts. Off (default): the weekly settlement batches under Admin → Finance are used, unchanged. On: every cycleDays days counted from anchorDate (YYYY-MM-DD, IST) the payout-cycle job closes the cycle — delivered orders held at least holdDays, pending refunds and adjustments, minus commission, GST on GoKesari's fees (when platformInvoicing is on), TCS and TDS (Admin → Statutory) — and drafts one payout batch (one item per shop). With makerChecker on, the person who created a batch cannot approve it. provider: BANK_FILE (download a bank bulk-upload file and mark each payment paid with its UTR), SANDBOX (simulated transfers and webhooks — never on gokesari.com), RAZORPAYX or CASHFREE (need their keys). Only shops with a verified bank account are paid; others, and amounts below minPayoutPaise, are held and carried into the next cycle. Failed transfers are retried retryMaxAttempts times, retryBackoffMinutes × attempt apart. transferMode is the bank rail (RTGS is used automatically from rtgsFromPaise). walletTopUpTargetPaise > 0: a shop whose prepaid wallet is below this is topped up from its payout. debitAccountNumber is GoKesari's account printed in the bank file. payoutDays (docs/shop-payout-mon-thu-2026-12): weekdays shops are paid, 1 = Monday … 7 = Sunday, e.g. [1, 4] for Monday and Thursday; empty: every cycleDays days. matchReceived: an order is paid only when the money held for it (wallet, cash collected, online payment less refunds) equals what the order holds; otherwise it waits and the cycle lists it. fileLayout SBI: the bank file uses the layout of rule dealerBankRun (SBI's own template), and SBI's result file can be uploaded on the batch. With makerChecker on, a batch drafted by the job needs one administrator to check it and a different one to approve it.",
    schema: z.object({
      enabled: z.boolean(),
      cycleDays: int(1, 31),
      anchorDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
      holdDays: int(0, 60),
      makerChecker: z.boolean(),
      payoutDays: z.array(int(1, 7)).max(7),
      matchReceived: z.boolean(),
      fileLayout: z.enum(["GENERIC", "SBI"]),
      retryMaxAttempts: int(1, 10),
      retryBackoffMinutes: int(1, 1440),
      minPayoutPaise: int(0, 10_000_000),
      provider: z.enum(["BANK_FILE", "SANDBOX", "RAZORPAYX", "CASHFREE"]),
      transferMode: z.enum(["NEFT", "IMPS", "RTGS"]),
      rtgsFromPaise: int(0, 1_000_000_000),
      sandboxAutoWebhook: z.boolean(),
      statementEmail: z.boolean(),
      walletTopUpTargetPaise: int(0, 100_000_000),
      debitAccountNumber: z.string().max(34),
    }),
    defaults: {
      enabled: false,
      // Weekly, every Saturday morning (owner, 19 Oct 2026): 17 Oct 2026 is a Saturday.
      cycleDays: 7,
      anchorDate: "2026-10-17",
      holdDays: 2,
      makerChecker: true,
      payoutDays: [],
      matchReceived: true,
      fileLayout: "GENERIC",
      retryMaxAttempts: 3,
      retryBackoffMinutes: 30,
      minPayoutPaise: 100,
      provider: "BANK_FILE",
      transferMode: "NEFT",
      rtgsFromPaise: 20_000_000,
      sandboxAutoWebhook: true,
      statementEmail: true,
      walletTopUpTargetPaise: 0,
      debitAccountNumber: "",
    },
  },
  riderPayouts: {
    description:
      "docs/gig-bank-payouts-2026-10: delivery partners' earnings to their verified bank account (feature flags rider_withdrawal_enabled and rider_monthly_payout_enabled). Withdrawals: between withdrawalMinPaise and withdrawalMaxPaise each, at most withdrawalDailyMaxPaise a day (IST), never more than the unpaid balance, withdrawalFeePaise per withdrawal; sent by withdrawalMode (UPI IDs by UPI). Monthly: on payoutDayOfMonth from payoutHourIst (IST) every approved rider with a verified bank account and at least monthlyMinPaise unpaid for the previous month is paid (less is carried forward), by monthlyMode. Failed monthly transfers are retried maxRetries times, retryBackoffMinutes × attempt apart, then flagged for finance; a failed withdrawal goes straight back to the rider's balance. TDS s.194C (s.393 of the Income-tax Act 2025): once a rider's payments in the financial year pass annualThresholdPaise, or one payment passes singlePaymentThresholdPaise, tdsRatePanBp (no PAN on file: tdsRateNoPanBp) of the year's payments is deducted, less TDS already deducted. provider: SANDBOX (never on gokesari.com), CASHFREE or RAZORPAYX (their payout keys). Owner decisions 31 Oct 2026: ₹100–₹10,000, no fee, ₹100 monthly minimum, 3 retries, TDS 194C 1% / 20% without PAN.",
    schema: z.object({
      withdrawalMinPaise: int(100, 10_000_000),
      withdrawalMaxPaise: int(100, 100_000_000),
      withdrawalDailyMaxPaise: int(100, 100_000_000),
      withdrawalFeePaise: int(0, 100_000),
      withdrawalMode: z.enum(["IMPS", "NEFT"]),
      withdrawalSettlement: z.string().min(1).max(120),
      monthlyMinPaise: int(0, 10_000_000),
      payoutDayOfMonth: int(1, 28),
      payoutHourIst: int(0, 23),
      monthlyMode: z.enum(["IMPS", "NEFT"]),
      monthlySettlement: z.string().min(1).max(120),
      maxRetries: int(0, 10),
      retryBackoffMinutes: int(1, 1440),
      provider: z.enum(["SANDBOX", "RAZORPAYX", "CASHFREE"]),
      sandboxAutoWebhook: z.boolean(),
      tdsEnabled: z.boolean(),
      tdsRatePanBp: int(0, 3000),
      tdsRateNoPanBp: int(0, 3000),
      singlePaymentThresholdPaise: int(0, 1_000_000_000),
      annualThresholdPaise: int(0, 1_000_000_000),
    }),
    defaults: {
      withdrawalMinPaise: 10_000,
      withdrawalMaxPaise: 1_000_000,
      withdrawalDailyMaxPaise: 1_000_000,
      withdrawalFeePaise: 0,
      withdrawalMode: "IMPS",
      withdrawalSettlement: "usually within 30 minutes (IMPS, any day)",
      monthlyMinPaise: 10_000,
      payoutDayOfMonth: 5,
      payoutHourIst: 9,
      monthlyMode: "NEFT",
      monthlySettlement: "the same working day (NEFT)",
      maxRetries: 3,
      retryBackoffMinutes: 60,
      provider: "SANDBOX",
      sandboxAutoWebhook: true,
      tdsEnabled: true,
      tdsRatePanBp: 100,
      tdsRateNoPanBp: 2000,
      singlePaymentThresholdPaise: 3_000_000,
      annualThresholdPaise: 10_000_000,
    },
  },
  platformInvoicing: {
    description:
      "F10.2.5 GoKesari's own tax invoice to each shop for its fees (commission, delivery charges, registration fees, billing/inventory management), one per payout cycle, with credit and debit notes and a monthly GSTR-1-ready export. Keep OFF on production until GoKesari's GSTIN, legal name, address, state and invoice prefix are entered in platformTaxProfile and the CA has confirmed the SAC codes and rates (Admin → Statutory). When on, the GST on fees is deducted from the shop's payout. billingManagementFeePaise: a fixed inventory/billing management charge per shop per cycle (0 = none). includeRegistrationFees: registration fees the shop paid during the cycle are invoiced too (their GST is inside what was paid, so nothing more is deducted).",
    schema: z.object({
      enabled: z.boolean(),
      billingManagementFeePaise: int(0, 10_000_000),
      includeRegistrationFees: z.boolean(),
    }),
    defaults: { enabled: false, billingManagementFeePaise: 0, includeRegistrationFees: true },
  },
  platformTaxProfile: {
    description:
      "GoKesari's own GST identity for its invoices to shops: legal and trade name, GSTIN, PAN, registered address and two-letter state code (e.g. MH), and the document series prefixes (1–4 capital letters/digits; numbers read GKP/2627/000001 — at most 16 characters, unique per financial year). sacCodes: the SAC printed for each fee type (CA to confirm; defaults: 998599 other support services for commission, platform and registration fees, 996813 local delivery services for delivery charges, 998319 other IT services for billing/inventory management). GST rates by fee type are dated under Admin → Statutory (PLATFORM_FEE_GST).",
    schema: z.object({
      legalName: z.string().max(200),
      tradeName: z.string().max(200),
      gstin: z.string().max(15),
      pan: z.string().max(10),
      address: z.string().max(400),
      stateCode: z.string().max(2),
      email: z.string().max(200),
      invoicePrefix: z.string().regex(/^[A-Z0-9]{1,4}$/, "1–4 capital letters or digits."),
      creditNotePrefix: z.string().regex(/^[A-Z0-9]{1,4}$/, "1–4 capital letters or digits."),
      debitNotePrefix: z.string().regex(/^[A-Z0-9]{1,4}$/, "1–4 capital letters or digits."),
      sacCodes: z.object({
        COMMISSION: z.string().regex(/^\d{4,8}$/),
        DELIVERY_CHARGE: z.string().regex(/^\d{4,8}$/),
        PLATFORM_FEE: z.string().regex(/^\d{4,8}$/),
        REGISTRATION_FEE: z.string().regex(/^\d{4,8}$/),
        BILLING_MANAGEMENT: z.string().regex(/^\d{4,8}$/),
      }),
    }),
    defaults: {
      // GoKesari's registered entity (owner, 19 Oct 2026); the PAN is characters 3-12 of the GSTIN.
      legalName: LEGAL_ENTITY.legalName,
      tradeName: "GoKesari",
      gstin: LEGAL_ENTITY.gstin,
      pan: LEGAL_ENTITY.gstin.slice(2, 12),
      address: LEGAL_ENTITY.registeredAddress,
      stateCode: "MH",
      email: "",
      invoicePrefix: "GKP",
      creditNotePrefix: "GKC",
      debitNotePrefix: "GKD",
      sacCodes: {
        COMMISSION: "998599",
        DELIVERY_CHARGE: "996813",
        PLATFORM_FEE: "998599",
        REGISTRATION_FEE: "998599",
        BILLING_MANAGEMENT: "998319",
      },
    },
  },
  /* <<< end WS-E */
  //
  /* >>> batch-2026-10 WS-F (notifications, push, broadcasts, mobile) — add entries below this line only */
  push: {
    description:
      "Mobile app push notifications (F13.1.2). With enabled off (the default) PUSH deliveries are skipped exactly as before. With it on, the PUSH channel sends through `provider`: mock (written to the test outbox at /admin/test-messages — refused on gokesari.com) or expo (Expo's push service; set EXPO_ACCESS_TOKEN if the Expo project requires access tokens). Push is on by default, for people who have the app signed in, in the categories listed in defaultOnCategories; everyone can switch it off per category in their notification settings. Expo's delivery receipts are checked receiptDelayMinutes after sending (cron push-receipts); a phone Expo reports as no longer registered stops receiving pushes.",
    schema: z.object({
      enabled: z.boolean(),
      provider: z.enum(["mock", "expo"]),
      defaultOnCategories: z.array(
        z.enum(["ORDERS", "RETURNS", "DELIVERY", "SHOP", "WALLET", "SUBSCRIPTIONS", "COMMUNITY", "ACCOUNT_SECURITY", "GENERAL", "ANNOUNCEMENTS", "APPOINTMENTS", "HEALTH"]),
      ),
      /** Expo asks to wait ~15 minutes before reading receipts. */
      receiptDelayMinutes: int(1, 1440),
      /** Active devices per person; registering one more retires the least recently seen. */
      maxDevicesPerUser: int(1, 50),
      /** Android notification channel the app creates (mobile/src/push.ts). */
      androidChannelId: z.string().min(1).max(64),
    }),
    defaults: {
      enabled: false,
      provider: "mock",
      defaultOnCategories: ["ORDERS", "RETURNS", "DELIVERY", "SHOP", "WALLET", "SUBSCRIPTIONS", "ACCOUNT_SECURITY", "ANNOUNCEMENTS", "HEALTH"],
      receiptDelayMinutes: 15,
      maxDevicesPerUser: 10,
      androidChannelId: "default",
    },
  },
  broadcasts: {
    description:
      "Broadcast announcements (F3.3.2, /admin/broadcasts): admins and operators send a title, message, optional image and link to all customers, shop owners and/or riders, optionally only in some cities or PIN codes, now or at a scheduled time, with an expiry after which it disappears from the notification centre. Everyone gets it in the app; push and email follow each person's notification settings for \"Announcements\". Sending runs in chunks of chunkSize people: \"Send now\" writes up to immediateChunks chunks at once and the broadcast-dispatch job (every minute) writes the rest, up to dispatchChunksPerRun chunks per run. defaultExpiryDays fills in the expiry when none is given (0 = never expires).",
    schema: z.object({
      enabled: z.boolean(),
      chunkSize: int(10, 2000),
      immediateChunks: int(0, 20),
      dispatchChunksPerRun: int(1, 200),
      defaultExpiryDays: int(0, 365),
    }),
    defaults: { enabled: true, chunkSize: 200, immediateChunks: 2, dispatchChunksPerRun: 25, defaultExpiryDays: 30 },
  },
  /* <<< end WS-F */
  //
  /* >>> homepage UI/UX upgrade (docs/homepage-uiux-2026-10) */
  homeDiscovery: {
    description:
      "Home page layout (docs/homepage-uiux-2026-10). On: the product-discovery home — search with suggestions, hero banners (Admin → Home banners), categories, shops near you, Buy again / Popular in your area, Sell and Deliver links — with account items in the header menu and, on phones, a side drawer, bottom navigation and a floating cart bar. Off: the previous Tile Board home returns (nothing else changes). bannerSeconds: how long each banner shows before the next.",
    schema: z.object({ enabled: z.boolean(), bannerSeconds: int(3, 30) }),
    defaults: { enabled: true, bannerSeconds: 6 },
  },
  /* <<< end homepage UI/UX upgrade */
  //
  /* >>> gig worker flow (docs/gig-worker-2026-10) */
  riderVerification: {
    description:
      "Delivery partner verification (gig worker flow, docs/gig-worker-2026-10). gateAvailability — on: a partner can switch to Active or Ready only once their PAN and Aadhaar are Verified and, with requirePoliceVerification, their police verification form and, with requireCharacterCertificate, their character certificate are Approved (owner, 01-Dec-2026: both off — a partner may upload them but they are not needed; turn either on to require it again), unless an admin overrides it for that partner; off: approved partners go online as before. maxDocumentBytes — largest police verification form or character certificate (PDF, JPG or PNG). aadhaarOtpMaxAttempts — wrong Aadhaar OTPs before the partner must ask for a new one (legacy OTP method only). aadhaarMethod — \"off\" (owner, 23-Dec-2026: Aadhaar verification disabled for now; gokesari.com starts here, migration 0262): no Aadhaar check is offered or needed, KYC is complete with the PAN alone, and Aadhaar checks already Verified stay on file; \"digilocker\": the partner shares their Aadhaar from DigiLocker (signs in there with an Aadhaar OTP); \"okyc_legacy\": the old OTP check (offline e-KYC), which Sandbox.co.in has discontinued — keep it only for a vendor that still offers it. Checks already Verified stay valid either way. digilockerProvider — \"cashfree\" (default, owner 23-Dec-2026: KYC through Cashfree only): DigiLocker through Cashfree's DigiLocker API with the Cashfree Verification keys (no keys, or DigiLocker not activated on the Cashfree account: the check waits for an admin); \"kyc_provider\": DigiLocker through KYC_PROVIDER (Sandbox.co.in; Gridlines has none, so the check waits for an admin); \"mock\": a local fake DigiLocker page with Approve / Deny / Expire buttons, for test.gokesari.com and local work (refused on gokesari.com).",
    schema: z.object({
      gateAvailability: z.boolean(),
      requirePoliceVerification: z.boolean(),
      requireCharacterCertificate: z.boolean(),
      maxDocumentBytes: int(100_000, 20_000_000),
      aadhaarOtpMaxAttempts: int(1, 10),
      aadhaarMethod: z.enum(["digilocker", "okyc_legacy", "off"]),
      digilockerProvider: z.enum(["cashfree", "kyc_provider", "mock"]),
    }),
    defaults: {
      gateAvailability: true,
      requirePoliceVerification: false,
      requireCharacterCertificate: false,
      maxDocumentBytes: 5_000_000,
      aadhaarOtpMaxAttempts: 3,
      aadhaarMethod: "digilocker",
      digilockerProvider: "cashfree",
    },
  },
  /* >>> identity verification (docs/identity-verification-2026-11) */
  identityVerification: {
    description:
      "One-time identity verification of customers and shop owners, used only while its switch is on (Admin → Identity verification: identity_verification_customers_enabled for customers, identity_verification_shop_owners_enabled for shop owners). LEGAL ADVICE IS PENDING: Aadhaar may be used only voluntarily and only through a licensed KYC provider (GoKesari has no UIDAI licence) — confirm the wording, the retention period and the gates with a lawyer before turning either switch on at gokesari.com. allowedMethods — \"aadhaar_or_alternative\" (default): Aadhaar by DigiLocker is offered first and PAN is always offered instead; \"aadhaar_only\": only Aadhaar by DigiLocker (the voluntary-use requirement makes this risky; keep the default unless a lawyer says otherwise). sellerGraceDays — days an existing shop owner has, from when they are first asked, before their shops stop accepting new orders (orders already taken are unaffected). nameMatchThreshold — 0–100: at or above it the verified name counts as the account's (customers) or the shop owner's / registered name (shop owners); below it the check waits for an admin in Admin → Identity verification. provider — \"cashfree\" (default, owner 23-Dec-2026: all checks to Cashfree): Cashfree's DigiLocker Aadhaar and Cashfree PAN; \"kyc_provider\": KYC_PROVIDER's adapter (Sandbox.co.in: DigiLocker Aadhaar and PAN); \"mock\": a local fake DigiLocker page and fake PAN answers, refused on gokesari.com. Off production (test.gokesari.com, local work) the mock is always used, whatever this says, so no real Aadhaar is ever checked there.",
    schema: z.object({
      allowedMethods: z.enum(["aadhaar_or_alternative", "aadhaar_only"]),
      sellerGraceDays: int(0, 365),
      nameMatchThreshold: int(50, 100),
      provider: z.enum(["cashfree", "kyc_provider", "mock"]),
    }),
    defaults: {
      allowedMethods: "aadhaar_or_alternative",
      sellerGraceDays: 30,
      nameMatchThreshold: 80,
      provider: "cashfree",
    },
  },
  /* <<< identity verification */
  riderZoning: {
    description:
      "Delivery zoning (gig worker flow): an order is offered only to a Ready partner whose live location is within radiusKm of both the pickup (the shop) and the delivery address — and, for the pickup, within the partner's own operating radius. Uses the partner's live location, never the registration address; a location older than maxLocationAgeMinutes is not live, so the partner gets no new offers until the phone sends a fresh one. Each location update re-checks the partner's open offers and withdraws any that are now out of range. Off: the shop-only radius check of before.",
    schema: z.object({
      enabled: z.boolean(),
      radiusKm: z.number().min(3).max(5),
      maxLocationAgeMinutes: int(1, 240),
    }),
    defaults: { enabled: true, radiusKm: 5, maxLocationAgeMinutes: 15 },
  },
  shopStaffDuty: {
    description:
      "Shop delivery staff on duty (docs/shop-staff-duty-2026-11). On: a shop's own delivery person signs in with the mobile number the shop saved for them and opens Delivery staff → My duty (/delivery-staff/duty) to switch On duty / Off duty, like the GoKesari rider's Online switch. Going on duty needs the phone's location, and the page keeps sending it while on duty. A person whose last location is older than maxLocationAgeMinutes is taken off duty automatically (every-minute cron) and is not counted as available — for own-delivery allocation and the delivery options list. The shop owner's Delivery staff page shows who is on duty, since when and how fresh the location is; the owner can still take someone off duty, but only the person can put themselves on duty. Off: the shop owner's On duty / Off duty buttons as before (no location needed).",
    schema: z.object({ enabled: z.boolean(), maxLocationAgeMinutes: int(1, 240) }),
    defaults: { enabled: false, maxLocationAgeMinutes: 15 },
  },
  orderCompletion: {
    description:
      "Order completion (gig worker flow, feature 11). On: once a delivery is confirmed (the rider's delivered step, a shop's own delivery, or an operator's confirmation) the order is marked Completed and the customer and the shop each get a confirmation in the app, as a push notification (rule push) and as an SMS (when an SMS provider is set up). The order's status stays Delivered for returns, ratings, invoices and refunds. Off: delivered orders are not marked completed and no completion message is sent.",
    schema: z.object({ enabled: z.boolean(), push: z.boolean(), sms: z.boolean() }),
    defaults: { enabled: true, push: true, sms: true },
  },
  /* <<< end gig worker flow */
  /* >>> billing v2 (docs/billing) */
  billing: {
    description:
      "Billing v2 money flow and the switches for the CA's open questions (docs/billing/DECISIONS.md). Used only while the billing_v2 feature flag is on. collectorByMode: who receives the customer's money for each payment mode (PLATFORM = GoKesari, SHOP = the shop) — this decides TCS and TDS. tcsWhenShopCollects / tdsWhenShopCollects (CA Q1): GoKesari still collects TCS / deducts TDS on an order whose cash the shop took (stricter default: on). shopDeliveryIsShopSupply (CA Q3): the shop's own delivery is the shop's supply on its own invoice, not GoKesari's under s.9(5). compositionInterStateAllowed: a composition shop may take orders from another state (law: no, for goods). panOnlyServiceRule (CA Q5): ALLOW lists PAN-only professional firms with a bill of supply; HOLD keeps them out of the marketplace until the CA confirms. deliveryInvoicePrefix: series of GoKesari's own s.9(5) delivery-fee invoices to customers (GKS/2627/000001, at most 16 characters).",
    schema: z.object({
      collectorByMode: z.object({
        ONLINE_PREPAID: z.enum(["PLATFORM", "SHOP"]),
        WALLET_PREPAID: z.enum(["PLATFORM", "SHOP"]),
        COD_PLATFORM_RIDER: z.enum(["PLATFORM", "SHOP"]),
        COD_SHOP: z.enum(["PLATFORM", "SHOP"]),
        PICKUP_PAID_AT_SHOP: z.enum(["PLATFORM", "SHOP"]),
      }),
      tcsWhenShopCollects: z.boolean(),
      tdsWhenShopCollects: z.boolean(),
      shopDeliveryIsShopSupply: z.boolean(),
      compositionInterStateAllowed: z.boolean(),
      panOnlyServiceRule: z.enum(["ALLOW", "HOLD"]),
      /** Series of GoKesari's s.9(5) delivery-fee invoices to customers: "GKS/2627/000001". */
      deliveryInvoicePrefix: z.string().regex(/^[A-Z0-9]{1,4}$/, "1–4 capital letters or digits."),
      /** CMP-08: composition tax on turnover, basis points (traders / manufacturers 1%, restaurants 5%). */
      compositionRateBp: int(0, 1000),
      compositionRestaurantRateBp: int(0, 1000),
    }),
    defaults: {
      collectorByMode: {
        ONLINE_PREPAID: "PLATFORM",
        WALLET_PREPAID: "PLATFORM",
        COD_PLATFORM_RIDER: "PLATFORM",
        COD_SHOP: "SHOP",
        PICKUP_PAID_AT_SHOP: "SHOP",
      },
      tcsWhenShopCollects: true,
      tdsWhenShopCollects: true,
      shopDeliveryIsShopSupply: true,
      compositionInterStateAllowed: false,
      panOnlyServiceRule: "HOLD",
      deliveryInvoicePrefix: "GKS",
      compositionRateBp: 100,
      compositionRestaurantRateBp: 500,
    },
  },
  /* <<< billing v2 */
  /* >>> docs/smart-shopping-2026-11: photo shopping list, add product by photo, WhatsApp orders */
  smartShopping: {
    description:
      "Photo shopping list → wishlist → shop price comparison (customers) and Add product by photo (shop owners). AI reading of photos goes through the provider named here; photos are kept privately and deleted after the retention period.",
    schema: z.object({
      /** Which AI vision provider reads photos. "off" disables both features' AI step. */
      aiProvider: z.enum(["claude", "off"]),
      /** Empty = the code default model of the provider. */
      aiModel: z.string().max(80),
      /** Price comparison radius around the customer, km. */
      comparisonRadiusKm: z.number().min(0.5).max(50),
      /** At most this many shops are compared (nearest first). */
      maxShopsCompared: int(2, 40),
      /** List and product photos are deleted this many days after upload. */
      photoRetentionDays: int(1, 365),
      /** AI reads per user per day (list scans + product photos + voice parses). */
      aiCallsPerUserPerDay: int(1, 500),
      /** A matched product below this confidence (0–100) is highlighted for the user to check. */
      lowConfidenceBelow: int(0, 100),
      maxPagesPerScan: int(1, 10),
      maxPhotosPerProduct: int(1, 4),
      maxUploadMb: int(1, 25),
    }),
    defaults: {
      aiProvider: "claude",
      aiModel: "",
      comparisonRadiusKm: 3,
      maxShopsCompared: 15,
      photoRetentionDays: 30,
      aiCallsPerUserPerDay: 40,
      lowConfidenceBelow: 75,
      maxPagesPerScan: 6,
      maxPhotosPerProduct: 4,
      maxUploadMb: 10,
    },
  },
  whatsappShopOrders: {
    description:
      "New orders sent to the shop owner's WhatsApp (Meta WhatsApp Business Cloud API) with Accept / Reject buttons, and status follow-ups. Template names must match templates approved in Meta Business Manager. Per-shop on/off is in the shop's WhatsApp settings.",
    schema: z.object({
      newOrderTemplate: z.string().max(120),
      statusUpdateTemplate: z.string().max(120),
      testMessageTemplate: z.string().max(120),
      templateLanguage: z.string().max(10),
      maxStaffNumbers: int(0, 10),
      /** If a WhatsApp send fails, also send in-app, SMS and e-mail. */
      fallbackOnFailure: z.boolean(),
    }),
    defaults: {
      newOrderTemplate: "gk_new_order",
      statusUpdateTemplate: "gk_order_update",
      testMessageTemplate: "gk_number_check",
      templateLanguage: "en",
      maxStaffNumbers: 3,
      fallbackOnFailure: true,
    },
  },
  whatsappCustomer: {
    description:
      "Customer updates and shopping on WhatsApp (docs/customer-whatsapp-2026-11; flag whatsapp_customer_enabled). `enabled` switches the template updates on; each update type names its Meta-approved template (empty = not sent on WhatsApp). Every template takes three body parameters: {{1}} title, {{2}} message, {{3}} link. Sent only to customers who opted in (My Profile, or START on WhatsApp).",
    schema: z.object({
      /** Template updates (order, payment, delivery, refund, renewal). The chat works whenever the flag is on. */
      enabled: z.boolean(),
      templateLanguage: z.string().max(10),
      templates: z.object({
        ORDER_PLACED: z.string().max(120),
        ORDER_CONFIRMED: z.string().max(120),
        PAYMENT_RECEIVED: z.string().max(120),
        ORDER_STATUS: z.string().max(120),
        OUT_FOR_DELIVERY: z.string().max(120),
        DELIVERED: z.string().max(120),
        CANCELLED: z.string().max(120),
        REFUND_ISSUED: z.string().max(120),
        SUBSCRIPTION_RENEWAL: z.string().max(120),
      }),
      /** Chat: inbound messages per phone per minute; above it the bot answers once and then stays quiet. */
      rateLimitPerMinute: int(1, 120),
      /** Chat: a session (results, cart) is forgotten this long after the last message. */
      sessionTtlMinutes: int(5, 1440),
      /** Chat: the checkout link works this long, once. */
      checkoutLinkTtlMinutes: int(5, 1440),
      /** Chat: search results offered per search (WhatsApp lists show at most 10). */
      maxResults: int(1, 10),
      /** Chat: the largest quantity one line may have. */
      maxQuantity: int(1, 100),
    }),
    defaults: {
      enabled: false,
      templateLanguage: "en",
      templates: {
        ORDER_PLACED: "gk_cust_order_placed",
        ORDER_CONFIRMED: "gk_cust_order_confirmed",
        PAYMENT_RECEIVED: "gk_cust_payment_received",
        ORDER_STATUS: "gk_cust_order_status",
        OUT_FOR_DELIVERY: "gk_cust_out_for_delivery",
        DELIVERED: "gk_cust_delivered",
        CANCELLED: "gk_cust_order_cancelled",
        REFUND_ISSUED: "gk_cust_refund_issued",
        SUBSCRIPTION_RENEWAL: "gk_cust_subscription_renewal",
      },
      rateLimitPerMinute: 20,
      sessionTtlMinutes: 60,
      checkoutLinkTtlMinutes: 30,
      maxResults: 5,
      maxQuantity: 20,
    },
  },
  voicePriceAssistant: {
    description:
      "Shop owners change prices and offers by voice (docs/smart-shopping-2026-11/FEATURE4_VOICE_PRICE_OFFERS.md). GoKesari shows what it understood and publishes only after the owner confirms.",
    schema: z.object({
      /** An offer said without an end ("10% off") runs this many days, today included. */
      defaultOfferDays: int(1, 90),
      /** A new price this much lower than today's (percent) gets a "check the price" warning before confirming. */
      bigDropWarnPercent: int(10, 95),
      /** A new price more than this many times today's gets a "check the price" warning (catches "9000" for "90" when there is no MRP). */
      bigRiseWarnTimes: int(2, 20),
      /** A spoken product name is taken without asking when its match score is at least this (0–100). */
      autoPickScore: int(30, 100),
    }),
    defaults: {
      defaultOfferDays: 7,
      bigDropWarnPercent: 50,
      bigRiseWarnTimes: 3,
      autoPickScore: 60,
    },
  },
  /* <<< smart-shopping */
  /* >>> hdms-2026-11 (delivery management) — add entries below this line only */
  deliveryAllocation: {
    description:
      "Delivery allocation engine (docs/hdms-2026-11; needs flag hdms_enabled). Order of preference between the shop's own riders, GoKesari riders and external delivery partners (default since 11-Dec-2026: shop's own delivery if chosen, else partners such as Shiprocket Quick, no GoKesari riders — the shop delivers when no partner can take the order); when to fall back to a partner; how quotes are compared (fee, ETA, reliability — never price alone); and the promised ETA by distance shown to customers. Partners are tried only if enabled in Admin → Delivery → Providers and their zone is active.",
    schema: z.object({
      /** Channels in order of preference. EXTERNAL means every enabled partner, by priority (lower first), then score. */
      channelOrder: z.array(z.enum(["SHOP_RIDER", "GOKESARI_RIDER", "EXTERNAL"])).min(1).max(3),
      /** Book a partner after this many failed GoKesari rider attempts (0 = as soon as nobody is free). */
      externalAfterRiderAttempts: int(0, 50),
      /** Score weights (any scale; normalised). */
      weightFee: z.number().min(0).max(100),
      weightEta: z.number().min(0).max(100),
      weightReliability: z.number().min(0).max(100),
      /** A partner with reliability below this (percent) is skipped. */
      minReliabilityPercent: int(0, 100),
      /** How long to wait for all partner quotes (ms). */
      quoteTimeoutMs: int(500, 30_000),
      /** Circuit breaker: this many failures in a row stop calls to the partner for cooldownSeconds. */
      circuitFailureThreshold: int(1, 50),
      circuitCooldownSeconds: int(10, 3600),
      /** Promised ETA bands by distance (km upper bound → minutes). Used when no better estimate is known. */
      etaBands: z.array(z.object({ upToKm: z.number().min(0.5).max(50), minMinutes: int(5, 240), maxMinutes: int(5, 300) })).min(1).max(10),
      /** Extra minutes on top of the shop's preparation time before pickup. */
      pickupBufferMinutes: int(0, 60),
    }),
    defaults: {
      // Owner 11-Dec-2026: partner first (Shiprocket Quick…), no GoKesari riders; the shop delivers when it chose its
      // own delivery or no partner can take the order. Add GOKESARI_RIDER back to use GoKesari riders again.
      channelOrder: ["SHOP_RIDER", "EXTERNAL"],
      externalAfterRiderAttempts: 3,
      weightFee: 40,
      weightEta: 40,
      weightReliability: 20,
      minReliabilityPercent: 60,
      quoteTimeoutMs: 6000,
      circuitFailureThreshold: 5,
      circuitCooldownSeconds: 300,
      etaBands: [
        { upToKm: 2, minMinutes: 20, maxMinutes: 35 },
        { upToKm: 4, minMinutes: 30, maxMinutes: 45 },
        { upToKm: 6, minMinutes: 40, maxMinutes: 60 },
      ],
      pickupBufferMinutes: 5,
    },
  },
  /* <<< hdms-2026-11 */
  /* >>> delivery-partner-hub-2026-11 */
  deliveryChoice: {
    description:
      "How the delivery options list picks \"Best\" (docs/delivery-partner-hub-2026-11; flag delivery_options_compare_enabled). mode: BALANCED ranks by price, time and reliability with the deliveryAllocation weights; CHEAPEST or FASTEST rank by that alone. preferOwnRiders: a free GoKesari rider is Best unless a partner is cheaper by more than ownRiderMarginPaise AND ownRiderMarginPercent. preferShopRiders: when the shop delivers with its own staff and one is on duty, that is Best. autoPickMinutes: if the shop does not choose, Best is booked after this many minutes (0 = never automatically). shopCanChoose: false books Best at once without showing the list. Partner costs are live quotes; a GoKesari rider's cost is the rider pay plan for the distance.",
    schema: z.object({
      mode: z.enum(["BALANCED", "CHEAPEST", "FASTEST"]),
      preferOwnRiders: z.boolean(),
      ownRiderMarginPaise: int(0, 100_000),
      ownRiderMarginPercent: int(0, 100),
      preferShopRiders: z.boolean(),
      autoPickMinutes: int(0, 60),
      shopCanChoose: z.boolean(),
      /** How long a shown list stays valid before prices are asked again. */
      quoteValidMinutes: int(1, 60),
    }),
    defaults: {
      mode: "BALANCED",
      preferOwnRiders: true,
      ownRiderMarginPaise: 1000,
      ownRiderMarginPercent: 20,
      preferShopRiders: true,
      autoPickMinutes: 3,
      shopCanChoose: true,
      quoteValidMinutes: 10,
    },
  },
  deliveryPartnerSetup: {
    description:
      "Admin → Delivery → Partners (docs/delivery-partner-hub-2026-11). requireSecondAdmin: a changed partner API setup goes live only when a different admin approves it (recommended). Credentials, coverage, priority and the on/off switch are separate and audited.",
    schema: z.object({ requireSecondAdmin: z.boolean() }),
    defaults: { requireSecondAdmin: true },
  },
  /* <<< delivery-partner-hub-2026-11 */
  /* >>> pico-xpress-2026-11 */
  picoXpress: {
    description:
      "Pico Xpress, the gokesari.com delivery partner (docs/pico-xpress-2026-11; flag delivery_partner_picoxpress_enabled). AWB pool: refilled from Pico when fewer than awbRefillThreshold numbers are left (checked at every booking), awbFetchBatch at a time (max 1,000). billTo: AGTCI's billing address and GSTIN sent on every shipment. Pickup type per shop type (RETAIL_STORE, DARK_STORE, WAREHOUSE, MALL_STORE). Box weight used when products have no weight. nonGstShops: HIDE_OPTION hides Pico for shops registered with PAN only (Pico needs the pickup GSTIN); USE_AGTCI_GSTIN sends AGTCI's GSTIN instead — use only after Pico confirms it in writing. Above ewayBillThresholdPaise the shop must give the Part-A e-way bill number. cancelReasons: the reasons operations choose from. webhookIpAllowlist: only these addresses may call the webhooks (empty = any IP, token still required). Pico sends from 4.187.148.44 (sandbox → test.gokesari.com) and 4.188.191.141 (production → gokesari.com).",
    schema: z.object({
      awbRefillThreshold: int(0, 10_000),
      awbFetchBatch: int(1, 1000),
      nonGstShops: z.enum(["HIDE_OPTION", "USE_AGTCI_GSTIN"]),
      billTo: z.object({
        representativePersonName: z.string().trim().min(2).max(80),
        unitName: z.string().trim().min(2).max(120),
        contactNumPrimary: z.string().regex(/^[6-9]\d{9}$/, "10-digit mobile number"),
        gstNumber: z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "15-character GSTIN"),
        addressLine1: z.string().trim().min(3).max(120),
        addressLine2: z.string().trim().min(3).max(120),
        city: z.string().trim().min(2).max(60),
        state: z.string().trim().min(2).max(60),
        pincode: z.string().regex(/^\d{6}$/, "6-digit PIN code"),
      }),
      defaultPickupType: z.enum(["RETAIL_STORE", "DARK_STORE", "WAREHOUSE", "MALL_STORE"]),
      pickupTypeByShopType: z.record(z.string(), z.enum(["RETAIL_STORE", "DARK_STORE", "WAREHOUSE", "MALL_STORE"])),
      defaultBoxWeightGrams: int(50, 50_000),
      boxWeightGramsByShopType: z.record(z.string(), int(50, 50_000)),
      maxBoxes: int(1, 20),
      ewayBillThresholdPaise: int(0, 100_000_000),
      cancelReasons: z.array(z.string().trim().min(3).max(120)).min(1).max(20),
      webhookIpAllowlist: z.array(z.string().trim().min(3).max(64)).max(50),
    }),
    defaults: {
      awbRefillThreshold: 200,
      awbFetchBatch: 500,
      nonGstShops: "HIDE_OPTION",
      billTo: {
        representativePersonName: "GoKesari Accounts",
        unitName: LEGAL_ENTITY.legalName,
        contactNumPrimary: LEGAL_ENTITY.grievanceOfficer.phone,
        gstNumber: LEGAL_ENTITY.gstin,
        addressLine1: "Flat No B-1102, Yin Yang CHS",
        addressLine2: "Opp EoN IT Park Phase II, Kharadi",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411014",
      },
      defaultPickupType: "RETAIL_STORE",
      pickupTypeByShopType: {},
      defaultBoxWeightGrams: 1000,
      boxWeightGramsByShopType: {},
      maxBoxes: 10,
      ewayBillThresholdPaise: 5_000_000,
      cancelReasons: [
        "Customer cancelled the order",
        "Shop cannot fulfil the order",
        "Wrong shipment details",
        "Shop switched to another delivery option",
        "Duplicate booking",
        "Rider did not arrive in time",
      ],
      webhookIpAllowlist: [],
    },
  },
  /* <<< pico-xpress-2026-11 */
  accountDeletion: {
    description:
      "Self-service account deletion (docs/account-deletion-2026-11; owner 23-Nov-2026). coolingOffDays: after the person confirms, the account is hidden (cannot sign in except to restore it, not shown to anyone else; admins see it as \"Under cooling period\") and is anonymised by the daily job this many days later (90 = 3 months). retentionYears: how long each class of record that is kept after deletion must be held, as per law — Income-tax Act s.44AA + Rule 6F (books, 8 years from the end of the assessment year; TDS records), CGST Act s.36 (72 months from the annual return due date), the longer one applying; DPDP Act 2023 s.8(7) requires erasure once the purpose is served unless a law requires retention. Informational for now: no job purges retained records yet (needs owner / legal sign-off).",
    schema: z.object({
      coolingOffDays: int(1, 365),
      retentionYears: z.object({
        /** GST invoices, credit notes, platform / billing documents, GST returns data. */
        TAX_GST_INVOICES: int(1, 20),
        /** Payments, payment intents, refunds, bank refunds, wallet ledger. */
        PAYMENTS_WALLET: int(1, 20),
        /** TDS (s.194C / 194-O) and TCS records, certificates, ledgers and accounting entries. */
        TDS_TCS_LEDGERS: int(1, 20),
        /** Rider PAN / KYC / documents and earnings and payouts used for TDS. */
        RIDER_KYC_TDS: int(1, 20),
        /** Orders and their address snapshots, returns, disputes, grievances (consumer law; kept with the invoices). */
        ORDERS_CONSUMER: int(1, 20),
        /** Audit log, consent trail and the deletion request itself (proof of what was done). */
        AUDIT_CONSENT: int(1, 20),
      }),
    }),
    defaults: {
      coolingOffDays: 90,
      retentionYears: {
        TAX_GST_INVOICES: 8,
        PAYMENTS_WALLET: 8,
        TDS_TCS_LEDGERS: 8,
        RIDER_KYC_TDS: 8,
        ORDERS_CONSUMER: 8,
        AUDIT_CONSENT: 8,
      },
    },
  },
  /* >>> docs/flows-v3 (wave 1, flag flow_f17): used only while the flag is on. */
  supportFlows: {
    description:
      "Flow spec v3, F17 support (docs/flows-v3/wave1.md; used only while the feature flag flow_f17 is on). autoAssign: a new ticket goes to the least-loaded person named in Admin → Support → Routing for its category and the shop's district (no match: the manual queue, as before). ccAreaDealer: the dealer the shop is attributed to sees the shop's tickets (read-only) and is told when one opens. firstResponseWorkingHours: the first reply is due within this many working hours (workingDays, 0 = Sunday … 6 = Saturday, from workdayStartHour to workdayEndHour, India time), never later than the statutory help-desk acknowledgement deadline; the hourly help-desk job escalates a miss as before. reopenWithinDays: the requester may reopen a resolved or closed ticket within this many days of its resolution. recoveryPerIpPerHour: how many account-recovery requests one address may send in an hour.",
    schema: z.object({
      autoAssign: z.boolean(),
      ccAreaDealer: z.boolean(),
      firstResponseWorkingHours: int(1, 48),
      workingDays: z.array(int(0, 6)).min(1).max(7),
      workdayStartHour: int(0, 23),
      workdayEndHour: int(1, 24),
      reopenWithinDays: int(1, 60),
      recoveryPerIpPerHour: int(1, 50),
    }),
    defaults: {
      autoAssign: true,
      ccAreaDealer: true,
      // DEFAULT – confirm with Sanjay: first response within 4 working hours, Monday–Saturday 10:00–19:00 IST.
      firstResponseWorkingHours: 4,
      workingDays: [1, 2, 3, 4, 5, 6] as number[],
      workdayStartHour: 10,
      workdayEndHour: 19,
      // DEFAULT – confirm with Sanjay: reopen within 7 days of resolution (closed tickets included).
      reopenWithinDays: 7,
      // DEFAULT – confirm with Sanjay: 3 recovery requests per address per hour.
      recoveryPerIpPerHour: 3,
    },
  },
  /* <<< docs/flows-v3 */
  /* >>> docs/flows-v3/wave3.md (flags flow_f4, flow_f5, flow_f6): read only while the matching flag is on. */
  shopFlowsV3: {
    description:
      "Flow spec v3, wave 3 (docs/flows-v3/wave3.md; each switch is read only while its feature flag is on; off, the site behaves as before). flow_f4 — askContactAtRegistration: the onboarding v2 agreement step offers two optional fields, the shop's WhatsApp number and its payment QR (saved to the shop's settings, used on the welcome-kit banner); agreementEmailOnAcceptance: the seller agreement accepted at registration is e-mailed at once in English, Marathi and Hindi (the signed PDFs when the agreements engine made them, else an e-mail with links to the terms). flow_f5 — registrationLicencesToRegister: a licence entered, uploaded or scanned at an onboarding v2 registration is copied into the shop's licence register (as submitted; as approved once verified) when the shop is created and when GoKesari's team decides it, and the daily documents follow-up back-fills shops created before; a licence promised at registration and given later is marked given. flow_f6 — subscriptionStartsAtGoLive: a new shop's first 12-month period starts the day it goes live instead of the day its fee was paid (shops already live are unchanged); remindersAndRenewalOn: expiry reminders (with the payment link) and online renewal run even when rule shopMembership has them off.",
    schema: z.object({
      askContactAtRegistration: z.boolean(),
      agreementEmailOnAcceptance: z.boolean(),
      registrationLicencesToRegister: z.boolean(),
      subscriptionStartsAtGoLive: z.boolean(),
      remindersAndRenewalOn: z.boolean(),
    }),
    defaults: {
      // Owner, 27-Nov-2026: WhatsApp number and payment QR asked at registration, both optional.
      askContactAtRegistration: true,
      // Owner, 27-Nov-2026: the accepted agreement is e-mailed in three languages on acceptance.
      agreementEmailOnAcceptance: true,
      // Owner, 27-Nov-2026: a licence given at registration is never chased again.
      registrationLicencesToRegister: true,
      // Owner, 27-Nov-2026: the 1-year subscription starts at go-live.
      subscriptionStartsAtGoLive: true,
      // DEFAULT – confirm with Sanjay: with flow_f6 on, expiry reminders and online renewal run whatever rule
      // shopMembership says (spec F6 steps 2-4); switch this off to leave them to rule shopMembership.
      remindersAndRenewalOn: true,
    },
  },
  /* <<< docs/flows-v3/wave3.md */
  /* >>> docs/flows-v3 (wave 5, flags flow_f11 / flow_f15 / flow_f18): used only while the matching flag is on. */
  flowsWave5: {
    description:
      "Flow spec v3, wave 5 (docs/flows-v3/wave5.md; each setting is used only while its feature flag is on). recoveryWindowMinutes (flow_f18): after the code to the working mobile or e-mail is accepted, how long the person has to set the new one. recoveryPerIpPerHour (flow_f18): how many recovery attempts one address may start in an hour. closureSmsCode (flow_f18): account closure also asks a code sent by SMS to the verified mobile (where SMS codes can be sent). societyRiderSuspendMaxDays (flow_f15): the longest a society may pause a rider at once. newSocietiesExclusiveRiders (flow_f15): a society that applies while the flag is on lets only its approved riders deliver there (once it has any). riderPhotoAtApproval (flow_f11): an application without a profile photo cannot be approved.",
    schema: z.object({
      recoveryWindowMinutes: int(5, 60),
      recoveryPerIpPerHour: int(1, 50),
      closureSmsCode: z.boolean(),
      societyRiderSuspendMaxDays: int(1, 365),
      newSocietiesExclusiveRiders: z.boolean(),
      riderPhotoAtApproval: z.boolean(),
    }),
    defaults: {
      // DEFAULT – confirm with Sanjay: 15 minutes to finish a recovery after the first code.
      recoveryWindowMinutes: 15,
      // DEFAULT – confirm with Sanjay: 5 recovery starts per address per hour.
      recoveryPerIpPerHour: 5,
      closureSmsCode: true,
      // DEFAULT – confirm with Sanjay: a society may pause a rider for up to 90 days at a time.
      societyRiderSuspendMaxDays: 90,
      newSocietiesExclusiveRiders: true,
      riderPhotoAtApproval: true,
    },
  },
  /* <<< docs/flows-v3 wave 5 */
  /* >>> docs/ux-audit-2026-11 (owner brief 29-Nov-2026): customer + seller UX audit fixes. All off = the site as before. */
  uxAudit2026: {
    description:
      "UX audit fixes (docs/ux-audit-2026-11). shopVisibility: Shops near you, category pages and search list a shop only when it has at least minVisibleItems priced, in-stock items; the rest appear under \"Coming soon\" (the shop's own page and QR still work). showOutOfStock: out-of-stock items are shown greyed at the end of a shop's list instead of hidden. stockSwitch: products added without a quantity start in stock (quantity optional), and Seller Central home asks the owner to mark hidden (stock 0) items in stock and to price unpriced ones. checkoutPayments: pickup-only shops show the shop address with Directions instead of a delivery note, and checkout explains why cash on delivery is not offered. searchAllShops: search covers every shop near the customer by default (\"Delivers to me\" is a filter), matches shop types and Hindi / Marathi words and common spellings, and offers nearby shops of the matching type on no results. homeCategoryCounts: home category tiles show only shop types with a visible shop nearby, with a count; Grocery covers kirana, supermarket and convenience stores. hideUnavailableBanners: banners whose feature is off or has no shop behind it are hidden. hideInternalLabels: shop grade badges and the owner's personal name are not shown to customers. hoursNotSet: a shop without opening hours shows \"Hours not set\" instead of \"Open now\". noIdentityBeforeFirstOrder: a customer's first order needs only the verified mobile, not the Aadhaar / PAN check (the shop-owner check is unchanged). cartInBottomNav: the phone's bottom navigation is Home · Categories · Cart · Orders · Account (Cart in place of Compare). oneProductsScreen: prices and stock are changed in one place, My products — Manage → Products opens it, and Inventory / Catalogue point there for prices (Inventory keeps stock levels and the ledger). onboardingSevenSteps: one 7-step list everywhere (mobile + e-mail, GST / PAN, fee, shop type + licences, address + pin + hours + photo, first products, live) and an \"Add your first products\" card on Seller Central until the shop has minVisibleItems items customers can add. shopPageActions: the shop page shows three tiles (open until, pickup / delivery time, how to pay) and Call · WhatsApp · Directions buttons (only the numbers the shopkeeper entered for customers, rule shopContact). compactShopList: on phones the Shops list opens as compact rows (about five shops on the first screen) and its filters stay on one swipeable row.",
    schema: z.object({
      shopVisibility: z.boolean(),
      minVisibleItems: int(1, 200),
      showOutOfStock: z.boolean(),
      stockSwitch: z.boolean(),
      checkoutPayments: z.boolean(),
      searchAllShops: z.boolean(),
      homeCategoryCounts: z.boolean(),
      hideUnavailableBanners: z.boolean(),
      hideInternalLabels: z.boolean(),
      hoursNotSet: z.boolean(),
      noIdentityBeforeFirstOrder: z.boolean(),
      cartInBottomNav: z.boolean(),
      oneProductsScreen: z.boolean(),
      onboardingSevenSteps: z.boolean(),
      shopPageActions: z.boolean(),
      compactShopList: z.boolean(),
    }),
    // Owner rule 25-Nov-2026: switches ON on the test site, OFF on gokesari.com until the owner says.
    defaults: {
      shopVisibility: false,
      minVisibleItems: 10,
      showOutOfStock: false,
      stockSwitch: false,
      checkoutPayments: false,
      searchAllShops: false,
      homeCategoryCounts: false,
      hideUnavailableBanners: false,
      hideInternalLabels: false,
      hoursNotSet: false,
      noIdentityBeforeFirstOrder: false,
      cartInBottomNav: false,
      oneProductsScreen: false,
      onboardingSevenSteps: false,
      shopPageActions: false,
      compactShopList: false,
    },
  },
  /* <<< docs/ux-audit-2026-11 */
  /**
   * Owner, 06-Dec-2026 ("for test.gokesari.com disable 2FA and make mobile number optional, let one mobile number be
   * used for multiple shops; only for test, not production"). docs/test-site-auth-relax-2026-12. Read through
   * testAuthRelaxed() (src/server/otp/test-auth-relax.ts), which ignores it on gokesari.com whatever its value.
   */
  testSiteAuthRelax: {
    description:
      "TEST SITE ONLY (test.gokesari.com; ignored on gokesari.com whatever its value). On: the mobile number is optional (orders and shop registration need no mobile and no mobile code), and several accounts may share one mobile number (signing in with a shared number is refused: use the e-mail). Needs the test database's unique index on users.phone_e164 replaced (docs/test-site-auth-relax-2026-12).",
    schema: z.object({ enabled: z.boolean() }),
    defaults: { enabled: false },
  },
} as const satisfies Record<string, { description: string; schema: z.ZodType; defaults: unknown }>;

export type RuleKey = keyof typeof RULES;
export type RuleValue<K extends RuleKey> = z.infer<(typeof RULES)[K]["schema"]>;
