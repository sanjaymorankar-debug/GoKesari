# Shop software integration: plan and workflows (30-Nov-2026)

**For:** the owner, to approve before building.
**Goal:** a shop keeps using its own billing / inventory software (Tally, Busy, Marg, Vyapar, a custom system written for it…). GoKesari takes the shop's **items, stock, MRP, selling price, purchase (wholesale) price and photos** from it, **only for that shop**, and keeps them matching. Customers see the price and whether the item is available. **The purchase price stays private to the shop.** Where the software allows it, GoKesari orders appear inside the shop's software.

Joint plan of the sessions "Tally inventory import" and "Shop software API integration".

---

## 1. What exists today (no build needed)

| Piece | Where | State |
|---|---|---|
| Per-shop connection layer: one connection per shop, encrypted keys, item matching, sync log, retry jobs | `src/server/integrations/` | Built, **switched off** (rule `inventorySync` off; flags `tally_connector`, `zoho_connector`, `odoo_connector` off on prod) |
| **Tally**: GoKesari Connector on the shop PC talks to TallyPrime | `adapters/tally.ts` | Built: items, stock, selling price, MRP, HSN/GST in; invoices and credit notes out |
| **Zoho Books**, **Odoo** over their APIs | `adapters/zoho.ts`, `adapters/odoo.ts` | Built: same as Tally |
| **Vyapar**, **myBillBook**, **any Excel/CSV** by file upload with column matching | `adapters/file.ts`, `file-sync.ts` | Built (column guesses not yet checked against real exports) |
| Matching: barcode, then product code, then near-identical name; the owner confirms the rest | `pull.ts` | Built |
| Stock safety: online stock = software stock − units already sold online and not yet in the software | `pull.ts` | Built |
| GoKesari's own API that a shop's software can call (OAuth, per shop): `/books`, `/invoices`, `/stock` (read and change), `/parties` | `src/server/public-api/`, `/api/public/v1/…` | Built |
| Excel product upload with photo links | `src/server/product-import/` | Live |
| One-time migration of books from 8 tools (Tally, Busy, Marg, Vyapar, myBillBook, Zoho, Odoo, generic) | `src/server/sync/` | Built (billing v2) |

## 2. What is missing

1. **Purchase / wholesale price**: never read from any software; no private place to keep it.
2. **"Customers pay MRP"** option: today the software's selling price is used.
3. **Tally bug**: when an item has no standard selling price, Tally's *closing rate* (its stock valuation, i.e. cost) is used as the selling price. It should be the cost.
4. **Busy and Marg** are not in the live sync (only in the one-time migration).
5. **Photos**: no photo field in the sync.
6. **Custom shop software**: it can push stock to us, but it cannot add items or send MRP / cost / photos, cannot read GoKesari orders, and we cannot pull from it.
7. **Orders in the shop's software**: today only an invoice goes after delivery; no "new order" reaches the software when it is placed.
8. **Other popular software with an API**: GoFrugal, Shopify, WooCommerce (and Petpooja for restaurants) have no adapter.

---

## 3. Workflows

### W0. Overview: four ways in, one pipeline

```mermaid
flowchart LR
  subgraph Shop["Shop's own software"]
    T[TallyPrime]
    A["API software<br/>Zoho Books · Odoo · GoFrugal<br/>Shopify · WooCommerce"]
    F["File software<br/>Busy · Marg · Vyapar<br/>myBillBook · any Excel"]
    C["Custom software<br/>(written for the shop)"]
  end
  T -- "GoKesari Connector<br/>on shop PC" --> P
  A -- "GoKesari pulls<br/>every 15 min + on change" --> P
  F -- "Owner uploads export<br/>(or folder watch)" --> P
  C -- "Push: calls GoKesari API<br/>or Pull: GoKesari calls it" --> P
  P["Common item format<br/>name · code · barcode · unit · stock<br/>MRP · selling price · cost · HSN/GST · photos"] --> M{"Match to<br/>GoKesari product"}
  M -- matched --> L["Shop's listing<br/>stock · price"]
  M -- unsure --> O["Owner confirms<br/>on mapping screen"]
  O --> L
  M -- "cost" --> K[("Shop's private books<br/>inv_product_settings")]
  L --> S["Customer sees:<br/>price (MRP or selling)<br/>+ available / out of stock"]
```

### W1. Tally (shop PC connector)

```mermaid
sequenceDiagram
  participant Owner
  participant GK as GoKesari
  participant Conn as GoKesari Connector (shop PC)
  participant Tally as TallyPrime
  Owner->>GK: Settings → Accounting software → Tally → create connector key
  Owner->>Conn: Install, paste key, pick Tally company
  Conn->>Tally: Export stock items (name, stock, standard price, standard cost, MRP, HSN, GST)
  Conn->>GK: Item list
  GK->>GK: Match, set stock + price; cost → private books
  loop Every change in Tally (ALTERID) / every few minutes
    Conn->>Tally: Changed items
    Conn->>GK: Changed items → listings updated
  end
  GK->>Conn: New order (sales order) / delivered (invoice) / refund (credit note)
  Conn->>Tally: Post voucher → Tally stock goes down
```

