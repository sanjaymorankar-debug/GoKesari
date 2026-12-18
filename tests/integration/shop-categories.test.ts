/**
 * Shop categories: many-to-many mapping, owner/admin editing, search relevance,
 * uncategorised flagging, independence from products, and (0256) the shop type following the categories.
 */
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserRole } from "@/server/db/schema";

const state = vi.hoisted(() => ({
  session: null as null | {
    user: { id: string; email: string; name: string | null; image: string | null; role: UserRole; status: "ACTIVE" };
  },
}));

vi.mock("@/server/auth", () => ({
  auth: async () => state.session,
  handlers: {},
  signIn: async () => {},
  signOut: async () => {},
}));

import { PUT as shopCategoriesPut, GET as shopCategoriesGet } from "@/app/api/shops/[id]/categories/route";
import { GET as categoriesGet, POST as categoriesPost } from "@/app/api/shop-categories/route";
import { PATCH as categoryPatch } from "@/app/api/shop-categories/[id]/route";
import { PATCH as shopPatch } from "@/app/api/shops/[id]/route";
import { resetRateLimits } from "@/server/api/rate-limit";
import { db } from "@/server/db";
import { shopCategories, shopCategoryMapping, shopProducts, shops, shopTypes } from "@/server/db/schema";
import {
  applyShopCategories,
  getShopCategories,
  listShopsInCategory,
  listUncategorisedShops,
} from "@/server/services/shop-categories";
import { searchShops } from "@/server/services/shops";
import { assertShopType, createShopType, listShopTypes } from "@/server/services/shop-types";
import { call } from "../helpers/http";
import { createShop, createUser, resetDatabase } from "../helpers/fixtures";

function signIn(user: { id: string; email: string; name: string | null; role: UserRole }) {
  state.session = {
    user: { id: user.id, email: user.email, name: user.name, image: null, role: user.role, status: "ACTIVE" },
  };
}

async function someCategories(n: number) {
  const rows = await db.select().from(shopCategories).where(eq(shopCategories.status, "ACTIVE")).limit(n);
  expect(rows.length).toBe(n);
  return rows;
}

beforeEach(async () => {
  state.session = null;
  resetRateLimits();
  await resetDatabase();
});

describe("seeded categories", () => {
  it("exist after migration and are listed for pickers without auth", async () => {
    const res = await call(categoriesGet, "/api/shop-categories");
    expect(res.status).toBe(200);
    expect(res.body.categories.length).toBeGreaterThan(10);
    expect(res.body.categories[0]).not.toHaveProperty("shopCount");
  });

  it("include the professional and office categories, under their group headings", async () => {
    const res = await call(categoriesGet, "/api/shop-categories");
    const byName = new Map(
      res.body.categories.map((c: { name: string; groupName: string | null }) => [c.name, c.groupName]),
    );
    expect(byName.get("Chartered Accountant (CA)")).toBe("Finance and legal");
    expect(byName.get("Advocate / Lawyer")).toBe("Finance and legal");
    // Health specialties (0161, owner 21-Nov-2026): medical practitioners sit in the Health groups.
    expect(byName.get("Dentist")).toBe("Health — Dental");
    expect(byName.get("Dermatologist")).toBe("Health — Specialists");
    expect(byName.get("Doctor / Clinic")).toBe("Health — General & family doctors");
    expect(byName.get("Nephrologist")).toBe("Health — Specialists");
    expect(byName.get("Orthodontist")).toBe("Health — Dental");
    expect(byName.get("IT / Software Consultant")).toBe("Consulting and services");
    // The existing shop categories keep no group: "Shops and stores" in the picker.
    expect(byName.has("Dairy Shop")).toBe(true);
    expect(byName.get("Dairy Shop")).toBeNull();
  });

  it("lets operations set and change a category's group", async () => {
    const admin = await createUser({ role: "ADMIN" });
    signIn(admin);
    const created = await call(categoriesPost, "/api/shop-categories", {
      method: "POST",
      // Categories survive resetDatabase(): a unique name per run.
      body: { name: `Company Law Consultant ${randomUUID().slice(0, 8)}`, groupName: " Finance and legal " },
    });
    expect(created.status).toBe(201);
    expect(created.body.groupName).toBe("Finance and legal");

    const moved = await call(categoryPatch, `/api/shop-categories/${created.body.id}`, {
      method: "PATCH",
      params: { id: created.body.id },
      body: { groupName: "Consulting and services" },
    });
    expect(moved.status).toBe(200);
    expect(moved.body.groupName).toBe("Consulting and services");

    const cleared = await call(categoryPatch, `/api/shop-categories/${created.body.id}`, {
      method: "PATCH",
      params: { id: created.body.id },
      body: { groupName: "" },
    });
    expect(cleared.body.groupName).toBeNull();
  });

  it("filters by search text", async () => {
    const res = await call(categoriesGet, "/api/shop-categories?q=dairy");
    expect(res.body.categories.length).toBeGreaterThan(0);
    for (const c of res.body.categories) expect(c.name.toLowerCase()).toContain("dairy");
  });
});

