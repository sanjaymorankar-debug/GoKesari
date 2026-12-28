/**
 * Wallet checkout (requirements §22, §23).
 *
 * The client sends only a request id and an optional address. Every monetary
 * value is recomputed server-side; nothing about price or total is trusted from
 * the request.
 */
import { uxAuditFlags } from "@/server/ux-audit/flags";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requirePermission } from "@/server/authz/guards";
import { forbidden } from "@/lib/errors";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { checkout } from "@/server/services/orders";
import { startOnlineCheckout } from "@/server/payments/order-payments";
import { claimCheckoutStepUp } from "@/server/otp/checkout-step-up";
import { assertV2CheckoutReady } from "@/server/onboarding-v2/customer";
import { assertExplicitPayment } from "@/server/flows/f2-order";
import { assertDualVerified } from "@/server/dual-auth/policy";
import { getCustomerLocation } from "@/server/location";

/** docs/onboarding-v2-2026-11: the chosen location (GPS / map / PIN), else the default saved address; null if none. */
async function bestKnownLocation(userId: string) {
  try {
    return await getCustomerLocation(userId);
  } catch {
    return null;
  }
}

const schema = z.object({
  /** Stable per attempt — resubmitting the same id will not charge twice. */
  requestId: z.string().min(8).max(64),
  addressId: z.string().uuid().nullish(),
  notes: z.string().max(500).nullish(),
  /** shopId -> requested window. Re-validated against live feasibility server-side. */
  deliveryWindows: z.record(z.string().uuid(), z.enum(["EXPRESS_30", "STANDARD_60", "SCHEDULED"])).optional(),
  /** GS-027: shopId -> chosen time slot "YYYY-MM-DD@HH:MM" for a SCHEDULED delivery. Re-checked server-side. */
  scheduledSlots: z.record(z.string().uuid(), z.string().regex(/^\d{4}-\d{2}-\d{2}@\d{2}:\d{2}$/)).optional(),
  /** Personal orders and business (B2B) orders are separate flows. */
  orderType: z.enum(["PERSONAL", "B2B"]).optional(),
  buyerShopId: z.string().uuid().nullish(),
  /**
   * WALLET (default) or COD — cash on delivery, checked against the COD limits (GS-030).
   * batch-2026-10 WS-A: ONLINE — pay at the payment gateway (rule onlinePayments, default off).
   */
  paymentMethod: z.enum(["WALLET", "COD", "ONLINE"]).optional(),
  /** Owner 27-Nov-2026: cash on delivery with no delivery address — the customer picks the order up from the shop. */
  pickupAtShop: z.boolean().optional(),
  /** Shops the customer was warned are closed and chose to order from anyway. */
  acknowledgeClosedShopIds: z.array(z.string().uuid()).max(20).optional(),
  /** F7: order-level coupon code; validated and priced server-side. */
  couponCode: z.string().trim().max(32).nullish(),
  /** The total on the customer's screen, only compared with the server's own; never used as a price. */
  expectedCartTotalPaise: z.number().int().min(0).max(1_000_000_000).nullish(),
  /** Billing v2: the customer's GSTIN for a B2B invoice. */
  buyerGstin: z.string().trim().max(20).nullish(),
});

