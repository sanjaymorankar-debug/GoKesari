/**
 * Shop self-registration with auto-approval (Module 3,
 * docs/three-modules-2026-10/MODULE3_SELF_REGISTRATION.md).
 *
 *   1. checkReferralCode       — exists, active, not expired, within its usage
 *                                limit. An invalid code stops everything here:
 *                                no OTP, no payment. With the admin's setting
 *                                referral_required_shop OPTIONAL a registration
 *                                may carry no code at all (checkJoinReferral;
 *                                docs/nearby-referral-2026-10); one that is
 *                                entered is still checked.
 *   2. createRegistration      — OTP verified, code re-checked under a row lock,
 *                                PENDING_PAYMENT with the fee of the chosen
 *                                tier snapshotted and a slot held on the code.
 *   3. startRegistrationPayment — a gateway order for exactly that fee.
 *   4. processRegistrationPaymentEvent — from the gateway's server webhook only
 *                                (signature already verified by the route):
 *                                amount and currency must equal the fee, then
 *                                approveRegistration does everything in ONE
 *                                transaction: shop APPROVED, owner account,
 *                                receipt, referral redemption, shop wallet,
 *                                distributor commission, audit, event.
 *   Replays and concurrent deliveries approve once: registration row lock +
 *   status check, unique gateway payment id, conditional payment update,
 *   unique shop per registration, unique commission per registration, unique
 *   redemption per shop, event idempotency key.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import { z } from "zod";

import { parseIndianMobile } from "@/lib/contact";
import { cashfreeApiBase, getEnv, isPaymentGatewayLive } from "@/lib/env";
import { conflict, notFound, validationFailed } from "@/lib/errors";
import { formatPaise } from "@/lib/money";
import { PDF_LINE_WIDTH, textPdf, type PdfLine } from "@/lib/pdf";
import { placeholderEmailFor } from "@/lib/placeholder-email";
import { db, type DbClient } from "@/server/db";
import { queueShopWelcomeKit } from "@/server/shop-banner/welcome-kit";
import {
  distributors,
  distributorTypes,
  referralCodes,
  referralCommissions,
  referralRedemptions,
  registrationFeeTiers,
  registrationPayments,
  shopPayments,
  shopRegistrations,
  shops,
  users,
  wallets,
  type ReferralCode,
  type RegistrationPayment,
  type ShopRegistration,
} from "@/server/db/schema";
import { emitEvent } from "@/server/events/emit";
import { assertCashfreeEnvSafe } from "@/server/payments/cashfree-env";
import { isTextChannelAvailable, sendText } from "@/server/messaging/sms-whatsapp";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { uniqueSlug } from "@/server/services/catalogue";
import { recordConsent } from "@/server/services/consents";
import { acceptSellerUndertaking } from "@/server/services/seller-undertaking";
import { recordCurrentAcceptances } from "@/server/services/policy-versions";
import { grantRole } from "@/server/services/roles";
import { getRule } from "@/server/services/settings";
import { referralCodeUses } from "@/server/services/referrals";
import { isReferralRequired } from "@/server/services/referral-settings";
import { nextReference } from "@/server/services/shop-payments";
import { extendMembership, noteRegistrationPayment } from "@/server/services/shop-membership";
import { getOrCreateShopWallet } from "@/server/services/shop-wallet";
import { verifyRegistrationOtp } from "./otp";
import { recordShopAttributionSafely } from "@/server/dealers/attribution";

/* ---------------------------------------------------------------- helpers */

export const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
const normaliseCode = (raw: string) => raw.trim().toUpperCase();
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

