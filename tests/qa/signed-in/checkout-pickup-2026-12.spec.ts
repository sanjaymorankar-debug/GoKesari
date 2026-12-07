/**
 * Checkout for pickup orders (owner, 30-Nov / 02-Dec-2026):
 *   #742 pickup today, tomorrow or the day after (src/lib/pickup-slots.ts);
 *   #743 cash for pickup-only shops + the wallet shown greyed out with an "Add money to wallet" link when short;
 *   #769 a pickup-only cart's cash option reads "Pay cash at the shop".
 *
 * Signed tier. Shop A (E2E Four Features Bakery) delivers on the test site, so each check that needs a pickup-only
 * shop has the shop owner switch shop A to pickup-only (deliveryAvailable false) and, where cash is needed, cash on
 * (codEnabled true), and puts both back in `finally` whatever happens (E-46: a leaked setting broke later checks).
 */
import { as, pageAs } from "../lib/actors";
import { emptyCart, shopOf, type Listing } from "../lib/flows";
import { call, expectStatus, RUN, why } from "../lib/http";
import { blocked, expect, qa } from "../lib/record";
import { world } from "../lib/world";

const signed = { tier: "signed" as const, timeout: 300_000 };

/** Shop A's delivery / cash settings for one check; always put back. */
async function withShopA<T>(patch: { deliveryAvailable?: boolean; codEnabled?: boolean }, fn: () => Promise<T>): Promise<T> {
  const shop = await shopOf("A");
  const owner = await as("shop");
  const current = await call(owner, "PATCH", `/api/shops/${shop.id}`, {});
  expectStatus(current, 200, "read shop A's settings");
  const before = { deliveryAvailable: current.body?.deliveryAvailable ?? true, codEnabled: current.body?.codEnabled ?? false };
  expectStatus(await call(owner, "PATCH", `/api/shops/${shop.id}`, patch), 200, `shop A ${JSON.stringify(patch)}`);
  try {
    return await fn();
  } finally {
    const back = await call(owner, "PATCH", `/api/shops/${shop.id}`, before);
    if (back.status !== 200) console.error(`[pickup] shop A settings NOT restored (${back.status}): ${back.text.slice(0, 200)}`);
  }
}

/**
 * A shop-A listing on sale online, read as the shop owner (the staging operations session that
 * flows.sellable() reads with has expired, and a guest sees no stock counts).
 */
async function sellable(_key: "A", minStock = 1, pick: "cheapest" | "priciest" = "cheapest"): Promise<Listing> {
  const shop = await shopOf("A");
  const res = await call(await as("shop"), "GET", `/api/shops/${shop.id}/products?onlineOnly=true`);
  expectStatus(res, 200, "shop A's listings (owner)");
  type Row = { id: string; productId: string; onlinePricePaise: number | null; onlineSaleEnabled: boolean; isAvailable?: boolean; isActive?: boolean; trackInventory: boolean; onlineStock: number; maximumOrderQuantity: number | null; product?: { name: string; mrpPaise?: number | null } };
  const rows = (res.body as Row[])
    .filter((r) => r.onlineSaleEnabled && r.isActive !== false && r.isAvailable !== false && (r.onlinePricePaise ?? 0) > 0 && r.maximumOrderQuantity == null && (!r.trackInventory || r.onlineStock >= minStock + 2))
    .sort((a, b) => (a.onlinePricePaise ?? 0) - (b.onlinePricePaise ?? 0));
  const row = pick === "priciest" ? rows.at(-1) : rows[0];
  if (!row) blocked(`no shop-A product on sale online with ${minStock}+ in stock`);
  return { shopProductId: row.id, productId: row.productId, name: row.product?.name ?? "", pricePaise: row.onlinePricePaise, mrpPaise: row.product?.mrpPaise ?? null, stock: row.trackInventory ? row.onlineStock : undefined, shopId: shop.id, shopName: shop.name } as Listing;
}