export const POST = route(async (request: NextRequest) => {
  const user = await requirePermission(PERMISSIONS.ORDER_PLACE);
  enforceRateLimit(`checkout:${user.id}`, RATE_LIMITS.CHECKOUT);

  const body = await parseBody(request, schema);
  if (body.orderType === "B2B" && !can(user.role, PERMISSIONS.ORDER_PLACE_B2B)) {
    throw forbidden("Your account cannot place business orders.");
  }
  // docs/onboarding-v2-2026-11 (flag onboarding_v2): the login sheet finished (Terms, e-mail, mobile), a payment
  // method chosen explicitly, and the delivery address may follow payment. Flag off: null, nothing changes.
  const v2 = await assertV2CheckoutReady(user.id, { paymentMethod: body.paymentMethod, orderType: body.orderType });
  // docs/flows-v3/wave2.md (flag flow_f2): Online or cash on delivery is chosen explicitly — no wallet default.
  await assertExplicitPayment(body);
  // docs/dual-auth-2026-11: an order needs a verified mobile AND e-mail (flag dual_auth); 403 + DualVerify link.
  // After the v2 check, so the login sheet (which asks the same factors) opens first where onboarding_v2 is on.
  await assertDualVerified(user.id, "ORDER", "/cart");
  const input = {
    userId: user.id,
    actorRole: user.role,
    orderType: body.orderType,
    buyerShopId: body.buyerShopId ?? null,
    requestId: body.requestId,
    addressId: body.addressId ?? null,
    notes: body.notes ?? null,
    deliveryWindows: body.deliveryWindows,
    scheduledSlots: body.scheduledSlots,
    paymentMethod: body.paymentMethod,
    // docs/ux-audit-2026-11 (A3, rule uxAudit2026.checkoutPayments): pickup may be paid online too.
    pickupAtShop: body.pickupAtShop === true && !body.addressId && (body.paymentMethod === "COD" || (body.paymentMethod === "ONLINE" && (await uxAuditFlags()).checkoutPayments)),
    acknowledgeClosedShopIds: body.acknowledgeClosedShopIds,
    couponCode: body.couponCode ?? null,
    buyerGstin: body.buyerGstin ?? null,
    expectedCartTotalPaise: body.expectedCartTotalPaise ?? null,
    ...(v2 && !body.addressId && body.pickupAtShop !== true && (body.orderType ?? "PERSONAL") === "PERSONAL"
      ? { addressAfterPayment: true, addressLaterLocation: await bestKnownLocation(user.id) }
      : {}),
  };
  // batch-2026-10 WS-A: "Pay online" goes through its own service; wallet / COD unchanged.
  const { paymentMethod: _method, ...onlineInput } = input;
  void _method;
  // docs/sms-2fa-2026-11 (rule checkoutOtp): a verified SMS code must cover this order. Refused with
  // 403 { details: { stepUp: "CHECKOUT_OTP", needsPhone, maskedPhone, mode } } otherwise; the pass is
  // given back when the checkout itself fails. Rule off / no SMS here → nothing is asked.
  const stepUp = await claimCheckoutStepUp(user.id, body.requestId);
  let online: Awaited<ReturnType<typeof startOnlineCheckout>> | null;
  let result: Awaited<ReturnType<typeof checkout>>;
  try {
    online = body.paymentMethod === "ONLINE" ? await startOnlineCheckout(onlineInput) : null;
    result = online ?? (await checkout(input));
  } catch (error) {
    await stepUp.release().catch((releaseError) => console.error("[checkout-otp] could not give the pass back", releaseError));
    throw error;
  }

  return ok(
    {
      orders: result.orders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        shopId: o.shopId,
        totalPaise: o.totalPaise,
        status: o.status,
        orderType: o.orderType,
        paymentMethod: o.paymentMethod,
        buyerShopId: o.buyerShopId,
        deliveryWindow: o.deliveryWindow,
        promisedByAt: o.promisedByAt,
        ...(o.scheduledSlotStart ? { scheduledSlotStart: o.scheduledSlotStart, scheduledSlotEnd: o.scheduledSlotEnd } : {}),
        ...(o.discountPaise > 0 ? { discountPaise: o.discountPaise, couponCode: o.couponCode } : {}),
        // docs/onboarding-v2-2026-11: the delivery location is asked right after payment (only ever set with the flag on).
        ...(o.addressPendingSince ? { addressPending: true } : {}),
      })),
      deduplicated: result.deduplicated,
      // F6: present only for a multi-shop checkout with parent orders on.
      ...(result.parentReference ? { parentReference: result.parentReference } : {}),
      // batch-2026-10 WS-A: where to send the browser to pay (online payment only).
      ...(online?.payment ? { payment: online.payment } : {}),
    },
    201,
  );
});