### W2. API software (Zoho Books, Odoo; new: GoFrugal, Shopify, WooCommerce)

```mermaid
sequenceDiagram
  participant Owner
  participant GK as GoKesari
  participant SW as Shop's software (cloud API)
  Owner->>GK: Connect → sign in to the software (OAuth) or paste API key
  GK->>SW: Test connection
  GK->>SW: Pull all items (+ purchase rate, MRP, images)
  GK->>GK: Match → listings; cost → private books; photos → photo pipeline
  SW-->>GK: Webhook "item changed" (where the software has one)
  GK->>SW: Pull changed items (also every 15 min as a safety net)
  GK->>SW: Order placed → sales order (where supported)
  GK->>SW: Delivered → invoice; refund → credit note
```

### W3. File software (Busy, Marg, Vyapar, myBillBook, any Excel/CSV)

```mermaid
flowchart TD
  A["Owner exports items from Busy / Marg / Vyapar…<br/>(Excel or CSV)"] --> B["Uploads on GoKesari<br/>Settings → Accounting software"]
  B --> C{"Columns known?<br/>(software preset or<br/>owner's last mapping)"}
  C -- yes --> E
  C -- no --> D["Owner matches columns once:<br/>Name · Code · Barcode · Stock · MRP<br/>Selling price · Purchase price · HSN · GST"]
  D --> E["Preview: matched / to confirm / problems"]
  E --> F["Apply: stock + price to listings,<br/>cost to private books"]
  F --> G["Owner downloads GoKesari sales<br/>as a file to import in the software"]
  F -. "Phase 4 option" .-> H["Desktop helper watches an export<br/>folder and uploads automatically"]
```

### W4. Custom software (written for one shop or one chain)

Two choices, so it works whether or not the shop's developer can change their software.

```mermaid
flowchart TD
  Q{"Can the shop's developer<br/>add a few API calls?"}
  Q -- "Yes: PUSH (preferred)" --> P1["Owner creates an API client on GoKesari<br/>(scopes: items, stock, orders)"]
  P1 --> P2["Their software calls GoKesari:<br/>PUT /items (name, code, barcode, MRP,<br/>selling price, cost, stock, photo URLs)<br/>PATCH /stock on every sale / purchase"]
  P2 --> P3["GoKesari sends webhooks to their URL:<br/>order.placed · order.cancelled · order.delivered<br/>(signed, retried)"]
  P3 --> P4["Their software can also read<br/>GET /orders and confirm / reject an order"]
  Q -- "No: PULL" --> L1["Owner gives GoKesari the software's<br/>item-list URL + key"]
  L1 --> L2["Owner maps its fields once<br/>(e.g. item.mrp → MRP, item.cost → Purchase price)"]
  L2 --> L3["GoKesari reads it every 15 min,<br/>same pipeline as W2"]
  L3 --> L4["Orders: e-mail / WhatsApp / GoKesari app<br/>(no write-back without their developer)"]
```

### W5. Photos (owner rule 26-Nov: real photos from the shop, no scraping)

```mermaid
flowchart LR
  A["Photo URL or file from<br/>the shop's own software"] --> B{"Shop confirmed once:<br/>'these photos are mine to use'"}
  B -- no --> X["Not used; listing keeps<br/>master photo"]
  B -- yes --> C["Download, check type/size,<br/>resize, store<br/>(product-import image-fetch)"]
  C --> D["Shown as the shop's own photo<br/>on its listing"]
```

### W6. Prices and privacy: who sees what

