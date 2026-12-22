/**
 * The shop's daily business e-mail (owner, 23-Dec-2026): every morning each shop owner gets one e-mail for the orders
 * delivered the day before (IST) — order number, order value, the delivery charges the customer paid and what the shop
 * keeps or pays towards the delivery (it may refund the customer's delivery charges itself), its platform charges (the
 * commission on the products, 2% by default; never shown to the customer) and what it receives. A day with no
 * delivered order sends nothing. Rule deliveryFees.shopDailyEmail (off by default); run by the 05:00 IST daily cron.
 */
import { and, eq, gte, lt } from "drizzle-orm";

import { addDays, todayIn, type IsoDate } from "@/lib/dates";
import { shopOrderMoney } from "@/lib/delivery-fee-calc";
import { getEnv } from "@/lib/env";
import { db } from "@/server/db";
import { orderDeliveryFees, orderFinancials, orders, shops } from "@/server/db/schema";
import { NOTIFICATION_TYPES } from "@/server/notifications/types";

import { notify } from "./notifications";
import { getRule } from "./settings";

const ZONE = "Asia/Kolkata";
const OFFSET = "+05:30"; // India has no daylight saving

export interface ShopDayOrder {
  orderNumber: string;
  paymentMethod: "ONLINE" | "COD";
  /** The products' value (what the platform charges are worked on). */
  goodsPaise: number;
  /** The delivery charges the customer paid. */
  deliveryCollectedPaise: number;
  /** Own delivery: the customer's delivery charges are the shop's. */
  deliveryGetPaise: number;
  /** GoKesari delivery: the shop's share of the trip (with GST on it, when recovered). */
  deliveryPayPaise: number;
  /** The shop's platform charges: commission on the products. */
  platformChargesPaise: number;
  platformRateBp: number;
  /** goods − platform charges + delivery kept − delivery paid. */
  netPaise: number;
}

export interface ShopDayStatement {
  shopName: string;
  dayLabel: string;
  orders: ShopDayOrder[];
  totals: Omit<ShopDayOrder, "orderNumber" | "paymentMethod" | "platformRateBp">;
}

export const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dayStart = (d: IsoDate) => new Date(`${d}T00:00:00${OFFSET}`);
const nice = (d: IsoDate) =>
  new Date(`${d}T12:00:00${OFFSET}`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: ZONE }).replace(/ /g, "-");

/** Pure: one order row from what was booked at delivery (order_financials + order_delivery_fees). */
export function shopDayOrder(
  f: { goodsPaise: number; commissionPaise: number; commissionRateBp: number; deliveryFeePaise: number },
  d: { deliveredBy: string | null; customerDeliveryFeePaise: number; shopSharePaise: number | null; shopDeliveryGstPaise: number | null; settledAt: Date | null } | null,
  orderNumber: string,
  paymentMethod: string,
): ShopDayOrder {
  const money = shopOrderMoney({
    goodsPaise: f.goodsPaise,
    commissionPaise: f.commissionPaise,
    deliveredBy: d?.settledAt ? d.deliveredBy : null,
    customerDeliveryFeePaise: d?.customerDeliveryFeePaise,
    shopSharePaise: d?.shopSharePaise,
    shopDeliveryGstPaise: d?.shopDeliveryGstPaise,
  });
  return {
    orderNumber,
    paymentMethod: paymentMethod === "COD" ? "COD" : "ONLINE",
    goodsPaise: f.goodsPaise,
    deliveryCollectedPaise: d ? d.customerDeliveryFeePaise : f.deliveryFeePaise,
    deliveryGetPaise: money.deliveryGetPaise,
    deliveryPayPaise: money.deliveryPayPaise,
    platformChargesPaise: f.commissionPaise,
    platformRateBp: f.commissionRateBp,
    netPaise: money.netPaise,
  };
}