/** The customer's cart holds `quantity` of one shop-A listing. */
async function cartWith(quantity = 1, pick: "cheapest" | "priciest" = "cheapest") {
  const listing = await sellable("A", quantity, pick);
  await emptyCart("customer");
  const added = await call(await as("customer"), "POST", "/api/cart", { shopProductId: listing.shopProductId, quantity });
  if (added.status === 409 || added.status === 422) blocked(`"${listing.name}" x${quantity} cannot be added — ${why(added)}`);
  expectStatus(added, [200, 201], "add to cart");
  return listing;
}

function istDayLabel(offset: number) {
  const ist = new Date(Date.now() + 330 * 60_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + offset));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const mo = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  return `${wd} ${d.getUTCDate()} ${mo}`;
}

qa(["TC-PICK-001", "TC-PICK-002"], "pickup-only cart: pickup times for Today (as soon as ready + next hours), Tomorrow and the day after (10 AM, 2 PM, 6 PM)", async ({ browser }) => {
  return withShopA({ deliveryAvailable: false }, async () => {
    await cartWith(1);
    const { context, page } = await pageAs(browser, "customer");
    try {
      await page.goto("/cart");
      const panel = page.getByTestId("pickup-panel");
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(`Pick up from ${world().shops.A?.name ?? "E2E Four Features Bakery"}`);
      const days = page.getByTestId("pickup-day");
      await expect(days).toHaveCount(3);
      const labels = await days.locator("p").allInnerTexts();
      expect(labels.map((l) => l.trim())).toEqual(["Today", "Tomorrow", istDayLabel(2)]);
      const today = days.nth(0).getByRole("button");
      await expect(today.first()).toHaveText("As soon as it is ready");
      for (const i of [1, 2]) {
        await expect(days.nth(i).getByRole("button")).toHaveText(["Around 10:00 AM", "Around 2:00 PM", "Around 6:00 PM"]);
      }
      // Selecting a later-day slot marks it pressed.
      const tomorrow2pm = days.nth(1).getByRole("button", { name: "Around 2:00 PM" });
      await tomorrow2pm.click();
      await expect(tomorrow2pm).toHaveAttribute("aria-pressed", "true");
      await expect(today.first()).toHaveAttribute("aria-pressed", "false");
      // The delivery-address block is hidden for a pickup-only cart.
      await expect(page.locator("#deliver-to")).toBeHidden();
      return `days ${labels.join(" / ")}; Today slots: ${(await today.allInnerTexts()).join(", ")}; Tomorrow 2 PM selectable`;
    } finally {
      await context.close();
      await emptyCart("customer");
    }
  });
}, { ...signed, mobile: true });

