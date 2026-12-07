/**
 * Shop software import (PR #725 + fixes #730 for D-173 / D-174 / D-175), re-test on test.gokesari.com.
 * Owner hand run of 30-Nov-2026: docs/testing/qa-runs/2026-11-30-staging-shop-software-import-manual.json.
 *
 *   D-175 staff do not see the purchase-price column in an upload's sample rows without showCost=1;
 *   D-173 a new product added from the software gets the software's stock (tracked);
 *   D-174 after the owner deletes it, re-importing the same stock shows "You deleted this product…".
 *
 * Signed tier, shop A (the test shop). The check connects "Other software (Excel / CSV)", uploads one new item
 * (QA-IMP-<run>), applies, deletes the new listing, re-imports and disconnects again. The catalogue product the
 * import creates waits in the catalogue approval queue (owners cannot remove it) — named in the result.
 */
import { as } from "../lib/actors";
import { shopOf } from "../lib/flows";
import { call, expectStatus, RUN, why } from "../lib/http";
import { blocked, expect, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 420_000 };
const OLD_IMPORT = "88ab583c-07c4-4d76-a3dd-d4ca216a4a2f"; // import5-b-higher.csv of 30-Nov (has a Purchase Price column)

qa("TC-SSI-016", "D-175 re-test: staff read an upload without showCost — the Purchase Price column is blank in the sample rows; the owner still sees it", async () => {
  const shop = await shopOf("A");
  const admin = await call(await as("admin"), "GET", `/api/shops/${shop.id}/integration/imports/${OLD_IMPORT}`);
  if (admin.status === 404) blocked("the 30-Nov upload is no longer on this site");
  expectStatus(admin, 200, "admin reads the upload");
  const u = admin.body?.upload ?? admin.body;
  const headers = (u.headers ?? u.headings) as string[];
  const col = headers.indexOf(u.mapping?.cost ?? "Purchase Price");
  expect(col, "cost column mapped").toBeGreaterThanOrEqual(0);
  const staffCells = ((u.sampleRows ?? u.sample) as string[][]).map((r) => r[col]);
  expect(staffCells.every((c) => !c), `staff sample cost cells: ${JSON.stringify(staffCells)}`).toBe(true);
  const owner = await call(await as("shop"), "GET", `/api/shops/${shop.id}/integration/imports/${OLD_IMPORT}`);
  expectStatus(owner, 200, "owner reads the upload");
  const ou = owner.body?.upload ?? owner.body;
  const ownerCells = ((ou.sampleRows ?? ou.sample) as string[][]).map((r) => r[col]);
  expect(ownerCells.some((c) => Boolean(c)), "owner sees the purchase prices").toBe(true);
  return `staff: ${JSON.stringify(staffCells)}; owner: ${JSON.stringify(ownerCells)}`;
}, signed);