function appOrigin(): string {
  return (getEnv().AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export function joinLink(token: string): string {
  return `${appOrigin()}/shop/join/${token}`;
}

export async function assertSelfRegistrationOpen(): Promise<void> {
  if (!(await getRule("selfRegistration")).enabled) {
    throw validationFailed("Shop self-registration is not open yet. Please contact GoKesari or a distributor.");
  }
  // docs/dual-auth-2026-11 (flag dual_auth): every shop owner needs a verified e-mail too, so a shop can no longer be
  // registered with a mobile number alone. The owner registers through Add my shop (mobile + e-mail codes).
  const { dualAuthInForce } = await import("@/server/dual-auth/policy");
  if (await dualAuthInForce()) {
    throw validationFailed("Registering a shop with a mobile number alone has stopped. Please use Add my shop on gokesari.com/shop/register: it verifies your mobile and e-mail.", {
      reason: "MOBILE_ONLY_REGISTRATION_CLOSED",
      redirectTo: "/shop/register",
    });
  }
}

export interface TierView {
  code: string;
  label: string;
  description: string | null;
  amountPaise: number;
}

export async function activeTiers(client: DbClient = db): Promise<TierView[]> {
  return client
    .select({ code: registrationFeeTiers.code, label: registrationFeeTiers.label, description: registrationFeeTiers.description, amountPaise: registrationFeeTiers.amountPaise })
    .from(registrationFeeTiers)
    .where(eq(registrationFeeTiers.isActive, true))
    .orderBy(asc(registrationFeeTiers.sortOrder));
}

/** Shops registered with the code plus unpaid registrations still holding a slot. */
export type ReferralProblem = "NOT_FOUND" | "INACTIVE" | "EXPIRED" | "LIMIT_REACHED";

const REFERRAL_MESSAGES: Record<ReferralProblem, string> = {
  NOT_FOUND: "This referral code is not valid. Check it with the person who gave it to you.",
  INACTIVE: "This referral code is not active.",
  EXPIRED: "This referral code has expired.",
  LIMIT_REACHED: "This referral code has already been used the maximum number of times.",
};

/** Why the code cannot be used now, or null when it can. */
async function referralProblem(code: ReferralCode | undefined, client: DbClient, ignoreRegistrationId?: string): Promise<ReferralProblem | null> {
  if (!code) return "NOT_FOUND";
  if (code.status !== "ACTIVE") return code.status === "EXPIRED" ? "EXPIRED" : "INACTIVE";
  if (code.expiresAt && code.expiresAt < today()) return "EXPIRED";
  if (code.maxUses != null) {
    let used = await referralCodeUses(code.id, client);
    if (ignoreRegistrationId) {
      const [own] = await client
        .select({ id: shopRegistrations.id })
        .from(shopRegistrations)
        .where(and(eq(shopRegistrations.id, ignoreRegistrationId), eq(shopRegistrations.status, "PENDING_PAYMENT"), gt(shopRegistrations.holdExpiresAt, new Date())));
      if (own) used -= 1;
    }
    if (used >= code.maxUses) return "LIMIT_REACHED";
  }
  return null;
}

export type ReferralCheck =
  | { ok: true; code: string; label: string | null; distributor: string | null; tiers: TierView[] }
  | { ok: false; reason: ReferralProblem; message: string };

/** Step 1: is the code usable? Same shape for every outcome; only the message differs. */
export async function checkReferralCode(raw: string): Promise<ReferralCheck> {
  const codeText = normaliseCode(raw);
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(codeText)) return { ok: false, reason: "NOT_FOUND", message: REFERRAL_MESSAGES.NOT_FOUND };
  const [code] = await db.select().from(referralCodes).where(eq(referralCodes.code, codeText));
  const problem = await referralProblem(code, db);
  if (problem) return { ok: false, reason: problem, message: REFERRAL_MESSAGES[problem] };
  let distributor: string | null = null;
  if (code!.distributorId) {
    const [d] = await db.select({ name: distributors.name, status: distributors.status }).from(distributors).where(eq(distributors.id, code!.distributorId));
    distributor = d?.status === "ACTIVE" ? d.name : null;
  }
  return { ok: true, code: code!.code, label: code!.label, distributor, tiers: await activeTiers() };
}

export const REFERRAL_REQUIRED_MESSAGE = "Enter the referral code from your distributor, or request one.";

/**
 * Step 1 with the admin's setting referral_required_shop: a blank code is
 * refused while it is MANDATORY and accepted (no code, the fee plans) while
 * it is OPTIONAL; an entered code is always checked.
 */
export async function checkJoinReferral(
  raw: string | null | undefined,
): Promise<ReferralCheck | { ok: true; code: null; label: null; distributor: null; tiers: TierView[] } | { ok: false; reason: "REQUIRED"; message: string }> {
  if ((raw ?? "").trim()) return checkReferralCode(raw!);
  if (await isReferralRequired("shop")) return { ok: false, reason: "REQUIRED", message: REFERRAL_REQUIRED_MESSAGE };
  return { ok: true, code: null, label: null, distributor: null, tiers: await activeTiers() };
}

/* ------------------------------------------------------------ registration */

export const createRegistrationSchema = z.object({
  shopName: z.string().trim().min(2, "Enter the shop's name.").max(100),
  mobile: z.string().trim().min(10).max(16),
  // Blank or absent only while referral_required_shop is OPTIONAL (checked in createRegistration).
  referralCode: z.union([z.string().trim().min(3).max(32), z.literal("")]).nullish(),
  tierCode: z.string().trim().min(2).max(32),
  otp: z.string().trim().min(4).max(8),
  acceptTerms: z.literal(true, { message: "Accept the seller terms to continue." }),
  // docs/seller-undertaking-2026-11: the fresh-goods undertaking, its own unticked box on the form.
  acceptUndertaking: z.literal(true, { message: "Accept the seller undertaking (fresh, non-expired, compliant goods) to continue." }),
});

export function parseMobileOrThrow(raw: string): { e164: string; national: string } {
  const parsed = parseIndianMobile(raw);
  if (!parsed.ok) throw validationFailed(parsed.error);
  return parsed;
}

/** Step 2: OTP checked, code re-checked under a lock, registration saved as PENDING_PAYMENT. Returns the private token (shown once). */
export async function createRegistration(
  input: z.infer<typeof createRegistrationSchema>,
  ip: string | null,
): Promise<{ token: string; registration: ShopRegistration }> {
  await assertSelfRegistrationOpen();
  const rules = await getRule("selfRegistration");
  const mobile = parseMobileOrThrow(input.mobile);
  // The code first: an invalid (or, while mandatory, missing) code stops here, before the OTP is used up.
  const referralText = (input.referralCode ?? "").trim();
  const pre = await checkJoinReferral(referralText);
  if (!pre.ok) throw validationFailed(pre.message, { reason: pre.reason, fields: { referralCode: pre.message } });
  const verifiedAt = await verifyRegistrationOtp(mobile.e164, input.otp);

  const token = randomBytes(32).toString("base64url");
  const registration = await db.transaction(async (tx) => {
    // No code: allowed only because the shop setting was OPTIONAL above.
    const [code] = referralText
      ? await tx.select().from(referralCodes).where(eq(referralCodes.code, normaliseCode(referralText))).for("update")
      : [];
    if (referralText) {
      const problem = await referralProblem(code, tx);
      if (problem) throw validationFailed(REFERRAL_MESSAGES[problem], { reason: problem });
    }
    const [tier] = await tx
      .select()
      .from(registrationFeeTiers)
      .where(and(eq(registrationFeeTiers.code, input.tierCode.toUpperCase()), eq(registrationFeeTiers.isActive, true)));
    if (!tier || tier.amountPaise <= 0) throw validationFailed("Choose one of the fee plans shown.");
    const [{ pending }] = await tx
      .select({ pending: count() })
      .from(shopRegistrations)
      .where(and(eq(shopRegistrations.mobileE164, mobile.e164), eq(shopRegistrations.status, "PENDING_PAYMENT"), gt(shopRegistrations.holdExpiresAt, new Date())));
    if (Number(pending) >= rules.maxPendingPerMobile) {
      throw conflict("This mobile number already has unpaid registrations. Pay or wait for them to lapse — the payment link was sent by SMS.");
    }
    let distributorId: string | null = null;
    if (code?.distributorId) {
      const [d] = await tx.select({ id: distributors.id, status: distributors.status }).from(distributors).where(eq(distributors.id, code.distributorId));
      distributorId = d?.status === "ACTIVE" ? d.id : null;
    }
    const [row] = await tx
      .insert(shopRegistrations)
      .values({
        tokenHash: hashToken(token),
        shopName: input.shopName,
        mobileE164: mobile.e164,
        mobileVerifiedAt: verifiedAt,
        referralCodeId: code?.id ?? null,
        distributorId,
        feeTierId: tier.id,
        feePaise: tier.amountPaise,
        holdExpiresAt: new Date(Date.now() + rules.holdHours * 3600_000),
        ipAddress: ip,
        lastLinkSentAt: new Date(),
      })
      .returning();
    await recordAudit(
      {
        action: AUDIT_ACTIONS.SHOP_SELF_REGISTRATION_STARTED,
        entityType: "shop_registration",
        entityId: row.id,
        newValue: { shopName: row.shopName, mobile: `******${mobile.national.slice(-4)}`, referralCode: code?.code ?? null, tier: tier.code, feePaise: tier.amountPaise },
        ipAddress: ip,
      },
      tx,
    );
    return row;
  });
  await sendText(
    "SMS",
    mobile.e164,
    `GoKesari: to finish registering ${registration.shopName}, pay ${formatPaise(registration.feePaise)} here: ${joinLink(token)}`,
    "registration-link",
  ).catch((e) => console.error("[registration] link SMS failed", e));
  return { token, registration };
}

export async function registrationByToken(token: string): Promise<ShopRegistration> {
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(token)) throw notFound("Registration");
  const [row] = await db.select().from(shopRegistrations).where(eq(shopRegistrations.tokenHash, hashToken(token)));
  if (!row) throw notFound("Registration");
  return row;
}

