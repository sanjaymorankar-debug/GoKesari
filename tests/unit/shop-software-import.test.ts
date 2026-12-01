/**
 * Shop software import, phase 1 (docs/shop-software-integration-2026-11/PLAN.md, owner answers 30-Nov-2026):
 * the price rules (Q1), "only what changed in the software" (Q8), the purchase cost from Tally / files,
 * and the Busy / Marg column presets. Pure functions: no database.
 */
import { describe, expect, it } from "vitest";

import { parseStockItems } from "@/server/integrations/adapters/tally";
import { busyAdapter, margAdapter, shoperAdapter } from "@/server/integrations/adapters/file";
import { rowsToItems } from "@/server/integrations/file-sync";
import { readSheet } from "@/server/integrations/tabular";
import { changedFields, resolveSoftwarePrice } from "@/server/integrations/pull";
import { ADAPTERS } from "@/server/integrations/registry";

describe("price rules (owner Q1; GoKesari never makes up a price)", () => {
  it("copies MRP and the shop's own price when the software has both", () => {
    expect(resolveSoftwarePrice({ mrpPaise: 5_000, pricePaise: 4_500 }, 5_000)).toEqual({ price: 4_500, mrp: 5_000, note: null, needsPrice: null });
  });

  it("a price above MRP is not used: the price is left alone and the owner is asked", () => {
    const r = resolveSoftwarePrice({ mrpPaise: 5_000, pricePaise: 5_500 }, null);
    expect(r.price).toBeNull();
    expect(r.needsPrice).toMatch(/above its MRP/);
  });

  it("one price below GoKesari's MRP becomes the shop's price, MRP untouched", () => {
    expect(resolveSoftwarePrice({ pricePaise: 4_200 }, 5_000)).toEqual({ price: 4_200, mrp: null, note: null, needsPrice: null });
  });

  it("one price with no lower MRP known is published as MRP and the owner gets a tip", () => {
    const r = resolveSoftwarePrice({ pricePaise: 6_000 }, null);
    expect(r).toMatchObject({ price: 6_000, mrp: 6_000, needsPrice: null });
    expect(r.note).toMatch(/one price/);
    expect(resolveSoftwarePrice({ pricePaise: 5_000 }, 5_000)).toMatchObject({ price: 5_000, mrp: null });
  });

  it("one price above GoKesari's MRP: left alone, the owner is asked", () => {
    const r = resolveSoftwarePrice({ pricePaise: 6_000 }, 5_000);
    expect(r.price).toBeNull();
    expect(r.needsPrice).toMatch(/above the MRP/);
  });

  it("no selling price (only an MRP, or nothing): the price is never set, the owner is asked", () => {
    const onlyMrp = resolveSoftwarePrice({ mrpPaise: 3_000 }, null);
    expect(onlyMrp).toMatchObject({ price: null, mrp: 3_000 });
    expect(onlyMrp.needsPrice).toMatch(/no selling price/);
    expect(resolveSoftwarePrice({}, 3_000)).toMatchObject({ price: null, mrp: null });
  });
});

describe("only what changed in the software is applied (owner Q8)", () => {
  const item = { externalId: "1", name: "Milk", stock: 10, pricePaise: 5_000, mrpPaise: 5_500, costPaise: 4_000, hsn: "0401", gstRateBp: 0 };
  it("first time: everything", () => {
    expect(changedFields(undefined, item)).toEqual({ stock: true, price: true, tax: true, cost: true });
  });
  it("a stock change in the software leaves the price the shop set on GoKesari alone", () => {
    expect(changedFields({ ...item, stock: 12 }, item)).toEqual({ stock: true, price: false, tax: false, cost: false });
  });
  it("an MRP change counts as a price change", () => {
    expect(changedFields({ ...item, mrpPaise: 5_400 }, item).price).toBe(true);
  });
});