describe("a shop's categories", () => {
  it("supports several categories and requires at least one", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id);
    const [a, b, c] = await someCategories(3);
    signIn(owner);

    const empty = await call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, {
      method: "PUT",
      params: { id: shop.id },
      body: { categoryIds: [] },
    });
    expect(empty.status).toBe(422);
    expect(JSON.stringify(empty.body)).toContain("Please select at least one shop category.");

    const set = await call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, {
      method: "PUT",
      params: { id: shop.id },
      body: { categoryIds: [a.id, b.id, c.id] },
    });
    expect(set.status).toBe(200);
    expect(set.body.categories).toHaveLength(3);

    // remove one, keep two
    const trimmed = await call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, {
      method: "PUT",
      params: { id: shop.id },
      body: { categoryIds: [a.id, b.id] },
    });
    expect(trimmed.body.categories).toHaveLength(2);
    const got = await call(shopCategoriesGet, `/api/shops/${shop.id}/categories`, { params: { id: shop.id } });
    expect(got.body.categories.map((x: { id: string }) => x.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("does not let another customer edit someone else's shop categories", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const shop = await createShop(owner.id);
    const [a] = await someCategories(1);
    signIn(stranger);
    const res = await call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, {
      method: "PUT",
      params: { id: shop.id },
      body: { categoryIds: [a.id] },
    });
    expect([403, 404]).toContain(res.status);
    expect(await getShopCategories(shop.id)).toHaveLength(0);
  });

  it("lets an admin assign categories to any shop and see the shop under each", async () => {
    const owner = await createUser();
    const admin = await createUser({ role: "ADMIN" });
    const shop = await createShop(owner.id);
    const [a, b] = await someCategories(2);
    signIn(admin);
    const res = await call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, {
      method: "PUT",
      params: { id: shop.id },
      body: { categoryIds: [a.id, b.id] },
    });
    expect(res.status).toBe(200);
    expect((await listShopsInCategory(a.id)).map((s) => s.id)).toContain(shop.id);
    expect((await listShopsInCategory(b.id)).map((s) => s.id)).toContain(shop.id);
  });

  it("leaves products untouched when categories change", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id);
    const [a, b] = await someCategories(2);
    await applyShopCategories(db, shop.id, [a.id]);
    const before = await db.select().from(shopProducts).where(eq(shopProducts.shopId, shop.id));
    await applyShopCategories(db, shop.id, [b.id]);
    const after = await db.select().from(shopProducts).where(eq(shopProducts.shopId, shop.id));
    expect(after).toEqual(before);
  });
});