/** Pure: subject, plain text and HTML of the e-mail. */
export function renderShopDayEmail(s: ShopDayStatement, financeUrl: string): { subject: string; text: string; html: string } {
  const t = s.totals;
  const n = s.orders.length;
  const subject = `Your GoKesari business on ${s.dayLabel}: ${n} order${n === 1 ? "" : "s"}, you receive ${inr(t.netPaise)}`;
  const deliveryNote =
    "Delivery charges collected: what the customer paid for delivery. When you deliver yourself they are yours; when GoKesari delivers, " +
    "you pay only your share of the trip. You may refund a customer's delivery charges to the customer directly.";
  const text = [
    `${s.shopName} — orders delivered on ${s.dayLabel}`,
    "",
    ...s.orders.map(
      (o) =>
        `${o.orderNumber} (${o.paymentMethod === "COD" ? "cash" : "online"}): order value ${inr(o.goodsPaise)}, delivery collected ${inr(o.deliveryCollectedPaise)}, ` +
        `delivery you get ${inr(o.deliveryGetPaise)}, delivery you pay ${inr(o.deliveryPayPaise)}, platform charges ${(o.platformRateBp / 100).toFixed(2)}% ${inr(o.platformChargesPaise)}, you receive ${inr(o.netPaise)}`,
    ),
    "",
    `Total: order value ${inr(t.goodsPaise)}, delivery collected ${inr(t.deliveryCollectedPaise)}, delivery you get ${inr(t.deliveryGetPaise)}, delivery you pay ${inr(t.deliveryPayPaise)}, platform charges ${inr(t.platformChargesPaise)}, you receive ${inr(t.netPaise)}.`,
    "",
    deliveryNote,
    "The amount you receive is paid with your next settlement; cash you collected at the door is counted against it.",
    `Details: ${financeUrl}`,
  ].join("\n");
  const th = (label: string, right = true) => `<th style="padding:6px 8px;border-bottom:2px solid #e7e5e4;text-align:${right ? "right" : "left"};font-size:12px;color:#57534e">${label}</th>`;
  const td = (value: string, right = true, bold = false) =>
    `<td style="padding:6px 8px;border-bottom:1px solid #e7e5e4;text-align:${right ? "right" : "left"};font-size:13px;${bold ? "font-weight:700;" : ""}">${value}</td>`;
  const row = (o: Omit<ShopDayOrder, "platformRateBp" | "paymentMethod"> & { label: string }, bold = false) =>
    `<tr>${td(o.label, false, bold)}${td(inr(o.goodsPaise), true, bold)}${td(inr(o.deliveryCollectedPaise), true, bold)}${td(inr(o.deliveryGetPaise), true, bold)}${td(inr(o.deliveryPayPaise), true, bold)}${td(inr(o.platformChargesPaise), true, bold)}${td(inr(o.netPaise), true, true)}</tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#fff7ed;font-family:Arial,sans-serif;color:#1c1917">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">
<table width="640" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px">
<tr><td style="background:#ea580c;color:#ffffff;padding:16px 20px;font-size:18px;font-weight:700">GoKesari — daily business summary</td></tr>
<tr><td style="padding:16px 20px;font-size:14px">${esc(s.shopName)}: ${n} order${n === 1 ? "" : "s"} delivered on <b>${esc(s.dayLabel)}</b>. You receive <b>${inr(t.netPaise)}</b>.</td></tr>
<tr><td style="padding:0 12px 8px"><table width="100%" cellpadding="0" cellspacing="0">
<tr>${th("Order", false)}${th("Order value")}${th("Delivery collected")}${th("Delivery you get")}${th("Delivery you pay")}${th("Platform charges")}${th("You receive")}</tr>
${s.orders.map((o) => row({ ...o, label: `${esc(o.orderNumber)}${o.paymentMethod === "COD" ? " (cash)" : ""}` })).join("\n")}
${row({ ...t, orderNumber: "", label: "Total" }, true)}
</table></td></tr>
<tr><td style="padding:8px 20px;font-size:12px;color:#57534e">${esc(deliveryNote)} Platform charges are GoKesari's commission on the products (not on delivery). The amount you receive is paid with your next settlement; cash you collected at the door is counted against it.</td></tr>
<tr><td style="padding:8px 20px 20px;font-size:13px"><a href="${esc(financeUrl)}" style="color:#c2410c">Open Finance on GoKesari</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

/** The day's statement for one shop; null when it delivered nothing that day. */
export async function shopDayStatement(shopId: string, day: IsoDate): Promise<ShopDayStatement | null> {
  const [shop] = await db.select({ name: shops.name }).from(shops).where(eq(shops.id, shopId));
  if (!shop) return null;
  const rows = await db
    .select({ f: orderFinancials, d: orderDeliveryFees, orderNumber: orders.orderNumber, paymentMethod: orders.paymentMethod })
    .from(orderFinancials)
    .innerJoin(orders, eq(orders.id, orderFinancials.orderId))
    .leftJoin(orderDeliveryFees, eq(orderDeliveryFees.orderId, orderFinancials.orderId))
    .where(and(eq(orderFinancials.shopId, shopId), gte(orderFinancials.deliveredAt, dayStart(day)), lt(orderFinancials.deliveredAt, dayStart(addDays(day, 1)))))
    .orderBy(orderFinancials.deliveredAt);
  if (!rows.length) return null;
  const list = rows.map((r) => shopDayOrder(r.f, r.d, r.orderNumber, r.paymentMethod));
  const sum = (k: keyof ShopDayStatement["totals"]) => list.reduce((s, o) => s + o[k], 0);
  return {
    shopName: shop.name,
    dayLabel: nice(day),
    orders: list,
    totals: {
      goodsPaise: sum("goodsPaise"),
      deliveryCollectedPaise: sum("deliveryCollectedPaise"),
      deliveryGetPaise: sum("deliveryGetPaise"),
      deliveryPayPaise: sum("deliveryPayPaise"),
      platformChargesPaise: sum("platformChargesPaise"),
      netPaise: sum("netPaise"),
    },
  };
}

/**
 * Yesterday's (IST) e-mail to the owner of every shop that delivered an order that day; none to a shop without one.
 * Once per shop and day (dedupe key), so a repeated cron run sends nothing new.
 */
export async function sendShopDailyStatements(now: Date = new Date()): Promise<{ shops: number; sent: number } | { skipped: string }> {
  if (!(await getRule("deliveryFees")).shopDailyEmail) return { skipped: "rule deliveryFees.shopDailyEmail off" };
  const day = addDays(todayIn(ZONE, now), -1);
  const active = await db
    .selectDistinct({ shopId: orderFinancials.shopId, ownerId: shops.ownerId })
    .from(orderFinancials)
    .innerJoin(shops, eq(shops.id, orderFinancials.shopId))
    .where(and(gte(orderFinancials.deliveredAt, dayStart(day)), lt(orderFinancials.deliveredAt, dayStart(addDays(day, 1)))));
  const financeUrl = `${(getEnv().AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "")}/shop/finance`;
  let sent = 0;
  for (const { shopId, ownerId } of active) {
    if (!ownerId) continue;
    const statement = await shopDayStatement(shopId, day);
    if (!statement) continue;
    const email = renderShopDayEmail(statement, financeUrl);
    await notify({
      userId: ownerId,
      type: NOTIFICATION_TYPES.SHOP_DAILY_STATEMENT,
      vars: { day: statement.dayLabel, orders: statement.orders.length, net: inr(statement.totals.netPaise) },
      actionUrl: "/shop/finance",
      channels: ["EMAIL"],
      emailContent: email,
      dedupeKey: `shop-daily-statement:${day}:${shopId}`,
    });
    sent += 1;
  }
  return { shops: active.length, sent };
}