/** What the applicant's page shows. */
export async function registrationStatus(token: string) {
  const reg = await registrationByToken(token);
  const [tier] = await db.select().from(registrationFeeTiers).where(eq(registrationFeeTiers.id, reg.feeTierId));
  const [code] = reg.referralCodeId ? await db.select({ code: referralCodes.code }).from(referralCodes).where(eq(referralCodes.id, reg.referralCodeId)) : [];
  const [lastPayment] = await db
    .select()
    .from(registrationPayments)
    .where(eq(registrationPayments.shopRegistrationId, reg.id))
    .orderBy(desc(registrationPayments.createdAt))
    .limit(1);
  let shop: { id: string; registrationNumber: string; name: string } | null = null;
  let receipt: string | null = null;
  if (reg.shopId) {
    const [s] = await db.select({ id: shops.id, registrationNumber: shops.registrationNumber, name: shops.name }).from(shops).where(eq(shops.id, reg.shopId));
    shop = s ?? null;
    const [p] = await db.select({ reference: shopPayments.reference }).from(shopPayments).where(and(eq(shopPayments.shopId, reg.shopId), eq(shopPayments.paymentType, "REGISTRATION_FEE")));
    receipt = p?.reference ?? null;
  }
  return {
    status: reg.status,
    shopName: reg.shopName,
    mobile: `+91 ******${reg.mobileE164.slice(-4)}`,
    feePaise: reg.feePaise,
    tier: tier ? { code: tier.code, label: tier.label } : null,
    referralCode: code?.code ?? null,
    holdExpiresAt: reg.holdExpiresAt,
    lastPayment: lastPayment ? { status: lastPayment.status, failureReason: lastPayment.failureReason, createdAt: lastPayment.createdAt } : null,
    shop,
    receipt,
    gateway: isPaymentGatewayLive() ? ("CASHFREE" as const) : ("MOCK" as const),
  };
}

/* ----------------------------------------------------------------- payment */

export interface StartedPayment {
  gateway: "CASHFREE" | "MOCK";
  orderId: string;
  paymentSessionId: string | null;
  amountPaise: number;
  /** The Cashfree environment the order was created in (the checkout widget must match). */
  cashfreeMode: "sandbox" | "production";
}

