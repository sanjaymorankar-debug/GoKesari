# eVitalRx connector (pharmacies)

Owner request, 30-Nov-2026: a client pharmacy uses eVitalRx. Built on top of phase 1 (PLAN.md, PR #725).

## What eVitalRx is
Cloud pharmacy billing and inventory software from India (Equality Healthcare Pvt Ltd), from about ₹3,500 a year.
Public API docs: https://docs.evitalrx.in/. Using the API needs eVitalRx's paid API subscription
(https://www.evitalrx.in/api-pricing/). The pharmacy then requests its API key from eVitalRx → Profile.

## How the shop connects
Shop settings → Accounting software → **eVitalRx** → paste the API key (and, optionally, the reports key) → Save.
Shown only while flag `evital_connector` (or rule `inventorySync`) is on. Migration 0240 switches the flag ON
on test.gokesari.com only; it stays OFF on gokesari.com until the owner says so.

| Key | What it brings |
|---|---|
| API key (required) | Every item in the inventory: name, pack, MRP, stock, and the shop's selling price |
| Reports key (optional, "Master portal") | Purchase cost per item (stock-weighted landing price, else PTR), GST %, HSN; the cost is private (Accounts → Stock) |

## What happens
- Every 30 minutes (integration sweep) and on **Sync now**, GoKesari reads:
  - `doctor/medicines/get_inventory_items` — the item list.
  - `doctor/medicines/view` with up to 50 `medicine_ids` per call — the selling price.
  - `master/reports/stock_summary` — only with the reports key.
- Phase 1 rules apply (owner answers 30-Nov-2026):
  - matched items get stock and MRP;
  - a selling price is used only when eVitalRx gives one at or below MRP, otherwise the owner gets the "Set prices" notice;
  - new items are added to the shop;
  - items the shop deleted stay hidden until eVitalRx shows new stock for them.
- **Matching:** eVitalRx sends no barcode, so items match by name. The owner confirms similar names once, on Match items.
- **Orders:** item sync only. eVitalRx has no API that takes another seller's invoices, so the invoice and credit-note options are hidden. The shop bills GoKesari orders in eVitalRx as usual, and the next sync brings the lower stock.

## To confirm with a real key (eVitalRx test system first: choose "eVitalRx test system")
1. Body encoding: GoKesari sends form fields. If eVitalRx needs JSON, change it in `evitalCall`.
2. Whether `quantity` counts strips or loose tablets. GoKesari treats it as packs (strips).
3. Whether `get_inventory_items` returns every item in one reply. The docs show no paging.
4. Whether the API key reaches `doctor/...` endpoints, and the reports key reaches `master/reports/...`.
5. Rate limits. None are documented; GoKesari makes 1 + ⌈items / 50⌉ (+1) calls per sync.

Code: `src/server/integrations/adapters/evital.ts`. Tests: `tests/unit/evital-adapter.test.ts`.