describe("category management (staff)", () => {
  it("creates, renames, deactivates; customers cannot", async () => {
    // shop_categories survives resetDatabase, so clear leftovers from earlier runs.
    await db.delete(shopCategories).where(sql`${shopCategories.slug} in ('pet-supplies-x', 'pet-care-x')`);
    // 0256: each category has a type behind it; clear those too.
    await db.delete(shopTypes).where(sql`lower(${shopTypes.label}) in ('pet supplies x', 'pet care x')`);
    const admin = await createUser({ role: "ADMIN" });
    const customer = await createUser();

    signIn(customer);
    const denied = await call(categoriesPost, "/api/shop-categories", { method: "POST", body: { name: "Pet Supplies X" } });
    expect(denied.status).toBe(403);

    signIn(admin);
    const created = await call(categoriesPost, "/api/shop-categories", { method: "POST", body: { name: "Pet Supplies X" } });
    expect(created.status).toBe(201);
    const dup = await call(categoriesPost, "/api/shop-categories", { method: "POST", body: { name: "pet supplies x" } });
    expect(dup.status).toBe(409);

    const renamed = await call(categoryPatch, `/api/shop-categories/${created.body.id}`, {
      method: "PATCH",
      params: { id: created.body.id },
      body: { name: "Pet Care X" },
    });
    expect(renamed.body.name).toBe("Pet Care X");
    expect(renamed.body.slug).toBe(created.body.slug);

    await call(categoryPatch, `/api/shop-categories/${created.body.id}`, {
      method: "PATCH",
      params: { id: created.body.id },
      body: { status: "INACTIVE" },
    });
    const list = await call(categoriesGet, "/api/shop-categories");
    expect(list.body.categories.map((c: { id: string }) => c.id)).not.toContain(created.body.id);

    // a retired category cannot be newly chosen
    const owner = await createUser();
    const shop = await createShop(owner.id);
    await expect(applyShopCategories(db, shop.id, [created.body.id])).rejects.toThrow();
    await db.delete(shopCategories).where(eq(shopCategories.id, created.body.id));
  });

  it("lets an existing retired category stay on a shop", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id);
    const [a, b] = await someCategories(2);
    await applyShopCategories(db, shop.id, [a.id, b.id]);
    await db.update(shopCategories).set({ status: "INACTIVE" }).where(eq(shopCategories.id, a.id));
    await applyShopCategories(db, shop.id, [a.id, b.id]);
    expect(await getShopCategories(shop.id)).toHaveLength(2);
    await db.update(shopCategories).set({ status: "ACTIVE" }).where(eq(shopCategories.id, a.id));
  });
});

describe("uncategorised shops and search", () => {
  it("flags shops with no category until one is assigned", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id);
    expect((await listUncategorisedShops()).map((s) => s.id)).toContain(shop.id);
    const [a] = await someCategories(1);
    await applyShopCategories(db, shop.id, [a.id]);
    expect((await listUncategorisedShops()).map((s) => s.id)).not.toContain(shop.id);
  });

  it("finds a shop by one of its category names and by categoryId filter", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id, { status: "APPROVED", name: "Zzqx Stores" });
    const [created] = await db
      .insert(shopCategories)
      .values({ name: "Quokka Feed", slug: "quokka-feed" })
      .returning();
    await applyShopCategories(db, shop.id, [created.id]);

    const byText = await searchShops({ query: "quokka" });
    expect(byText.map((s) => s.id)).toContain(shop.id);
    const byId = await searchShops({ categoryId: created.id });
    expect(byId.map((s) => s.id)).toEqual([shop.id]);

    await db.delete(shopCategoryMapping).where(eq(shopCategoryMapping.categoryId, created.id));
    await db.delete(shopCategories).where(eq(shopCategories.id, created.id));
  });

  // TC-DISC-004 (QA run 24 Oct 2026, defect D-06): the search box is the only
  // search on /shops, so a PIN typed there must find the shops at that PIN.
  it("finds a shop by its PIN code typed in the search box", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id, { status: "APPROVED", name: "Pin Search Stores" });
    const byPin = await searchShops({ query: "411001" });
    expect(byPin.map((s) => s.id)).toContain(shop.id);
    expect((await searchShops({ query: "411002" })).map((s) => s.id)).not.toContain(shop.id);
  });
});

