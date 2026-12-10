/**
 * A GoKesari order as Petpooja's Save Order request (docs/petpooja-2026-12; Petpooja Online Ordering v2.1.0 §03).
 *
 * Money: GoKesari prices include GST, so every line goes as tax_inclusive with its GST split over the
 * restaurant's own Petpooja tax ids (from the menu), or CGST / SGST halves when the line is not on the menu.
 * GST liability follows GoKesari's own billing (order_money_flows.food_gst_liable): GOKESARI_S95 → "vendor"
 * (GoKesari pays the restaurant-service GST under s.9(5)), otherwise "restaurant". Petpooja's `total` is what the
 * restaurant accounts for: the order total minus GST GoKesari keeps.
 * Lines: the item sync's link gives the Petpooja item (or variation) id; a line that is not linked goes by name.
 */
import { and, eq, inArray } from "drizzle-orm";

import { getEnv } from "@/lib/env";
import { db } from "@/server/db";
import {
  integrationItemLinks,
  orderFulfilmentArrangements,
  orderItems,
  orderMoneyFlows,
  orders,
  petpoojaStores,
  shops,
  users,
  type Order,
} from "@/server/db/schema";
import { indexMenu, type MenuEntry } from "@/server/integrations/adapters/petpooja";
import type { PetpoojaConnection } from "./connection";

const rupees = (paise: number) => (Math.round(paise) / 100).toFixed(2);

