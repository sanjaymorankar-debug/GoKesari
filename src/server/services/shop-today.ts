/**
 * The shop owner's home (docs/seller-dashboard-2026-12): sales by day and the
 * newest orders waiting for Accept / Reject. Read-only.
 */
import { sql } from "drizzle-orm";

import { getEnv } from "@/lib/env";
import { db } from "@/server/db";
import { listOrdersForShop } from "@/server/services/orders";

/** Orders that never became a sale (unpaid, cancelled, refunded, failed or sent back). */
const NOT_A_SALE = ["PENDING", "CANCELLED", "PAYMENT_FAILED", "WALLET_INSUFFICIENT", "REFUND_PENDING", "REFUNDED", "FAILED", "RETURNED"] as const;

export interface SalesDay {
  /** "2026-12-16" in the shop's local calendar. */
  date: string;
  salesPaise: number;
  orders: number;
}

/** Sales of each of the last `days` days, today last; a day without orders is there with 0. */
export async function getShopSalesByDay(shopId: string, days = 14): Promise<SalesDay[]> {
  const tz = getEnv().APP_TIMEZONE;
  const notSale = sql.join(NOT_A_SALE.map((s) => sql`${s}`), sql`, `);
  const rows = await db.execute<{ day: string; sales: string; n: string }>(sql`
    WITH today AS (SELECT (now() AT TIME ZONE ${tz})::date AS d)
    SELECT to_char(g.day, 'YYYY-MM-DD') AS day, COALESCE(SUM(o.total_paise), 0) AS sales, COUNT(o.id) AS n
    FROM today, generate_series(today.d - ${days - 1}::int, today.d, interval '1 day') AS g(day)
    LEFT JOIN orders o ON o.shop_id = ${shopId}
      AND (o.created_at AT TIME ZONE ${tz})::date = g.day::date
      AND o.status::text NOT IN (${notSale})
    GROUP BY g.day ORDER BY g.day`);
  return [...rows].map((r) => ({ date: r.day, salesPaise: Number(r.sales), orders: Number(r.n) }));
}

export interface NewOrderCard {
  id: string;
  orderNumber: string;
  totalPaise: number;
  items: number;
  createdAt: string;
  acceptByAt: string | null;
}

/** The newest orders waiting for the shop (status CONFIRMED), at most `limit`. */
export async function listNewOrdersForHome(shopId: string, limit = 3): Promise<NewOrderCard[]> {
  const rows = await listOrdersForShop(shopId, { status: "CONFIRMED", limit });
  return rows.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    totalPaise: o.totalPaise,
    items: o.items.length,
    createdAt: o.createdAt.toISOString(),
    acceptByAt: o.acceptByAt ? o.acceptByAt.toISOString() : null,
  }));
}