/* ------------------------------------------- 0256: one field — category (owner 17-Dec-2026) */

async function categoryOfType(key: string) {
  const [row] = await db.select().from(shopCategories).where(eq(shopCategories.shopTypeKey, key));
  expect(row, `a category stands for ${key}`).toBeDefined();
  return row;
}

describe("shop category replaces shop type (0256)", () => {
  it("links every built-in type to one category, including the types added after the first seed", async () => {
    for (const key of ["GROCERY_KIRANA", "DAIRY", "PHARMACY", "TENT_HOUSE", "EVENT_MANAGEMENT", "FIRECRACKER_SHOP", "DOCTOR_CLINIC"]) {
      await categoryOfType(key);
    }
    expect((await categoryOfType("DAIRY")).name).toBe("Dairy Shop");
    expect((await categoryOfType("TENT_HOUSE")).name).toBe("Tent House");
  });

  it("gives a shop registered with only a type that type's category (the migration's backfill, run again)", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id, { shopType: "BAKERY" });
    expect(await getShopCategories(shop.id)).toHaveLength(0);
    await db.execute(sql`
      INSERT INTO shop_category_mapping (shop_id, category_id)
      SELECT s.id, c.id FROM shops s JOIN shop_categories c ON c.shop_type_key = s.shop_type
      WHERE s.deleted_at IS NULL ON CONFLICT (shop_id, category_id) DO NOTHING`);
    expect((await getShopCategories(shop.id)).map((c) => c.shopTypeKey)).toEqual(["BAKERY"]);
  });

  it("keeps the type while its category stays ticked, and follows the categories when it is unticked", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id, { shopType: "DAIRY" });
    const dairy = await categoryOfType("DAIRY");
    const bakery = await categoryOfType("BAKERY");
    const [ca] = await db.select().from(shopCategories).where(eq(shopCategories.slug, "chartered-accountant"));
    signIn(owner);
    const put = (categoryIds: string[]) =>
      call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, { method: "PUT", params: { id: shop.id }, body: { categoryIds } });
    const typeNow = async () => (await db.select({ t: shops.shopType }).from(shops).where(eq(shops.id, shop.id)))[0].t;

    expect((await put([bakery.id, dairy.id])).status).toBe(200);
    expect(await typeNow()).toBe("DAIRY");

    expect((await put([bakery.id])).status).toBe(200);
    expect(await typeNow()).toBe("BAKERY");

    // Every category is a type now (step 4): a professional category moves the shop to its own type.
    expect((await put([ca.id])).status).toBe(200);
    expect(await typeNow()).toBe(ca.shopTypeKey);
  });

  it("lets an admin change another shop's category, and swaps the category when the type is changed directly", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id, { shopType: "DAIRY" });
    await applyShopCategories(db, shop.id, [(await categoryOfType("DAIRY")).id]);
    const admin = await createUser({ role: "ADMIN" });
    signIn(admin);

    const res = await call(shopCategoriesPut, `/api/shops/${shop.id}/categories`, {
      method: "PUT",
      params: { id: shop.id },
      body: { categoryIds: [(await categoryOfType("SWEET_SHOP")).id] },
    });
    expect(res.status).toBe(200);
    expect((await db.select({ t: shops.shopType }).from(shops).where(eq(shops.id, shop.id)))[0].t).toBe("SWEET_SHOP");

    const patched = await call(shopPatch, `/api/shops/${shop.id}`, { method: "PATCH", params: { id: shop.id }, body: { shopType: "BAKERY" } });
    expect(patched.status).toBe(200);
    expect((await getShopCategories(shop.id)).map((c) => c.shopTypeKey)).toEqual(["BAKERY"]);
  });

  it("gives a shop type added by staff its own category", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const label = `Kite Shop ${randomUUID().slice(0, 6)}`;
    const row = await createShopType({ label }, { id: admin.id, role: "ADMIN" });
    const category = await categoryOfType(row.key);
    expect(category.name).toBe(label);
    expect(category.status).toBe("ACTIVE");
  });
});