/** Step 3: a gateway order for exactly the snapshotted fee. Paying after the hold lapsed is allowed while the code still has room. */
export async function startRegistrationPayment(token: string): Promise<StartedPayment> {
  // docs/dual-auth-2026-11: no new payment for a mobile-only registration made before the rule (none is lost:
  // an already paid one still completes through the payment event).
  await assertSelfRegistrationOpen();
  const reg = await registrationByToken(token);
  if (reg.status === "APPROVED") throw conflict("This registration is already paid and approved.");
  if (reg.status !== "PENDING_PAYMENT") throw conflict("This registration was cancelled. Start a new one.");
  // Made without a code while it was optional, and the admin has since made it mandatory: no payment
  // is taken that could not be approved (docs/nearby-referral-2026-10).
  if (!reg.referralCodeId && (await isReferralRequired("shop"))) {
    throw validationFailed(`A referral code is now required to register a shop. ${REFERRAL_REQUIRED_MESSAGE.replace("Enter", "Start again with")}`, { reason: "REQUIRED" });
  }
  if (reg.holdExpiresAt.getTime() < Date.now()) {
    const rules = await getRule("selfRegistration");
    await db.transaction(async (tx) => {
      if (reg.referralCodeId) {
        const [code] = await tx.select().from(referralCodes).where(eq(referralCodes.id, reg.referralCodeId)).for("update");
        const problem = await referralProblem(code, tx, reg.id);
        if (problem) throw validationFailed(`${REFERRAL_MESSAGES[problem]} This registration cannot be paid now.`, { reason: problem });
      }
      await tx
        .update(shopRegistrations)
        .set({ holdExpiresAt: new Date(Date.now() + rules.holdHours * 3600_000), updatedAt: new Date() })
        .where(eq(shopRegistrations.id, reg.id));
    });
  }
  if (!isPaymentGatewayLive()) {
    const orderId = `mockreg_${randomUUID()}`;
    await db.insert(registrationPayments).values({ shopRegistrationId: reg.id, gateway: "MOCK", gatewayOrderId: orderId, amountPaise: reg.feePaise });
    return { gateway: "MOCK", orderId, paymentSessionId: null, amountPaise: reg.feePaise, cashfreeMode: getEnv().CASHFREE_ENV };
  }
  // docs/payments-cashfree-audit-2026-11: never the sandbox on gokesari.com, never production on the test site.
  assertCashfreeEnvSafe("pg");
  const orderId = `reg_${Date.now()}_${randomBytes(4).toString("hex")}`;
  const env = getEnv();
  const response = await fetch(`${cashfreeApiBase()}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-version": "2023-08-01",
      "x-client-id": env.CASHFREE_APP_ID!,
      "x-client-secret": env.CASHFREE_SECRET_KEY!,
    },
    body: JSON.stringify({
      order_id: orderId,
      order_amount: reg.feePaise / 100,
      order_currency: "INR",
      customer_details: { customer_id: `reg_${reg.id.replace(/-/g, "")}`.slice(0, 50), customer_phone: reg.mobileE164.slice(3) },
      order_meta: {
        return_url: `${joinLink(token)}?order_id={order_id}`,
        notify_url: `${appOrigin()}/api/webhooks/cashfree`,
      },
      order_note: `GoKesari shop registration: ${reg.shopName}`.slice(0, 200),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    console.error("[registration] Cashfree order failed", response.status, await response.text());
    throw new Error("Could not start the payment. Please try again.");
  }
  const order = (await response.json()) as { order_id: string; payment_session_id: string };
  await db.insert(registrationPayments).values({
    shopRegistrationId: reg.id,
    gateway: "CASHFREE",
    gatewayOrderId: order.order_id,
    paymentSessionId: order.payment_session_id,
    amountPaise: reg.feePaise,
  });
  return { gateway: "CASHFREE", orderId: order.order_id, paymentSessionId: order.payment_session_id, amountPaise: reg.feePaise, cashfreeMode: env.CASHFREE_ENV };
}

export const isRegistrationOrder = (orderId: string) => orderId.startsWith("reg_") || orderId.startsWith("mockreg_");

export interface RegistrationPaymentEvent {
  orderId: string;
  paymentId: string | null;
  /** SUCCESS, FAILED, USER_DROPPED, … as the gateway says it. */
  paymentStatus: string;
  /** Rupees, as the gateway sends them. */
  orderAmount: number | null;
  paymentAmount: number | null;
  currency: string | null;
  raw: Record<string, unknown>;
}

export type PaymentOutcome =
  | { outcome: "APPROVED"; shopId: string; ownerId: string }
  | { outcome: "ALREADY_APPROVED"; shopId: string | null }
  | { outcome: "FAILED" | "MISMATCH" | "IGNORED"; reason: string };

const toPaise = (rupees: number | null) => (rupees == null || !Number.isFinite(rupees) ? null : Math.round(rupees * 100));

/** Step 4: from the gateway's verified webhook only. */
export async function processRegistrationPaymentEvent(event: RegistrationPaymentEvent): Promise<PaymentOutcome> {
  const [payment] = await db.select().from(registrationPayments).where(eq(registrationPayments.gatewayOrderId, event.orderId));
  if (!payment) return { outcome: "IGNORED", reason: "Not a registration order of ours." };
  const status = event.paymentStatus.toUpperCase();
  if (status !== "SUCCESS") {
    if (payment.status === "CREATED") {
      await db
        .update(registrationPayments)
        .set({ status: "FAILED", failureReason: status.toLowerCase().replace(/_/g, " "), webhookPayload: event.raw, updatedAt: new Date() })
        .where(and(eq(registrationPayments.id, payment.id), eq(registrationPayments.status, "CREATED")));
      const [reg] = await db.select().from(shopRegistrations).where(eq(shopRegistrations.id, payment.shopRegistrationId));
      await recordAudit({ action: AUDIT_ACTIONS.SHOP_REGISTRATION_PAYMENT_FAILED, entityType: "shop_registration", entityId: reg.id, newValue: { orderId: event.orderId, status } });
      if (reg.status === "PENDING_PAYMENT") {
        await sendText("SMS", reg.mobileE164, `GoKesari: the payment for ${reg.shopName} did not go through. You can try again with the link sent earlier, or ask your distributor to resend it.`, "registration-retry").catch(() => undefined);
      }
    }
    return { outcome: "FAILED", reason: status };
  }

  // Money must be exactly the fee, in rupees, for this order.
  const [reg] = await db.select().from(shopRegistrations).where(eq(shopRegistrations.id, payment.shopRegistrationId));
  const orderPaise = toPaise(event.orderAmount);
  const paidPaise = toPaise(event.paymentAmount);
  const currencyOk = (event.currency ?? "INR").toUpperCase() === "INR";
  if (!currencyOk || orderPaise !== payment.amountPaise || paidPaise !== payment.amountPaise || payment.amountPaise !== reg.feePaise) {
    const [flagged] = await db
      .update(registrationPayments)
      .set({ status: "MISMATCH", gatewayPaymentId: event.paymentId, failureReason: `paid ${paidPaise ?? "?"} / order ${orderPaise ?? "?"} ${event.currency ?? ""}, fee ${reg.feePaise}`, webhookPayload: event.raw, updatedAt: new Date() })
      .where(and(eq(registrationPayments.id, payment.id), inArray(registrationPayments.status, ["CREATED", "FAILED"])))
      .returning();
    if (flagged) {
      await recordAudit({ action: AUDIT_ACTIONS.SHOP_REGISTRATION_PAYMENT_MISMATCH, entityType: "shop_registration", entityId: reg.id, newValue: { orderId: event.orderId, paidPaise, orderPaise, currency: event.currency, feePaise: reg.feePaise } });
      await emitEvent({
        type: "registration.payment_mismatch",
        subjectId: reg.id,
        payload: { shopName: reg.shopName, paidPaise: paidPaise ?? 0, feePaise: reg.feePaise, orderId: event.orderId, problem: "The amount paid does not match the fee; the shop was not approved." },
        idempotencyKey: `registration-mismatch:${payment.id}`,
      }).catch((e) => console.error("[registration] mismatch notice failed", e));
    }
    return { outcome: "MISMATCH", reason: "The amount paid is not the registration fee." };
  }
  const outcome = await approveRegistration(payment, event);
  // docs/dealer-programme: which dealer brought the shop — after the commit, never blocking the approval.
  if (outcome.outcome === "APPROVED") await recordShopAttributionSafely(outcome.shopId, { id: outcome.ownerId, role: "SHOP_OWNER" });
  return outcome;
}

/* ------------------------------------------- docs/payments-cashfree-audit-2026-11 */

/**
 * The fee approves only on a verified webhook today; when that webhook never
 * arrives (site down through Cashfree's retries, webhook not set in the
 * dashboard) the applicant paid and stays waiting. This asks Cashfree itself
 * (Get Order + its payments, server to server) and, when a payment SUCCEEDED,
 * runs the very same processRegistrationPaymentEvent with Cashfree's own
 * amounts — so the same fee / currency checks and the same one-time approval
 * apply. Nothing changes for a payment that is not paid.
 */
export async function reconcileRegistrationPayment(payment: RegistrationPayment): Promise<PaymentOutcome | null> {
  if (payment.gateway !== "CASHFREE" || payment.status !== "CREATED" || !isPaymentGatewayLive()) return null;
  assertCashfreeEnvSafe("pg");
  const env = getEnv();
  const headers = {
    "x-api-version": "2023-08-01",
    "x-client-id": env.CASHFREE_APP_ID!,
    "x-client-secret": env.CASHFREE_SECRET_KEY!,
  };
  const id = encodeURIComponent(payment.gatewayOrderId);
  const get = async <T>(path: string): Promise<T> => {
    const response = await fetch(`${cashfreeApiBase()}${path}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Cashfree answered ${response.status} for ${payment.gatewayOrderId}`);
    return (await response.json()) as T;
  };
  const order = await get<{ order_id: string; order_amount?: number; order_currency?: string; order_status?: string }>(`/orders/${id}`);
  const attempts = await get<{ cf_payment_id: string | number; payment_status: string; payment_amount?: number; payment_currency?: string }[]>(`/orders/${id}/payments`);
  const paid = (Array.isArray(attempts) ? attempts : []).find((a) => a.payment_status === "SUCCESS");
  if (!paid) return null;
  return processRegistrationPaymentEvent({
    orderId: payment.gatewayOrderId,
    paymentId: String(paid.cf_payment_id),
    paymentStatus: "SUCCESS",
    orderAmount: order.order_amount ?? null,
    paymentAmount: paid.payment_amount ?? null,
    currency: paid.payment_currency ?? order.order_currency ?? null,
    raw: { source: "RECONCILE", order_status: order.order_status ?? null, cf_payment_id: String(paid.cf_payment_id) },
  });
}

/** The applicant's page, after Cashfree's checkout closes: is the latest fee payment paid? Approves when it is. */
export async function checkRegistrationPayment(token: string): Promise<{ status: string; outcome: PaymentOutcome["outcome"] | null }> {
  const reg = await registrationByToken(token);
  if (reg.status !== "PENDING_PAYMENT") return { status: reg.status, outcome: null };
  const [latest] = await db
    .select()
    .from(registrationPayments)
    .where(eq(registrationPayments.shopRegistrationId, reg.id))
    .orderBy(desc(registrationPayments.createdAt))
    .limit(1);
  if (!latest) return { status: reg.status, outcome: null };
  const outcome = await reconcileRegistrationPayment(latest);
  const [now] = await db.select({ status: shopRegistrations.status }).from(shopRegistrations).where(eq(shopRegistrations.id, reg.id));
  return { status: now?.status ?? reg.status, outcome: outcome?.outcome ?? null };
}

/** Cron payments-reconcile: Cashfree fee payments still open 10 minutes after they started (up to 3 days old). */
export async function reconcileRegistrationPayments(now: Date = new Date()): Promise<{ checked: number; approved: number; errors: string[] }> {
  const result = { checked: 0, approved: 0, errors: [] as string[] };
  if (!isPaymentGatewayLive()) return result;
  const open = await db
    .select()
    .from(registrationPayments)
    .where(
      and(
        eq(registrationPayments.gateway, "CASHFREE"),
        eq(registrationPayments.status, "CREATED"),
        lt(registrationPayments.createdAt, new Date(now.getTime() - 10 * 60_000)),
        gt(registrationPayments.createdAt, new Date(now.getTime() - 72 * 3600_000)),
      ),
    )
    .orderBy(desc(registrationPayments.createdAt))
    .limit(30);
  for (const payment of open) {
    result.checked += 1;
    try {
      const outcome = await reconcileRegistrationPayment(payment);
      if (outcome?.outcome === "APPROVED") result.approved += 1;
    } catch (error) {
      result.errors.push(`registration payment ${payment.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}

function commissionAmount(type: "FLAT" | "PERCENT", value: number, basePaise: number): number {
  return type === "FLAT" ? value : Math.round((basePaise * value) / 10_000);
}

/** Everything in one transaction. Idempotent: replays and concurrent deliveries approve once. */
export async function approveRegistration(payment: RegistrationPayment, event: RegistrationPaymentEvent): Promise<PaymentOutcome> {
  const result = await db.transaction(async (tx) => {
    const [reg] = await tx.select().from(shopRegistrations).where(eq(shopRegistrations.id, payment.shopRegistrationId)).for("update");
    if (reg.status !== "PENDING_PAYMENT") {
      // Money taken for a registration that cannot be approved again — a second
      // payment after approval, or one after support cancelled it — is money to
      // give back: recorded as refund due and support is told. A replay of the
      // payment that approved it changes nothing (that row is already SUCCESS).
      const problem = reg.status === "APPROVED" ? "Paid again after approval — refund due" : `Paid after the registration was ${reg.status.toLowerCase()} — refund due`;
      const [flagged] = await tx
        .update(registrationPayments)
        .set({ status: "SUCCESS", gatewayPaymentId: event.paymentId, verifiedAt: new Date(), failureReason: problem, webhookPayload: event.raw, updatedAt: new Date() })
        .where(and(eq(registrationPayments.id, payment.id), inArray(registrationPayments.status, ["CREATED", "FAILED"])))
        .returning();
      if (flagged) {
        await recordAudit(
          { action: AUDIT_ACTIONS.SHOP_REGISTRATION_PAYMENT_MISMATCH, entityType: "shop_registration", entityId: reg.id, newValue: { orderId: event.orderId, paymentId: event.paymentId, problem } },
          tx,
        );
        await emitEvent(
          {
            type: "registration.payment_mismatch",
            subjectId: reg.id,
            payload: { shopName: reg.shopName, paidPaise: payment.amountPaise, feePaise: reg.feePaise, orderId: event.orderId, problem: `${problem}.` },
            idempotencyKey: `registration-refund:${payment.id}`,
          },
          tx,
        );
      }
      if (reg.status === "APPROVED") return { outcome: "ALREADY_APPROVED" as const, shopId: reg.shopId };
      return { outcome: "IGNORED" as const, reason: `Registration is ${reg.status.toLowerCase()}; the payment is marked for a refund.` };
    }

    const now = new Date();
    const [paid] = await tx
      .update(registrationPayments)
      .set({ status: "SUCCESS", gatewayPaymentId: event.paymentId, verifiedAt: now, failureReason: null, webhookPayload: event.raw, updatedAt: now })
      .where(and(eq(registrationPayments.id, payment.id), inArray(registrationPayments.status, ["CREATED", "FAILED"])))
      .returning();
    if (!paid) return { outcome: "ALREADY_APPROVED" as const, shopId: reg.shopId };

    // The owner's account: the mobile's existing account, or a new one (verified mobile, no email yet).
    const [existing] = await tx.select().from(users).where(and(eq(users.phoneE164, reg.mobileE164), isNull(users.deletedAt))).orderBy(asc(users.phoneShared));
    let owner = existing;
    let newAccount = false;
    if (!owner) {
      [owner] = await tx
        .insert(users)
        .values({
          email: placeholderEmailFor(reg.mobileE164),
          emailPlaceholder: true,
          phoneE164: reg.mobileE164,
          phone: reg.mobileE164.slice(3),
          phoneVerifiedAt: reg.mobileVerifiedAt,
          role: "SHOP_OWNER",
        })
        .returning();
      await tx.insert(wallets).values({ userId: owner.id }).onConflictDoNothing();
      newAccount = true;
    } else if (!owner.phoneVerifiedAt) {
      await tx.update(users).set({ phoneVerifiedAt: reg.mobileVerifiedAt, updatedAt: now }).where(eq(users.id, owner.id));
    }
    await grantRole(owner.id, "SHOP_OWNER", { source: "SHOP_REGISTRATION", activateIfCustomer: true }, tx);

    const rules = await getRule("selfRegistration");
    const [code] = reg.referralCodeId ? await tx.select().from(referralCodes).where(eq(referralCodes.id, reg.referralCodeId)) : [];
    const [shop] = await tx
      .insert(shops)
      .values({
        ownerId: owner.id,
        name: reg.shopName,
        slug: uniqueSlug(reg.shopName),
        // Completed by the owner after sign-in (profile setup); until then the shop is found by name, not by area.
        ownerName: "",
        phone: reg.mobileE164.slice(3),
        addressLine1: "",
        city: "",
        pincode: "",
        shopType: "GENERAL_TRADING",
        status: "APPROVED",
        approvedAt: now,
        statusActorId: owner.id,
        classification: rules.classification,
        registrationDate: today(),
        registrationFeePaise: reg.feePaise,
        feePaymentStatus: "PAID",
        amountPaidPaise: reg.feePaise,
        referralCodeId: reg.referralCodeId,
        onboardingChannel: "SELF_SERVICE",
        shopRegistrationId: reg.id,
        registrationTierId: reg.feeTierId,
        autoApprovedAt: now,
      })
      .returning();

    const reference = await nextReference(tx);
    const [feeRow] = await tx.insert(shopPayments).values({
      reference,
      shopId: shop.id,
      ownerId: owner.id,
      paymentType: "REGISTRATION_FEE",
      amountPaise: reg.feePaise,
      method: "CASHFREE",
      transactionId: event.paymentId ?? payment.gatewayOrderId,
      feeSnapshotPaise: reg.feePaise,
      paidAt: now,
      note: `Self-registration fee, order ${payment.gatewayOrderId}${payment.gateway === "MOCK" ? " (test payment)" : ""}`,
      recordedBy: owner.id,
    }).returning({ id: shopPayments.id });
    // D-69: the fee is paid in full here; 0189: the period is recorded against it.
    await extendMembership(tx, shop.id, now, { kind: "REGISTRATION", feePaise: reg.feePaise, shopPaymentId: feeRow.id });
    // 0210 registration subscription: 1 year from the payment, ACTIVE now (the job keeps it in step later).
    await noteRegistrationPayment(tx, shop.id, { id: feeRow.id, paidAt: now, amountPaise: reg.feePaise }, now);
    await tx.update(shops).set({ registrationStatus: "ACTIVE", registrationStatusAt: now }).where(eq(shops.id, shop.id));
    // No code (referral_required_shop OPTIONAL): nothing to redeem; payment alone approves the shop.
    if (reg.referralCodeId) {
      await tx.insert(referralRedemptions).values({ referralCodeId: reg.referralCodeId, shopId: shop.id, registrationFeePaise: reg.feePaise, redeemedBy: owner.id });
    }
    await getOrCreateShopWallet(shop.id, tx);

    // The distributor's commission: its own rate, else its type's default. Recorded only.
    let commission: { amountPaise: number; distributorId: string } | null = null;
    // The distributor comes from the code, so a registration without a code has none.
    if (reg.distributorId && reg.referralCodeId) {
      const [d] = await tx
        .select({ distributor: distributors, type: distributorTypes })
        .from(distributors)
        .innerJoin(distributorTypes, eq(distributorTypes.id, distributors.distributorTypeId))
        .where(eq(distributors.id, reg.distributorId));
      if (d) {
        const type = d.distributor.commissionType ?? d.type.commissionType;
        const value = d.distributor.commissionValue ?? d.type.commissionValue;
        const amountPaise = commissionAmount(type, value, reg.feePaise);
        await tx.insert(referralCommissions).values({
          shopRegistrationId: reg.id,
          shopId: shop.id,
          referralCodeId: reg.referralCodeId,
          distributorId: d.distributor.id,
          referrerUserId: code?.referrerUserId ?? null,
          basePaise: reg.feePaise,
          commissionType: type,
          commissionValue: value,
          amountPaise,
        });
        commission = { amountPaise, distributorId: d.distributor.id };
      }
    }

    await tx
      .update(shopRegistrations)
      .set({ status: "APPROVED", approvedAt: now, ownerUserId: owner.id, shopId: shop.id, updatedAt: now })
      .where(eq(shopRegistrations.id, reg.id));
    // docs/shop-welcome-kit-2026-11: registration complete and fee received — the welcome e-mail
    // with the shop's two printable banners (English + local language), sent after commit; once per shop.
    await queueShopWelcomeKit(shop, tx);
    await recordAudit(
      {
        actorId: owner.id,
        action: AUDIT_ACTIONS.SHOP_SELF_REGISTERED,
        entityType: "shop",
        entityId: shop.id,
        newValue: {
          registrationId: reg.id,
          registrationNumber: shop.registrationNumber,
          referralCode: code?.code,
          feePaise: reg.feePaise,
          receipt: reference,
          gatewayOrderId: payment.gatewayOrderId,
          gatewayPaymentId: event.paymentId,
          newAccount,
          commission,
        },
      },
      tx,
    );
    await emitEvent(
      {
        type: "shop.self_registered",
        subjectId: shop.id,
        actor: { id: owner.id, role: "SHOP_OWNER" },
        payload: {
          shopId: shop.id,
          shopName: shop.name,
          ownerId: owner.id,
          registrationNumber: shop.registrationNumber,
          mobile: `+91 ${reg.mobileE164.slice(3)}`,
          receiptNumber: reference,
          referralCode: code?.code ?? "",
          feePaise: reg.feePaise,
        },
        idempotencyKey: `shop-self-registered:${reg.id}`,
      },
      tx,
    );
    return { outcome: "APPROVED" as const, shopId: shop.id, ownerId: owner.id, newAccount };
  });
  if (result.outcome === "APPROVED" && result.newAccount) {
    // Seller terms were accepted on the registration form.
    await recordConsent(result.ownerId, "TERMS_AND_PRIVACY", {}).catch((e) => console.error("[registration] consent record failed", e));
  }
  if (result.outcome === "APPROVED") {
    // docs/seller-undertaking-2026-11: Seller Terms + undertaking were ticked on the form (createRegistrationSchema
    // refuses without them); recorded for the new shop once it exists. Best-effort: never undoes a paid registration.
    await acceptSellerUndertaking({ userId: result.ownerId, shopIds: [result.shopId], actorRole: "SHOP_OWNER" }).catch((e) =>
      console.error("[registration] seller undertaking record failed", e),
    );
    // docs/policy-reconsent-2026-11: the seller terms version accepted on the form, so the owner is not asked again.
    await recordCurrentAcceptances(result.ownerId, ["seller-terms"], "SHOP_REGISTRATION").catch((e) =>
      console.error("[registration] seller-terms acceptance record failed", e),
    );
  }
  if (result.outcome === "APPROVED") return { outcome: "APPROVED", shopId: result.shopId, ownerId: result.ownerId };
  return result;
}

/* ----------------------------------------------------------------- receipt */

const when = (d: Date) => d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export async function registrationReceiptPdf(token: string): Promise<{ fileName: string; body: Buffer }> {
  const reg = await registrationByToken(token);
  if (reg.status !== "APPROVED" || !reg.shopId) throw notFound("Receipt");
  const [shop] = await db.select().from(shops).where(eq(shops.id, reg.shopId));
  const [pay] = await db.select().from(shopPayments).where(and(eq(shopPayments.shopId, reg.shopId), eq(shopPayments.paymentType, "REGISTRATION_FEE")));
  const [tier] = await db.select().from(registrationFeeTiers).where(eq(registrationFeeTiers.id, reg.feeTierId));
  const [code] = reg.referralCodeId ? await db.select({ code: referralCodes.code }).from(referralCodes).where(eq(referralCodes.id, reg.referralCodeId)) : [];
  const money = (p: number) => formatPaise(p).replace("₹", "Rs. ");
  const W = PDF_LINE_WIDTH;
  const lines: PdfLine[] = [];
  const add = (text = "", bold = false) => lines.push({ text, bold });
  const pair = (l: string, r: string) => add(l + r.padStart(Math.max(1, W - l.length)));
  add("PAYMENT RECEIPT", true);
  pair(`Receipt no: ${pay?.reference ?? "-"}`, `Date: ${when(pay?.paidAt ?? reg.approvedAt ?? new Date())}`);
  add("-".repeat(W));
  add("Received from", true);
  add(shop.name);
  add(`GoKesari shop no: ${shop.registrationNumber}`);
  add(`Mobile: +91 ${reg.mobileE164.slice(3)}`);
  add();
  pair(`Shop registration fee — ${tier?.label ?? ""} plan`, money(reg.feePaise));
  add(`Referral code: ${code?.code ?? "-"}`);
  add(`Paid online (Cashfree), payment id: ${pay?.transactionId ?? "-"}`);
  add("-".repeat(W));
  pair("Total received", money(reg.feePaise));
  add();
  add("This is a payment receipt, not a tax invoice.");
  add("Issued by GoKesari. Computer-generated; no signature required.");
  return { fileName: `${pay?.reference ?? "receipt"}.pdf`, body: textPdf(lines, { title: `Receipt ${pay?.reference ?? ""}` }) };
}

/* ------------------------------------------------------------- operations */

/** Support: send the private payment link again (a new link; the old one stops working). */
export async function resendRegistrationLink(registrationId: string, actor: { id: string; role: string }): Promise<void> {
  const [reg] = await db.select().from(shopRegistrations).where(eq(shopRegistrations.id, registrationId));
  if (!reg) throw notFound("Registration");
  if (reg.status !== "PENDING_PAYMENT") throw conflict("Only an unpaid registration has a payment link.");
  if (!isTextChannelAvailable("SMS")) throw conflict("SMS is not set up on this server.");
  const token = randomBytes(32).toString("base64url");
  await db.update(shopRegistrations).set({ tokenHash: hashToken(token), lastLinkSentAt: new Date(), updatedAt: new Date() }).where(eq(shopRegistrations.id, reg.id));
  await sendText("SMS", reg.mobileE164, `GoKesari: to finish registering ${reg.shopName}, pay ${formatPaise(reg.feePaise)} here: ${joinLink(token)}`, "registration-link");
  await recordAudit({ actorId: actor.id, action: AUDIT_ACTIONS.SHOP_REGISTRATION_LINK_RESENT, entityType: "shop_registration", entityId: reg.id });
}

export async function cancelRegistration(registrationId: string, actor: { id: string }): Promise<void> {
  const [row] = await db
    .update(shopRegistrations)
    .set({ status: "CANCELLED", cancelledAt: new Date(), updatedAt: new Date() })
    .where(and(eq(shopRegistrations.id, registrationId), eq(shopRegistrations.status, "PENDING_PAYMENT")))
    .returning();
  if (!row) throw conflict("Only an unpaid registration can be cancelled.");
  await recordAudit({ actorId: actor.id, action: AUDIT_ACTIONS.SHOP_SELF_REGISTRATION_STARTED, entityType: "shop_registration", entityId: row.id, newValue: { cancelled: true } });
}

/** Number of registrations by status (admin overview). */
export async function registrationCounts() {
  const rows = await db.select({ status: shopRegistrations.status, n: count() }).from(shopRegistrations).groupBy(shopRegistrations.status);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

