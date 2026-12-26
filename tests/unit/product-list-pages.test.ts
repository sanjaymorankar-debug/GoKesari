import { expect, it } from "vitest";

import { byCategory, parsePageNumber, productListPath } from "@/lib/product-list-pages";

it("reads ?page= strictly, so a made-up address is a 404 and not a copy of page 1", () => {
  expect([undefined, "", "1", "12", ["3", "4"]].map(parsePageNumber)).toEqual([1, 1, 1, 12, 3]);
  expect(["0", "-1", "01", "1.5", "abc", "999999"].map(parsePageNumber)).toEqual([null, null, null, null, null, null]);
});

it("page 1 has one address, without ?page=", () => {
  expect([productListPath("a"), productListPath("a", 1), productListPath("a", 2)]).toEqual(["/shops/a/products", "/shops/a/products", "/shops/a/products?page=2"]);
});

it("puts consecutive products of a category under one heading", () => {
  const rows = ["A", "A", "B"].map((categoryName, n) => ({ categoryName, n }));
  expect(byCategory(rows).map((g) => [g.name, g.items.length])).toEqual([["A", 2], ["B", 1]]);
});