/** "YYYY-MM-DD" and "HH:mm:ss" in IST. */
export function istParts(at: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${hour}:${get("minute")}:${get("second")}` };
}

export function petpoojaCallbackUrl(): string {
  const env = getEnv();
  const base = (env.PAYMENT_PUBLIC_BASE_URL ?? env.AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "");
  const token = env.PETPOOJA_WEBHOOK_SECRET ? `?token=${encodeURIComponent(env.PETPOOJA_WEBHOOK_SECRET)}` : "";
  return `${base}/api/webhooks/petpooja/callback${token}`;
}

export interface OrderShape {
  orderType: "H" | "P";
  selfDelivery: boolean;
}

/** Pickup → P (parcel); the restaurant's own delivery → enable_delivery 1; otherwise a GoKesari rider. */
export async function orderShapeFor(order: Pick<Order, "id">, connection: PetpoojaConnection): Promise<OrderShape> {
  const [arrangement] = await db
    .select({ option: orderFulfilmentArrangements.option })
    .from(orderFulfilmentArrangements)
    .where(eq(orderFulfilmentArrangements.orderId, order.id))
    .limit(1);
  if (arrangement?.option === "PICKUP") return { orderType: "P", selfDelivery: false };
  if (arrangement?.option === "SHOP_DELIVERY") return { orderType: "H", selfDelivery: true };
  if (arrangement?.option === "GOKESARI_PARTNER") return { orderType: "H", selfDelivery: false };
  return { orderType: "H", selfDelivery: connection.config.delivery === "RESTAURANT" };
}

interface LineTax {
  id: string;
  name: string;
  percent: number;
  amountPaise: number;
}

/** A line's GST (included in its total) spread over the menu item's taxes, or CGST / SGST halves. */
export function splitLineTax(lineTotalPaise: number, rateBp: number | null, taxPaise: number | null, entry: MenuEntry | null): LineTax[] {
  const menuPercent = entry ? entry.taxes.reduce((s, t) => s + t.percent, 0) : 0;
  const percent = rateBp != null ? rateBp / 100 : menuPercent;
  if (percent <= 0) return [];
  const total = taxPaise ?? Math.round(lineTotalPaise - lineTotalPaise / (1 + percent / 100));
  const parts = entry && entry.taxes.length > 0 && Math.abs(menuPercent - percent) < 0.01 ? entry.taxes : [
    { id: "", name: "CGST", percent: percent / 2 },
    { id: "", name: "SGST", percent: percent / 2 },
  ];
  const sum = parts.reduce((s, t) => s + t.percent, 0) || 1;
  let left = total;
  return parts.map((t, i) => {
    const amount = i === parts.length - 1 ? left : Math.round((total * t.percent) / sum);
    left -= amount;
    return { id: t.id, name: t.name, percent: t.percent, amountPaise: amount };
  });
}

export interface SaveOrderBuild {
  body: Record<string, unknown>;
  shape: OrderShape;
  clientOrderId: string;
}

/** The Save Order body for one order (keys added by the caller). */
export async function buildSaveOrder(orderId: string, connection: PetpoojaConnection): Promise<SaveOrderBuild> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new Error(`Order ${orderId} not found.`);
  const [shop] = await db
    .select({ name: shops.name, phone: shops.phone, line1: shops.addressLine1, line2: shops.addressLine2 })
    .from(shops)
    .where(eq(shops.id, order.shopId));
  const [customer] = await db.select({ name: users.name, email: users.email, phone: users.phone }).from(users).where(eq(users.id, order.userId));
  const lines = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const [flow] = await db.select({ foodGstLiable: orderMoneyFlows.foodGstLiable }).from(orderMoneyFlows).where(eq(orderMoneyFlows.orderId, orderId));
  const [store] = await db.select({ menu: petpoojaStores.menu }).from(petpoojaStores).where(eq(petpoojaStores.integrationId, connection.integration.id));
  const menu = store?.menu ? indexMenu(store.menu) : new Map<string, MenuEntry>();
  const productIds = [...new Set(lines.map((l) => l.shopProductId))];
  const links = productIds.length
    ? await db
        .select({ shopProductId: integrationItemLinks.shopProductId, externalId: integrationItemLinks.externalId })
        .from(integrationItemLinks)
        .where(
          and(
            eq(integrationItemLinks.integrationId, connection.integration.id),
            eq(integrationItemLinks.matchStatus, "MATCHED"),
            inArray(integrationItemLinks.shopProductId, productIds),
          ),
        )
    : [];
  const externalOf = new Map(links.map((l) => [l.shopProductId!, l.externalId]));
  const shape = await orderShapeFor(order, connection);
  const liability = flow?.foodGstLiable === "GOKESARI_S95" ? "vendor" : "restaurant";

  const taxTotals = new Map<string, { id: string; title: string; percent: number; amountPaise: number }>();
  let taxTotalPaise = 0;
  const items = lines.map((line) => {
    const externalId = externalOf.get(line.shopProductId) ?? "";
    const entry = externalId ? (menu.get(externalId) ?? null) : null;
    const qty = line.quantityMilli / 1000;
    const taxes = splitLineTax(line.lineTotalPaise, line.gstRateBp, line.taxPaise, entry);
    for (const t of taxes) {
      const key = `${t.id}|${t.name}|${t.percent}`;
      const acc = taxTotals.get(key) ?? { id: t.id, title: t.name, percent: t.percent, amountPaise: 0 };
      acc.amountPaise += t.amountPaise;
      taxTotals.set(key, acc);
      taxTotalPaise += t.amountPaise;
    }
    return {
      id: externalId,
      name: (entry?.name ?? line.productNameSnapshot).slice(0, 250),
      tax_inclusive: true,
      gst_liability: liability,
      item_tax: taxes.map((t) => ({ id: t.id, name: t.name, tax_percentage: String(t.percent), amount: rupees(t.amountPaise) })),
      item_discount: "0",
      price: rupees(line.unitPricePaise),
      final_price: rupees(qty > 0 ? line.lineTotalPaise / qty : line.lineTotalPaise),
      quantity: Number.isInteger(qty) ? String(qty) : qty.toFixed(3),
      description: line.packLabel ?? "",
      variation_name: entry?.variationName ?? "",
      variation_id: entry?.variationId ?? "",
      AddonItem: { details: [] as unknown[] },
    };
  });

  const created = istParts(order.createdAt);
  const vendorGst = liability === "vendor" ? taxTotalPaise : 0;
  const cod = order.paymentMethod === "COD";
  const address = order.deliveryAddressSnapshot;
  const addressText = address
    ? [address.line1, address.line2, address.landmark, address.area, address.city, address.pincode].filter((p) => p && String(p).trim()).join(", ")
    : "";
  const body: Record<string, unknown> = {
    orderinfo: {
      OrderInfo: {
        Restaurant: {
          details: {
            res_name: shop?.name ?? "",
            address: [shop?.line1, shop?.line2].filter(Boolean).join(", "),
            contact_information: shop?.phone ?? "",
            restID: connection.config.restId,
          },
        },
        Customer: {
          details: {
            email: customer?.email ?? "",
            name: customer?.name ?? "GoKesari customer",
            address: addressText,
            phone: (customer?.phone ?? "").replace(/\D/g, "").slice(-10),
            latitude: address?.latitude ?? "",
            longitude: address?.longitude ?? "",
          },
        },
        Order: {
          details: {
            orderID: order.orderNumber,
            preorder_date: created.date,
            preorder_time: created.time,
            service_charge: "0",
            sc_tax_amount: "0",
            delivery_charges: rupees(order.deliveryFeePaise),
            dc_tax_percentage: "0",
            dc_tax_amount: "0",
            packing_charges: "0",
            pc_tax_amount: "0",
            pc_tax_percentage: "0",
            order_type: shape.orderType,
            advanced_order: "N",
            urgent_order: false,
            payment_type: cod ? "COD" : order.paymentMethod === "WALLET" ? "OTHER" : "ONLINE",
            table_no: "",
            no_of_persons: "0",
            discount_total: rupees(order.discountPaise),
            tax_total: rupees(taxTotalPaise),
            discount_type: "F",
            total: rupees(order.totalPaise - vendorGst),
            description: order.notes ?? "",
            created_on: `${created.date} ${created.time}`,
            enable_delivery: shape.selfDelivery ? 1 : 0,
            callback_url: petpoojaCallbackUrl(),
            ...(cod && shape.selfDelivery ? { collect_cash: rupees(order.totalPaise) } : {}),
          },
        },
        OrderItem: { details: items },
        Tax: {
          details: [...taxTotals.values()].map((t) => ({
            id: t.id,
            title: t.title,
            type: "P",
            price: String(t.percent),
            tax: rupees(t.amountPaise),
            restaurant_liable_amt: liability === "restaurant" ? rupees(t.amountPaise) : "0.00",
          })),
        },
        Discount: {
          details: order.discountPaise > 0 ? [{ id: "", title: "GoKesari discount", type: "F", price: rupees(order.discountPaise) }] : [],
        },
      },
      udid: "",
      device_type: "Web",
    },
  };
  return { body, shape, clientOrderId: order.orderNumber };
}