qa(["TC-PICK-003", "TC-PICK-004", "TC-PICK-005"], "pickup-only shop with cash on: \"Pay cash at the shop\" is offered and enabled; the order is placed as cash, pickup, with the chosen pickup time as the shop's note", async ({ browser }) => {
  return withShopA({ deliveryAvailable: false, codEnabled: true }, async () => {
    const listing = await cartWith(1);
    const { context, page } = await pageAs(browser, "customer");
    let orderId = "";
    try {
      await page.goto("/cart");
      const pay = page.getByTestId("payment-method");
      const cash = pay.getByRole("radio", { name: "Pay cash at the shop", exact: true });
      await expect(cash).toBeVisible();
      await expect(cash).toBeEnabled();
      await expect(pay.getByRole("radio", { name: "Cash on delivery", exact: true })).toHaveCount(0);
      await cash.check();
      await page.getByTestId("pickup-day").nth(1).getByRole("button", { name: "Around 10:00 AM" }).click();
      const placed = page.waitForResponse((r) => r.url().endsWith("/api/checkout") && r.request().method() === "POST", { timeout: 120_000 });
      await page.getByRole("button", { name: /^Place order/ }).click();
      const ignore = page.getByRole("button", { name: "Ignore and continue" });
      await ignore.waitFor({ state: "visible", timeout: 8_000 }).then(() => ignore.click()).catch(() => {});
      const res = await placed;
      const body = await res.json().catch(() => null);
      if (res.status() === 403 && body?.error?.details?.stepUp) blocked(`checkout asked for a ${body.error.details.stepUp} step (no code can be read here)`);
      expect(res.status(), `checkout: ${JSON.stringify(body?.error ?? {}).slice(0, 200)}`).toBe(201);
      const order = body.orders[0];
      orderId = order.id;
      // The order as stored (the customer's order list carries the payment method and the note the shop reads).
      const list = await call(await as("customer"), "GET", "/api/orders");
      expectStatus(list, 200, "customer's orders");
      const rows = (Array.isArray(list.body) ? list.body : (list.body?.orders ?? [])) as Record<string, unknown>[];
      const row = rows.find((o) => o.id === orderId);
      expect(row, `order ${order.orderNumber} in the list`).toBeTruthy();
      expect(row?.shopId).toBe(listing.shopId);
      const text = JSON.stringify(row);
      expect(text, "payment method COD").toMatch(/"paymentMethod":"COD"/);
      expect(text, "pickup note sent to the shop").toContain("Pickup: Tomorrow, around 10:00 AM");
      return `order ${order.orderNumber} (${order.status}) COD, note "Pickup: Tomorrow, around 10:00 AM"`;
    } finally {
      await context.close();
      if (orderId) {
        const c = await call(await as("customer"), "PATCH", `/api/orders/${orderId}/status`, { status: "CANCELLED", note: `QA ${RUN} pickup clean-up` });
        if (c.status !== 200) await call(await as("shop"), "PATCH", `/api/orders/${orderId}/status`, { status: "CANCELLED", note: `QA ${RUN} pickup clean-up` });
      }
      await emptyCart("customer");
    }
  });
}, signed);

qa("TC-PICK-006", "pickup order paid in cash: the pay button speaks of paying at the shop, not \"cash on delivery\"", async ({ browser }) => {
  return withShopA({ deliveryAvailable: false, codEnabled: true }, async () => {
    await cartWith(1);
    const { context, page } = await pageAs(browser, "customer");
    try {
      await page.goto("/cart");
      await page.getByTestId("payment-method").getByRole("radio", { name: "Pay cash at the shop", exact: true }).check();
      const button = page.getByRole("button", { name: /^Place order/ });
      await expect(button).toBeVisible();
      const label = (await button.innerText()).trim();
      expect(label, "pay button of a pickup-only cash order").not.toMatch(/cash on delivery/i);
      return `button "${label}"`;
    } finally {
      await context.close();
      await emptyCart("customer");
    }
  });
}, signed);

qa("TC-PICK-007", "pickup-only shop that takes no cash: the cash option is disabled with \"… does not accept cash at the shop.\"", async ({ browser }) => {
  return withShopA({ deliveryAvailable: false, codEnabled: false }, async () => {
    await cartWith(1);
    const { context, page } = await pageAs(browser, "customer");
    try {
      await page.goto("/cart");
      const pay = page.getByTestId("payment-method");
      await expect(pay.getByRole("radio", { name: "Pay cash at the shop", exact: true })).toBeDisabled();
      await expect(pay).toContainText("does not accept cash at the shop.");
      return "disabled with the at-the-shop reason";
    } finally {
      await context.close();
      await emptyCart("customer");
    }
  });
}, signed);

