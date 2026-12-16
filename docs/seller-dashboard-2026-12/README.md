# Seller Central made simpler (16-Dec-2026)

Owner: the shop owner's screens are not user friendly; compare them with Amazon's seller dashboard
and make them similar or better.

## Compared with Amazon Seller Central

| Amazon's pattern | GoKesari before | Now |
|---|---|---|
| Home opens with a snapshot: orders, sales, balance | Phone: payment card, then 16 tiles with small links. Desktop: numbers below the first screen | "Today at a glance": new orders, to pack, sales today, not on sale, wallet; each opens its page |
| One list of actions | Alerts, "Needs a look" (zeros too), set-up checklist in three places | One "Action required" list; a line shows only while there is work |
| Sales chart on the home page | None | Last 7 days against the 7 before |
| Manage Inventory opens on the list; "Add a product" is a button | My products opened on a two-screen form, the list under it | Add product / Pick from catalogue buttons, then the list |
| A product row: photo, price and stock in line, the rest in a menu | No photo; about 500 px a product on phones | Photo; about 200 px a product; photos, packs and country of origin in ⋮ |
| The same frame on every page | Phone home had its own header | The same top bar, tabs and layout on phone and desktop |

Kept, because it is better for a small shop: Accept / Reject on the home page, price and stock typed
straight into the list, large buttons, English / Hindi / Marathi.

## Where

- `src/components/seller/seller-home.tsx` (phones too; the touch-screen `ShopBoard` is gone), `sales-week.tsx`
- `getShopSalesByDay` in `src/server/services/shop-today.ts`
- `src/app/shop/my-products/page.tsx`, `src/components/shop-setup/add-products.tsx`, `stock-editor.tsx`

Links ending in `#add-product` still open the form. The registration card moved to the end of the home
page; the pay banner stays at the top of every page. No migration, no flag.