describe("shop description", () => {
  it("can be written and cleared by the owner and by an admin, not by another owner", async () => {
    const owner = await createUser();
    const shop = await createShop(owner.id);
    const patch = (description: string | null) =>
      call(shopPatch, `/api/shops/${shop.id}`, { method: "PATCH", params: { id: shop.id }, body: { description } });
    const descriptionNow = async () => (await db.select({ d: shops.description }).from(shops).where(eq(shops.id, shop.id)))[0].d;

    signIn(owner);
    expect((await patch("  Fresh milk every morning.  ")).status).toBe(200);
    expect(await descriptionNow()).toBe("Fresh milk every morning.");

    signIn(await createUser());
    expect((await patch("Not my shop")).status).toBe(403);
    expect(await descriptionNow()).toBe("Fresh milk every morning.");

    signIn(await createUser({ role: "ADMIN" }));
    expect((await patch(null)).status).toBe(200);
    expect(await descriptionNow()).toBeNull();
  });
});

describe("one admin list: a category is a type (0256)", () => {
  it("links every category to a type after the migration", async () => {
    // Other test files insert raw category rows later, so check the seeded ones by slug.
    const slugs = ["chartered-accountant", "advocate-lawyer", "dentist", "cardiologist", "puja-samagri", "doctor-clinic", "dairy", "tent-house"];
    const rows = await db.select().from(shopCategories).where(inArray(shopCategories.slug, slugs));
    expect(rows).toHaveLength(slugs.length);
    for (const r of rows) expect(r.shopTypeKey, r.slug).toBeTruthy();
  });

  it("creates the category and its type together, and the new category can be chosen at registration", async () => {
    const admin = await createUser({ role: "ADMIN" });
    signIn(admin);
    const name = `Honey Shop ${randomUUID().slice(0, 6)}`;
    const created = await call(categoriesPost, "/api/shop-categories", {
      method: "POST",
      body: { name, isFood: true, standardGoods: ["Honey", "Jaggery"] },
    });
    expect(created.status).toBe(201);
    expect(created.body.shopTypeKey).toMatch(/^HONEY_SHOP_/);
    const types = await listShopTypes();
    const t = types.find((x) => x.key === created.body.shopTypeKey);
    expect(t).toMatchObject({ label: name, isFood: true, standardGoods: ["Honey", "Jaggery"], builtIn: false });
    await expect(assertShopType(created.body.shopTypeKey)).resolves.toBeUndefined();

    // One save edits both: name, food flag, goods and status.
    const saved = await call(categoryPatch, `/api/shop-categories/${created.body.id}`, {
      method: "PATCH",
      params: { id: created.body.id },
      body: { name: `${name} & Bees`, isFood: false, standardGoods: ["Honey"], status: "INACTIVE" },
    });
    expect(saved.status).toBe(200);
    const after = (await listShopTypes({ includeInactive: true })).find((x) => x.key === created.body.shopTypeKey);
    expect(after).toMatchObject({ label: `${name} & Bees`, isFood: false, standardGoods: ["Honey"], status: "INACTIVE" });
  });

  it("refuses to change a built-in category's food rule", async () => {
    signIn(await createUser({ role: "ADMIN" }));
    const dairy = await categoryOfType("DAIRY");
    const res = await call(categoryPatch, `/api/shop-categories/${dairy.id}`, {
      method: "PATCH",
      params: { id: dairy.id },
      body: { isFood: false },
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain("built-in category");
  });
});