qa("TC-PICK-008", "API: cash for a pickup-only shop is accepted with pickupAtShop, refused for delivery (\"does not deliver\")", async () => {
  return withShopA({ deliveryAvailable: false, codEnabled: true }, async () => {
    const listing = await cartWith(1);
    const customer = await as("customer");
    const refused = await call(customer, "POST", "/api/checkout", { requestId: `qa-${RUN}-pick-del`, addressId: null, paymentMethod: "COD", acknowledgeClosedShopIds: [listing.shopId] }, { rawCheckout: true });
    expect([409, 422], `cash delivery from a pickup-only shop: ${refused.status} ${why(refused)}`).toContain(refused.status);
    let orderId = "";
    try {
      const ok = await call(customer, "POST", "/api/checkout", { requestId: `qa-${RUN}-pick-ok`, addressId: null, paymentMethod: "COD", pickupAtShop: true, notes: "Pickup: As soon as it is ready", acknowledgeClosedShopIds: [listing.shopId] });
      if (ok.status === 403) blocked(`checkout step-up asked: ${why(ok)}`);
      expectStatus(ok, 201, "COD pickup checkout");
      orderId = ok.body.orders[0].id;
      return `delivery refused (${refused.status}: ${why(refused)}); pickup accepted → ${ok.body.orders[0].orderNumber} ${ok.body.orders[0].status}`;
    } finally {
      if (orderId) {
        const c = await call(customer, "PATCH", `/api/orders/${orderId}/status`, { status: "CANCELLED", note: `QA ${RUN} pickup clean-up` });
        if (c.status !== 200) await call(await as("shop"), "PATCH", `/api/orders/${orderId}/status`, { status: "CANCELLED", note: `QA ${RUN} pickup clean-up` });
      }
      await emptyCart("customer");
    }
  });
}, signed);

qa("TC-PICK-009", "wallet short of the order: the wallet is shown greyed out with the shortfall and an \"Add money to wallet\" link to /wallet", async ({ browser }) => {
  const w = await call(await as("customer"), "GET", "/api/wallet");
  expectStatus(w, 200, "wallet");
  const balance = Number(w.body?.wallet?.balancePaise ?? 0);
  const listing = await sellable("A", 1, "priciest");
  const qty = Math.floor(balance / Number(listing.pricePaise)) + 1;
  if (listing.stock !== undefined && qty > listing.stock) blocked(`the wallet (₹${balance / 100}) covers all ${listing.stock} of the priciest item "${listing.name}" — cannot make a cart larger than the wallet`);
  await emptyCart("customer");
  const added = await call(await as("customer"), "POST", "/api/cart", { shopProductId: listing.shopProductId, quantity: qty });
  if (added.status === 409 || added.status === 422) blocked(`${qty} × "${listing.name}" cannot be added — ${why(added)}`);
  expectStatus(added, [200, 201], "add to cart");
  const { context, page } = await pageAs(browser, "customer");
  try {
    await page.goto("/cart");
    const short = page.getByTestId("wallet-short-option");
    await expect(short).toBeVisible();
    await expect(short.getByRole("radio")).toBeDisabled();
    await expect(short).toContainText(/₹[\d,.]+/);
    const link = page.getByTestId("wallet-topup-link");
    await expect(link).toHaveText("Add money to wallet");
    await expect(link).toHaveAttribute("href", "/wallet");
    return `cart ${qty} × ${listing.name} > wallet ₹${(balance / 100).toFixed(2)}: "${(await short.innerText()).replace(/\s+/g, " ").trim()}"`;
  } finally {
    await context.close();
    await emptyCart("customer");
  }
}, { ...signed, mobile: true });

qa("TC-PICK-010", "a delivery cart keeps \"Cash on delivery\" (pickup wording only for pickup-only carts)", async ({ browser }) => {
  await cartWith(1);
  const { context, page } = await pageAs(browser, "customer");
  try {
    await page.goto("/cart");
    await expect(page.getByTestId("pickup-panel")).toHaveCount(0);
    const pay = page.getByTestId("payment-method");
    await expect(pay.getByRole("radio", { name: "Cash on delivery", exact: true })).toBeVisible();
    await expect(pay.getByRole("radio", { name: "Pay cash at the shop", exact: true })).toHaveCount(0);
    return "delivery cart: no pickup panel, cash reads Cash on delivery";
  } finally {
    await context.close();
    await emptyCart("customer");
  }
}, signed);
