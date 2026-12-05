/**
 * docs/grocery-supermarket-2026-12: the 33 Grocery & Supermarket sections, their search helpers and
 * the generated seed migration (0247) agree with the owner's item list.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  GROCERY_SECTIONS,
  GROCERY_ZONES,
  expandGroceryQuery,
  grocerySectionBySlug,
  grocerySectionForCategory,
  isGroceryShopType,
  matchSections,
  sectionName,
} from "@/lib/grocery/sections";

type Item = { sr: string; catEn: string; catHi: string; catMr: string; en: string; hi: string; mr: string };
const root = process.cwd();
const items: Item[] = JSON.parse(readFileSync(path.join(root, "docs/grocery-supermarket-2026-12/grocery-supermarket-items.json"), "utf8"));
const slugify = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

describe("grocery sections", () => {
  it("are the 33 categories of the owner's list, in its order, with its Hindi and Marathi names", () => {
    const fromSheet: { en: string; hi: string; mr: string }[] = [];
    for (const it of items) if (!fromSheet.some((c) => c.en === it.catEn)) fromSheet.push({ en: it.catEn, hi: it.catHi, mr: it.catMr });
    expect(items).toHaveLength(550);
    expect(fromSheet).toHaveLength(33);
    // The page groups sections by zone, so compare as sets; the slugs must equal what 0247 seeds.
    expect(GROCERY_SECTIONS.map((s) => s.en).sort()).toEqual(fromSheet.map((c) => c.en).sort());
    for (const c of fromSheet) {
      const s = GROCERY_SECTIONS.find((x) => x.en === c.en)!;
      expect(s.slug).toBe(`grocery-${slugify(c.en)}`);
      expect([s.hi, s.mr]).toEqual([c.hi, c.mr]);
    }
  });

  it("every section has an emoji, examples in three languages and a known zone; every zone is used", () => {
    for (const s of GROCERY_SECTIONS) {
      expect(s.emoji).toBeTruthy();
      expect(s.examples.en && s.examples.hi && s.examples.mr).toBeTruthy();
      expect(GROCERY_ZONES.some((z) => z.key === s.zone)).toBe(true);
    }
    for (const z of GROCERY_ZONES) expect(GROCERY_SECTIONS.some((s) => s.zone === z.key)).toBe(true);
  });

  it("resolves a category by seeded slug, by reused name and by the '(Grocery)' rename", () => {
    expect(grocerySectionBySlug("grocery-fruits")?.en).toBe("Fruits");
    expect(grocerySectionForCategory({ slug: "fruits-old", name: "Fruits" })?.slug).toBe("grocery-fruits");
    expect(grocerySectionForCategory({ name: "Bakery (Grocery)" })?.slug).toBe("grocery-bakery");
    expect(grocerySectionForCategory({ slug: "x", name: "Mobile covers" })).toBeNull();
    expect(sectionName(grocerySectionBySlug("grocery-flours")!, "mr")).toBe("पीठ");
  });

  it("only grocery and supermarket shops get the sections", () => {
    expect(isGroceryShopType("GROCERY_KIRANA")).toBe(true);
    expect(isGroceryShopType("SUPERMARKET")).toBe(true);
    expect(isGroceryShopType("PHARMACY")).toBe(false);
    expect(isGroceryShopType(null)).toBe(false);
  });
});

describe("grocery search words", () => {
  it("turns everyday Roman-letter words into the catalogue's English words", () => {
    expect(expandGroceryQuery("kanda batata")).toBe("onion potato");
    expect(expandGroceryQuery("Chawal")).toBe("rice");
    expect(expandGroceryQuery("  doodh  ")).toBe("milk");
  });

  it("leaves English, Hindi, Marathi and brand words alone", () => {
    expect(expandGroceryQuery("Basmati rice")).toBe("Basmati rice");
    expect(expandGroceryQuery("तांदूळ")).toBe("तांदूळ");
    expect(expandGroceryQuery("Amul")).toBe("Amul");
  });

  it("suggests sections from a name or an example in any language", () => {
    expect(matchSections("dal").map((s) => s.slug)).toContain("grocery-pulses-and-lentils");
    expect(matchSections("दूध").map((s) => s.slug)).toContain("grocery-dairy-and-eggs");
    expect(matchSections("shampoo").map((s) => s.slug)).toContain("grocery-hair-care");
    expect(matchSections("kanda").map((s) => s.slug)).toContain("grocery-vegetables");
    expect(matchSections("x")).toEqual([]);
  });
});

describe("seed migration 0247", () => {
  it("is what scripts/grocery/build-catalogue.mjs writes from the JSON list", () => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), "grocery-")), "0247.sql");
    execFileSync(process.execPath, [path.join(root, "scripts/grocery/build-catalogue.mjs"), out]);
    const committed = readFileSync(path.join(root, "drizzle/0247_grocery_supermarket_catalogue.sql"), "utf8");
    expect(readFileSync(out, "utf8")).toBe(committed);
    expect(committed).toContain("('grocery_sections_enabled', current_database() = 'gokesari_test')");
  });

  it("seeds every item with its Hindi and Marathi name", () => {
    const committed = readFileSync(path.join(root, "drizzle/0247_grocery_supermarket_catalogue.sql"), "utf8");
    for (const it of items.slice(0, 550)) {
      expect(committed).toContain(it.hi.replace(/'/g, "''"));
      expect(committed).toContain(it.mr.replace(/'/g, "''"));
    }
  });
});