describe("Tally: selling price, MRP and private cost", () => {
  const xml = `<ENVELOPE><COLLECTION>
<STOCKITEM NAME="Parle-G 100g">
  <BASEUNITS>Nos</BASEUNITS><CLOSINGBALANCE> 48 Nos</CLOSINGBALANCE><CLOSINGRATE>8.40/Nos</CLOSINGRATE>
  <STANDARDPRICELIST.LIST><DATE>20260401</DATE><RATE>9.50/Nos</RATE></STANDARDPRICELIST.LIST>
  <STANDARDPRICELIST.LIST><DATE>20261101</DATE><RATE>9.75/Nos</RATE></STANDARDPRICELIST.LIST>
  <STANDARDCOSTLIST.LIST><DATE>20261101</DATE><RATE>8.20/Nos</RATE></STANDARDCOSTLIST.LIST>
  <MRPDETAILS.LIST><MRPRATEDETAILS.LIST><MRPRATE>10.00</MRPRATE></MRPRATEDETAILS.LIST></MRPDETAILS.LIST>
</STOCKITEM>
<STOCKITEM NAME="Loose sugar">
  <BASEUNITS>kg</BASEUNITS><CLOSINGBALANCE> 25 kg</CLOSINGBALANCE><CLOSINGRATE>41.00/kg</CLOSINGRATE>
</STOCKITEM>
</COLLECTION></ENVELOPE>`;

  it("takes the latest standard price, the MRP and the standard cost", () => {
    const [biscuit] = parseStockItems(xml);
    expect(biscuit).toMatchObject({ name: "Parle-G 100g", stock: 48, pricePaise: 975, mrpPaise: 1_000, costPaise: 820 });
  });

  it("never sells at the closing rate (Tally's stock valuation): it is only the cost", () => {
    const sugar = parseStockItems(xml)[1];
    expect(sugar.pricePaise).toBeNull();
    expect(sugar.costPaise).toBe(4_100);
  });
});

describe("file imports: purchase price column, Busy and Marg", () => {
  it("reads a purchase / wholesale price column", () => {
    const { items } = rowsToItems(
      ["Item Name", "MRP", "Sale Price", "Purchase Price", "Stock"],
      [["Tata Salt 1kg", "28", "26", "22.50", "40"]],
      { name: "Item Name", mrp: "MRP", price: "Sale Price", cost: "Purchase Price", stock: "Stock" },
    );
    expect(items[0]).toMatchObject({ mrpPaise: 2_800, pricePaise: 2_600, costPaise: 2_250, stock: 40 });
  });

  it("knows Busy and Marg as their own software, with their column names", () => {
    expect(ADAPTERS.BUSY.label).toBe("Busy");
    expect(ADAPTERS.MARG.label).toBe("Marg ERP");
    expect(busyAdapter.itemColumns.sku).toContain("alias");
    expect(margAdapter.itemColumns.name).toContain("product name");
    expect(busyAdapter.itemColumns.cost).toContain("purchase price");
  });
});

describe("Shoper 9 (Tally retail POS) by file (owner 01-Dec-2026)", () => {
  it("is its own software in the list, with Shoper's column names", () => {
    expect(ADAPTERS.SHOPER.label).toBe("Shoper 9 (Tally retail POS)");
    expect(ADAPTERS.SHOPER.transport).toBe("FILE");
    expect(shoperAdapter.itemColumns.sku).toContain("stock no");
    expect(shoperAdapter.itemColumns.stock).toContain("closing qty");
    expect(shoperAdapter.itemColumns.cost).toContain("purchase price");
  });

  it('reads Shoper\'s "|" separated text export', async () => {
    const text = "Stock No|Item Description|MRP|Selling Price|Closing Qty\nSH001|Cotton Shirt M|999|899|12\n";
    const rows = await readSheet(Buffer.from(text), "CSV", 100);
    expect(rows).toEqual([
      ["Stock No", "Item Description", "MRP", "Selling Price", "Closing Qty"],
      ["SH001", "Cotton Shirt M", "999", "899", "12"],
    ]);
    const { items } = rowsToItems(rows[0], rows.slice(1), { sku: "Stock No", name: "Item Description", mrp: "MRP", price: "Selling Price", stock: "Closing Qty" });
    expect(items[0]).toMatchObject({ name: "Cotton Shirt M", mrpPaise: 99_900, pricePaise: 89_900, stock: 12 });
  });

  it("still reads comma, semicolon and tab files as before", async () => {
    expect((await readSheet(Buffer.from("a,b\n1,2\n"), "CSV", 10))[1]).toEqual(["1", "2"]);
    expect((await readSheet(Buffer.from("a;b\n1;2\n"), "CSV", 10))[1]).toEqual(["1", "2"]);
    expect((await readSheet(Buffer.from("a\tb\n1\t2\n"), "CSV", 10))[1]).toEqual(["1", "2"]);
    expect((await readSheet(Buffer.from("name,size|colour\nx,M|red\n"), "CSV", 10))[1]).toEqual(["x", "M|red"]);
  });
});
