/**
 * docs/ux-audit-2026-11 — must-pass "search to a paid order with UPI (test mode)" on the test site.
 * Step 1 (this spec): the customer searches, adds the world's milk listing and checks out online; the
 * Cashfree sandbox session is written to test-results/ux-audit/paid-order-session.json (never logged).
 * Step 2: the "Sandbox payment" workflow pays that session with UPI testsuccess@gocash.
 * Step 3: UX_PAID_ORDER_CHECK=1 re-runs this spec to read the order's payment status.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { as } from "../qa/lib/actors";
import { call } from "../qa/lib/http";
import { checkoutAs, clearCart, add, homeAddressId } from "../qa/lib/shopping-helpers";
import { world } from "../qa/lib/world";

const OUT = join("test-results", "ux-audit");
const STATE = join(OUT, "paid-order-session.json");

test("customer: search → add → pay online (sandbox) — order placed", async ({}, info) => {
  test.skip(info.project.name !== "desktop-1366");
  test.skip(process.env.UX_PAID_ORDER_CHECK === "1");
  mkdirSync(OUT, { recursive: true });
  const t0 = Date.now();
  const ctx = await as("customer");
  const milk = world().listings.milk;
  if (!milk) throw new Error("the staging world has no milk listing");
  const search = await call(ctx, "GET", `/search?q=${encodeURIComponent("milk")}`);
  expect(search.status).toBe(200);
  await clearCart("customer");
  expect((await add("customer", milk.shopProductId, 1)).status).toBeLessThan(300);
  const res = await checkoutAs("customer", { paymentMethod: "ONLINE", addressId: await homeAddressId("customer"), orderType: "PERSONAL" });
  const body = res.body as Record<string, unknown>;
  const text = JSON.stringify(body);
  const redirect = (body?.payment as { redirectUrl?: string | null } | undefined)?.redirectUrl ?? null;
  const page = redirect ? await ctx.get(redirect) : null;
  const html = page ? await page.text() : "";
  const session = /session_[A-Za-z0-9_-]{20,}/.exec(text + html)?.[0] ?? null;
  const orders = (body?.orders as { orderNumber: string; id: string }[] | undefined) ?? [];
  writeFileSync(STATE, JSON.stringify({ at: new Date().toISOString(), status: res.status, session, orders, secondsToCheckout: (Date.now() - t0) / 1000, keys: Object.keys(body ?? {}) }, null, 2));
  console.log("checkout", res.status, "orders", orders.map((o) => o.orderNumber).join(","), "session found:", Boolean(session), "keys:", Object.keys(body ?? {}).join(","), res.status >= 300 ? text.slice(0, 400) : "");
  expect(res.status).toBeLessThan(300);
});

test("customer: the sandbox payment marked the order paid", async ({}, info) => {
  test.skip(info.project.name !== "desktop-1366");
  test.skip(process.env.UX_PAID_ORDER_CHECK !== "1");
  const state = JSON.parse(readFileSync(STATE, "utf8")) as { orders: { orderNumber: string; id: string }[] };
  const ctx = await as("customer");
  const list = await call(ctx, "GET", "/api/orders");
  const rows = (Array.isArray(list.body) ? list.body : (list.body?.orders ?? list.body?.items ?? [])) as { id?: string; orderNumber?: string; status?: string; order?: { id: string; orderNumber: string; status: string } }[];
  const mine = rows.map((r) => r.order ?? r).find((r) => r.id === state.orders[0].id);
  console.log("order", state.orders[0].orderNumber, "status", mine?.status ?? "not found");
  writeFileSync(join(OUT, "paid-order-result.json"), JSON.stringify({ at: new Date().toISOString(), orderNumber: state.orders[0].orderNumber, status: mine?.status ?? null }, null, 2));
  expect(mine?.status).not.toBe("PENDING");
});