async function waitApplied(shopId: string, importId: string) {
  const owner = await as("shop");
  for (let i = 0; i < 30; i++) {
    const res = await call(owner, "GET", `/api/shops/${shopId}/integration/imports/${importId}`);
    const u = res.body?.upload ?? res.body;
    // APPLIED is written before the rows are done: wait until the summary is there and nothing runs.
    if ((u?.status === "APPLIED" && u?.summary && !u?.running) || u?.status === "FAILED") return u;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  throw new Error(`import ${importId} not applied after 60 s`);
}

async function importCsv(shopId: string, csv: string, name: string) {
  const owner = await as("shop");
  const up = await call(owner, "POST", `/api/shops/${shopId}/integration/imports`, undefined, { multipart: { file: { name, mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") } } });
  expectStatus(up, [200, 201], `upload ${name}`);
  const id = up.body?.id ?? up.body?.upload?.id;
  const mapping = { name: "Item Name", barcode: "Barcode", mrp: "MRP", price: "Sale Price", cost: "Purchase Price", stock: "Stock" };
  expectStatus(await call(owner, "PUT", `/api/shops/${shopId}/integration/imports/${id}/mapping`, { mapping }), 200, "mapping");
  expectStatus(await call(owner, "POST", `/api/shops/${shopId}/integration/imports/${id}/apply`, {}), [200, 202], "apply");
  return { id, result: await waitApplied(shopId, id) };
}

qa(["TC-SSI-007", "TC-SSI-023"], "D-173 / D-174 re-test: a new item from the software gets its stock (tracked); after the owner deletes it, an unchanged re-import shows 'You deleted this product…'", async () => {
  const shop = await shopOf("A");
  const owner = await as("shop");
  const before = await call(owner, "GET", `/api/shops/${shop.id}/integration`);
  expectStatus(before, 200, "integration");
  if (before.body?.integration) blocked(`shop A is connected to ${before.body.integration.provider} already — not changed by this check`);
  const tag = `QA-IMP-${RUN.replace(/[^a-z0-9]/gi, "").slice(-6)}`;
  // A made-up name unlike any catalogue product, so the import creates it rather than suggesting a match.
  const syll = ["zor", "vex", "qui", "lbe", "rry", "pli", "mto", "kva", "rne", "gris", "dal", "mox", "wen", "tav", "ril"];
  const word = () => Array.from({ length: 3 }, () => syll[Math.floor(Math.random() * syll.length)]).join("");
  const item = `${tag} ${word()} ${word()} Peda`;
  const csv = `Item Name,Barcode,MRP,Sale Price,Purchase Price,Stock\n${item},,120,99,70.53,7\n`;
  let listingId = "";
  const notes: string[] = [];
  const connect = await call(owner, "PUT", `/api/shops/${shop.id}/integration`, { provider: "GENERIC_FILE", config: {} });
  expectStatus(connect, 200, `connect GENERIC_FILE (${why(connect)})`);
  try {
    const first = await importCsv(shop.id, csv, `${tag}-1.csv`);
    notes.push(`import 1 ${first.result.status} ${JSON.stringify(first.result.summary)}`);
    const rows = (await call(owner, "GET", `/api/shops/${shop.id}/products`)).body as { id: string; trackInventory: boolean; onlineStock: number; product?: { name: string } }[];
    const listing = rows.find((r) => r.product?.name === item);
    if (!listing && (first.result.summary?.suggested ?? 0) > 0) blocked(`the import suggested a catalogue match for "${item}" instead of creating it: ${JSON.stringify(first.result.summary)}`);
    expect(listing, `listing "${item}" created`).toBeTruthy();
    listingId = listing!.id;
    notes.push(`listing trackInventory ${listing!.trackInventory}, onlineStock ${listing!.onlineStock}`);
    // D-173: the software's stock is applied and tracked.
    expect.soft(listing!.trackInventory, "D-173: new listing tracks stock").toBe(true);
    expect.soft(listing!.onlineStock, "D-173: stock from the file").toBe(7);
    // D-174: delete, then the same file again.
    const del = await call(owner, "DELETE", `/api/shop-products/${listingId}`);
    expectStatus(del, 200, "owner deletes the listing");
    const second = await importCsv(shop.id, csv, `${tag}-2.csv`);
    notes.push(`import 2 ${second.result.status} ${JSON.stringify(second.result.summary)}`);
    const items = await call(owner, "GET", `/api/shops/${shop.id}/integration/items?q=${encodeURIComponent(tag)}`);
    expectStatus(items, 200, "items");
    const text = JSON.stringify(items.body);
    const note = text.match(/You deleted this product[^"]*/)?.[0] ?? null;
    notes.push(`note after unchanged re-import: ${note ?? "(none)"}`);
    expect.soft(note, "D-174: deleted note shown after an unchanged re-import").toBeTruthy();
    const after = (await call(owner, "GET", `/api/shops/${shop.id}/products`)).body as { id: string }[];
    expect.soft(after.some((r) => r.id === listingId), "the deleted listing stays hidden").toBe(false);
    return notes.join(" | ");
  } finally {
    if (listingId) await call(owner, "DELETE", `/api/shop-products/${listingId}`);
    const dis = await call(owner, "POST", `/api/shops/${shop.id}/integration/disconnect`, {});
    if (![200, 204].includes(dis.status)) console.error(`[ssi] disconnect ${dis.status} ${dis.text.slice(0, 200)}`);
    console.log(`[ssi] ${notes.join(" | ")} — catalogue product "${item}" left in the approval queue`);
  }
}, signed);