| Value | Comes from | Shop owner / staff | Customer | Admin |
|---|---|---|---|---|
| Stock quantity | software (minus open online orders) | exact number | **available / out of stock** (and "Only N left" when low, if Q2 = yes) | yes |
| MRP | software (checked against GoKesari's verified MRP) | yes | yes | yes |
| Selling price | software, **or = MRP** (shop setting) | yes | yes (the price they pay) | yes |
| **Purchase / wholesale price** | software | **yes** (Accounts → Stock, margin) | **never** | no by default (Q6) |

### W7. A sale, end to end (no overselling)

```mermaid
sequenceDiagram
  participant Cust as Customer
  participant GK as GoKesari
  participant SW as Shop's software
  Note over GK,SW: Software is the stock master
  SW->>GK: Stock 10
  GK->>GK: Online stock = 10
  Cust->>GK: Orders 2 → online stock 8 (held)
  GK->>SW: Sales order / invoice for 2 (where supported)
  SW->>GK: Next pull: stock 8 (or 10 if not yet posted)
  GK->>GK: Online = 10 − 2 not yet in software = 8 ✔ never resold
  Note over SW: Counter sale of 3 in the shop
  SW->>GK: Next pull: stock 5 → online 5
```

---

## 4. Build plan

| Phase | What | Software covered | Size |
|---|---|---|---|
| **1** | Purchase price (private) for every connector; "customers pay MRP" option; Tally closing-rate fix; **Busy** and **Marg** in live sync (file); cost shown in Accounts → Stock and on the mapping screen | Tally, Zoho, Odoo, Busy, Marg, Vyapar, myBillBook, any Excel | 1–2 days (≈ 30 % written in the worktree, not committed) |
| **2** | **Custom software, push**: `PUT /items`, cost/MRP/photo URLs on `/stock`, `GET /orders`, signed order webhooks with retry; API docs page for the shop's developer | Any custom software | 3–4 days |
| **3** | **Photos** from every source (W5) + one-time photo-rights consent | All | 2 days |
| **4** | **Orders into the software** when placed: Tally sales order (connector), Zoho sales order, Odoo `sale.order`, custom webhook (from phase 2) | Tally, Zoho, Odoo, custom | 3 days |
| **5** | New API adapters, one at a time in the owner's order: GoFrugal, Shopify, WooCommerce, Petpooja; **custom software, pull** (field mapping) | as chosen | 2–5 days each |
| **6** | Desktop helper for file software (watch export folder, upload automatically) | Busy, Marg, Vyapar… | 3 days |

Each phase: own PR → staging queue → tested on test.gokesari.com with the flags on → production at the 23.00 IST window **with the flags off** until the owner switches them on (owner rule 25-Nov).

**Staging test per phase:** a staging shop; a sample Tally item XML (and the connector if a Tally PC is available), sample Busy / Marg / Vyapar exports, a mock custom-software server; check the listing (stock, price), Accounts → Stock (cost), the customer page (no cost anywhere in page or API response), and an order end to end.

---

## 5. Owner decisions (30-Nov-2026)

| # | Question | Owner's answer | Built as |
|---|---|---|---|
| Q1 | Price customers pay | Automatic, never ask | MRP + own price in the software → both copied; one price below GoKesari's MRP → MRP stays, that price is the shop's price; one price alone → published as MRP and selling price, owner gets a tip to set a lower price; no selling price or above MRP → not set, owner notified (`resolveSoftwarePrice`) |
| Q2 | "Only N left" | Yes | Product cards show "Only N left" at 5 or fewer (packaged goods) |
| Q3 | Which software | Any software, custom included: product details, MRP, a lower own price (automatic), purchase price | Generic file + named presets now; custom-software API in phase 2 |
| Q4 | Items not in GoKesari | Add them and show them | An item with no similar GoKesari product is added (live on the shop, waiting for the catalogue team, as an Excel upload); a similar-name item waits for one tap from the owner so no duplicates are made |
| Q5 | Photos | Yes | Phase 3 |
| Q6 | Admin sees purchase price | Allowed, hidden by default | Hidden for GoKesari staff on Accounts → Stock and the mapping screen; "Show purchase costs" switch (`?showCost=1`) |
| Q7 | Rollout | Per shop; every shop can connect itself or ask support | Settings → Accounting software for every shop; "Ask GoKesari support to help" opens a help-desk ticket |
| Q8 | Shop edits on GoKesari | Allowed | A value is applied only when it changed in the software since the last sync; the shop's own edit stays until then |
| Follow-up | No automatic prices; deleted means deleted | GoKesari never makes up a price; a deleted product must not come back | No selling price in the software (only MRP, only Tally's closing rate) or one above MRP → GoKesari price left as it is, owner notified (at most once a day, "Set prices for items from your software"). A product the owner deletes on GoKesari leaves the shop's list but stays in the database (past orders and invoices refer to it). The sync keeps it hidden while the software only repeats or sells down the old stock; when the software shows it added again (stock goes up: a fresh purchase or restock), the same row comes back with the new stock and the item shows "Added back". The owner can also add it again on GoKesari (same row revived). (Owner, 30-Nov-2026 follow-up.) |

Detail: a shared GoKesari product's MRP belongs to the catalogue (every shop sells it), so a different MRP in one shop's software is shown to the owner, not copied. For products the shop itself added, the software's MRP is copied as it is.

## 6. Phase 1 (this PR)

- Purchase / wholesale cost from Tally (standard cost, else closing valuation rate), Zoho Books (`purchase_rate`), Odoo (`standard_price`) and any file (a "purchase price" column) → `inv_product_settings.software_cost_paise` (migration 0238); used as the fallback cost in Accounts → Stock.
- Tally fix: the closing rate is no longer used as a selling price.
- Q1 price rules, Q4 new products, Q8 changed-only, Q6 hidden cost for staff, Q7 support request, Q2 "Only N left".
- Busy and Marg ERP as their own software (file sync).
- Flag `tally_connector` ON on the test site only (it opens the whole Accounting software page there). gokesari.com unchanged until the owner says.
