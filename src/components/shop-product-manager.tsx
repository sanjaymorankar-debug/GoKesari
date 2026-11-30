"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AddProductPanel } from "@/components/add-product-panel";
import { SafeImage } from "@/components/safe-image";
import {
  Alert,
  AvailabilityBadge,
  Badge,
  Button,
  Card,
  EmptyState,
  Money,
  inputClass,
} from "@/components/ui";
import { needsOwnPhoto } from "@/lib/board/product-look";
import { paiseToRupees } from "@/lib/money";
import { MAX_STOCK_UNITS, parsePriceInput } from "@/lib/price-rules";
import { formatStock, type ProductKind } from "@/lib/stock-quantity";

interface ManagedProduct {
  id: string;
  productName: string;
  categoryName: string;
  unit: string;
  /** The photo customers see; a placeholder when absent. */
  imageUrl?: string | null;
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  onlineSaleEnabled: boolean;
  offlineSaleEnabled: boolean;
  onlineStock: number;
  /** D-95: a loose good's stock can have decimals (2.5 kg); a packaged one is whole. */
  kind?: ProductKind;
  trackInventory: boolean;
  isActive: boolean;
  isAvailable: boolean;
  /** The shop no longer carries this product's category: hidden from customers until it does again. */
  paused?: boolean;
}

interface Suggestion {
  id: string;
  name: string;
  unit: string;
  categoryName: string;
  department: string;
}

/**
 * Shop owner catalogue management (§11–§13).
 *
 * Enforces the same rule the database does — enabling a channel requires that
 * channel's price — so the owner is told before submitting rather than after.
 */
const PAGE_SIZE = 6;

export function ShopProductManager({
  shopId,
  applyPriceImmediately = true,
  products,
  suggestions,
}: {
  shopId: string;
  /** False when an operator/admin is managing a shop they don't own. */
  applyPriceImmediately?: boolean;
  products: ManagedProduct[];
  suggestions: Suggestion[];
}) {
  const [view, setView] = useState<"mine" | "add">("mine");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [photosOnly, setPhotosOnly] = useState(false);
  const needle = query.trim().toLowerCase();
  const needPhoto = products.filter((p) => needsOwnPhoto(p.imageUrl)).length;
  const matching = (needle ? products.filter((p) => `${p.productName} ${p.categoryName}`.toLowerCase().includes(needle)) : products).filter(
    (p) => !photosOnly || needsOwnPhoto(p.imageUrl),
  );
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const shown = matching.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  return (
    <div className="space-y-4">
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-ink-900">Add a product</h2>
          <AddProductPanel
            shopId={shopId}
            applyPriceImmediately={applyPriceImmediately}
          />
        </div>
      </section>

      {/* My products / Add products as two views, the list searchable and paged, so the page fits a screen
          (a shop with 126 products used to run to five phone screens). */}
      <div role="tablist" aria-label="Products" className="flex flex-wrap gap-2">
        {([["mine", `My products (${products.length})`], ["add", `Add products (${suggestions.length})`]] as const).map(([key, text]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={`flex h-11 items-center rounded-xl px-4 text-sm font-bold ${view === key ? "bg-kesari-700 text-white" : "border border-[var(--gk-line)] bg-white text-ink-900 hover:bg-kesari-50"}`}
          >
            {text}
          </button>
        ))}
      </div>

      {view === "mine" ? (
        <section>
          <h2 className="sr-only">My products</h2>
          {products.length === 0 ? (
            <EmptyState title="No products listed yet — add some below." />
          ) : (
            <>
              {needPhoto > 0 ? (
                <div className="mb-3">
                <Alert tone="info">
                  <span data-testid="photos-needed">
                    {needPhoto} of your products show no photo or only a sample picture. Add your own photo so customers see what they are
                    buying — once approved it replaces the sample.
                  </span>{" "}
                  <button
                    type="button"
                    aria-pressed={photosOnly}
                    onClick={() => {
                      setPhotosOnly((v) => !v);
                      setPage(1);
                    }}
                    className="font-bold text-kesari-700 underline"
                  >
                    {photosOnly ? "Show all products" : "Show these"}
                  </button>
                </Alert>
                </div>
              ) : null}
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Find a product or category"
                aria-label="Find a product"
                className="mb-3 min-h-11 w-full rounded-lg border border-cream-200 px-3 text-base focus:border-kesari-500 focus:outline-none"
              />
              <div className="space-y-2">
                {shown.map((p) => (
                  <ProductRow key={p.id} product={p} />
                ))}
              </div>
              {matching.length === 0 ? <p className="text-sm text-ink-600">No product matches “{query}”.</p> : null}
              {pageCount > 1 ? (
                <nav aria-label="Pages" className="mt-3 flex items-center justify-between gap-2">
                  <Button size="sm" variant="secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>
                    ← Previous
                  </Button>
                  <span className="text-sm font-semibold text-ink-700">
                    Page {current} of {pageCount}
                  </span>
                  <Button size="sm" variant="secondary" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>
                    Next →
                  </Button>
                </nav>
              ) : null}
            </>
          )}
        </section>
      ) : (
        <section>
          <h2 className="sr-only">Add products</h2>
          <p className="mb-3 text-sm text-ink-500">
            Suggested for your shop type — choose the ones you actually sell.
          </p>
          {suggestions.length === 0 ? (
            <EmptyState title="You've listed every suggested product." />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {suggestions.slice(0, 24).map((s) => (
                <AddProductRow key={s.id} shopId={shopId} suggestion={s} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function ProductRow({ product }: { product: ManagedProduct }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [onlineEnabled, setOnlineEnabled] = useState(product.onlineSaleEnabled);
  const [offlineEnabled, setOfflineEnabled] = useState(
    product.offlineSaleEnabled,
  );
  const [onlinePrice, setOnlinePrice] = useState(
    product.onlinePricePaise != null
      ? String(paiseToRupees(product.onlinePricePaise))
      : "",
  );
  const [offlinePrice, setOfflinePrice] = useState(
    product.offlinePricePaise != null
      ? String(paiseToRupees(product.offlinePricePaise))
      : "",
  );
  const [stock, setStock] = useState(String(product.onlineStock));
  const [available, setAvailable] = useState(product.isAvailable);

  async function save() {
    // Mirror of the server rule (§13) so the owner gets immediate feedback.
    if (onlineEnabled && !onlinePrice) {
      setError("An online price is required when online selling is enabled.");
      return;
    }
    if (offlineEnabled && !offlinePrice) {
      setError("An offline price is required when offline selling is enabled.");
      return;
    }
    // Prices: more than ₹0, at most ₹10 lakh, 2 decimals at most (TC-CAT-032, TC-FLD-058/059).
    const online = onlinePrice.trim() ? parsePriceInput(onlinePrice) : null;
    const offline = offlinePrice.trim() ? parsePriceInput(offlinePrice) : null;
    if (online && !online.ok) return setError(`Online price: ${online.error}`);
    if (offline && !offline.ok) return setError(`In-shop price: ${offline.error}`);
    // Stock: a whole number (up to 3 decimals for loose goods, D-95); an empty box is refused, not saved as 0 (TC-FLD-061).
    const stockText = stock.trim();
    const loose = product.kind === "LOOSE";
    if (!(loose ? /^\d+(\.\d{1,3})?$/ : /^\d+$/).test(stockText) || Number(stockText) > MAX_STOCK_UNITS) {
      setError(
        loose
          ? `Enter the online stock from 0 to ${MAX_STOCK_UNITS.toLocaleString("en-IN")}, with at most 3 decimals (for example 2.5).`
          : `Enter the online stock as a whole number from 0 to ${MAX_STOCK_UNITS.toLocaleString("en-IN")}.`,
      );
      return;
    }
    const stockChanged = Number(stockText) !== product.onlineStock;

    setBusy(true);
    setError(null);
    const response = await fetch(`/api/shop-products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        onlineSaleEnabled: onlineEnabled,
        offlineSaleEnabled: offlineEnabled,
        onlinePricePaise: online?.ok ? online.paise : null,
        offlinePricePaise: offline?.ok ? offline.paise : null,
        // Only a stock the owner changed is sent, with the figure this page
        // showed: an order placed meanwhile answers 409 instead of being
        // overwritten (TC-SPI-022).
        ...(stockChanged ? { onlineStock: Number(stockText), expectedOnlineStock: product.onlineStock } : {}),
        isAvailable: available,
      }),
    });
    setBusy(false);

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.error?.message ?? "Could not save.");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  async function remove() {
    if (!window.confirm(`Remove ${product.productName} from your shop?`)) return;
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/shop-products/${product.id}`, {
      method: "DELETE",
    });
    setBusy(false);

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.error?.message ?? "Could not remove this product.");
      return;
    }
    router.refresh();
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <a href={`/shop/products/${product.id}/images`} aria-label={`Photos of ${product.productName}`} className="shrink-0">
            <SafeImage
              src={product.imageUrl}
              alt=""
              className="h-12 w-12 rounded-lg border border-cream-200 bg-cream-100 object-cover"
            />
          </a>
          <div>
            <p className="font-medium text-ink-900">{product.productName}</p>
            <p className="text-xs text-ink-500">{product.categoryName}</p>
            {needsOwnPhoto(product.imageUrl) ? (
              <a href={`/shop/products/${product.id}/images`} className="mt-1 inline-block" data-testid="needs-photo">
                <Badge tone="warning">{product.imageUrl ? "Sample picture — add your photo" : "No photo — add one"}</Badge>
              </a>
            ) : null}
            {product.paused ? (
              <p className="mt-1 text-xs font-medium text-amber-700" data-testid="listing-paused">
                Paused — this shop no longer carries {product.categoryName}. Add the category back to sell it again.
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {product.onlinePricePaise != null ? (
            <span className="text-sm">
              <Money paise={product.onlinePricePaise} /> online
            </span>
          ) : null}
          {product.offlinePricePaise != null ? (
            <span className="text-sm text-ink-500">
              <Money paise={product.offlinePricePaise} /> in shop
            </span>
          ) : null}
          <AvailabilityBadge
            onlineSaleEnabled={product.onlineSaleEnabled}
            offlineSaleEnabled={product.offlineSaleEnabled}
            isAvailable={product.isAvailable}
            outOfStock={product.trackInventory && product.onlineStock <= 0}
          />
          {product.trackInventory ? (
            <Badge>{formatStock(product.onlineStock)} in stock</Badge>
          ) : null}
          <a
            href={`/shop/products/${product.id}/images`}
            className="rounded-lg border border-cream-200 px-3 py-1.5 text-sm font-medium text-ink-700 hover:bg-cream-100"
          >
            Photos
          </a>
          <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)}>
            {open ? "Close" : "Edit"}
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={remove}>
            Remove
          </Button>
        </div>
      </div>

      {error && !open ? (
        <p className="mt-2 text-xs text-red-600">{error}</p>
      ) : null}

      {open ? (
        <div className="mt-4 grid gap-3 border-t border-cream-200 pt-4 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={onlineEnabled}
              onChange={(e) => setOnlineEnabled(e.target.checked)}
            />
            Sell online
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={offlineEnabled}
              onChange={(e) => setOfflineEnabled(e.target.checked)}
            />
            Sell in shop
          </label>

          <label className="text-sm text-ink-700">
            Online price (₹ per {product.unit})
            <input
              type="number"
              min={0}
              step={0.5}
              value={onlinePrice}
              onChange={(e) => setOnlinePrice(e.target.value)}
              className={inputClass}
              disabled={!onlineEnabled}
            />
          </label>
          <label className="text-sm text-ink-700">
            In-shop price (₹ per {product.unit})
            <input
              type="number"
              min={0}
              step={0.5}
              value={offlinePrice}
              onChange={(e) => setOfflinePrice(e.target.value)}
              className={inputClass}
              disabled={!offlineEnabled}
            />
            {onlinePrice.trim() && onlinePrice !== offlinePrice ? (
              <button
                type="button"
                className="mt-1 text-xs font-semibold text-kesari-700 underline"
                onClick={() => {
                  setOfflineEnabled(true);
                  setOfflinePrice(onlinePrice);
                }}
                data-testid="same-as-online"
              >
                Same as online price
              </button>
            ) : null}
          </label>

          <label className="text-sm text-ink-700">
            Online stock{product.kind === "LOOSE" ? ` (${product.unit}, decimals allowed)` : ""}
            <input
              type="number"
              min={0}
              step={product.kind === "LOOSE" ? 0.001 : 1}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={available}
              onChange={(e) => setAvailable(e.target.checked)}
            />
            Available today
          </label>

          {error ? (
            <div className="sm:col-span-2">
              <Alert tone="danger">{error}</Alert>
            </div>
          ) : null}

          <div className="sm:col-span-2">
            <Button disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
            <p className="mt-2 text-xs text-ink-500">
              Price changes apply to future orders only — completed orders keep
              their original price.
            </p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function AddProductRow({
  shopId,
  suggestion,
}: {
  shopId: string;
  suggestion: Suggestion;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [price, setPrice] = useState("");

  async function add() {
    if (!price) {
      setError("Enter an online price.");
      return;
    }
    const parsed = parsePriceInput(price);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError(null);

    const paise = parsed.paise;
    const response = await fetch(`/api/shops/${shopId}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: suggestion.id,
        onlineSaleEnabled: true,
        onlinePricePaise: paise,
        offlineSaleEnabled: true,
        offlinePricePaise: paise,
        trackInventory: true,
        onlineStock: 100,
        offlineStock: 100,
      }),
    });
    setBusy(false);

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.error?.message ?? "Could not add the product.");
      return;
    }
    setPrice("");
    router.refresh();
  }

  return (
    <Card className="p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink-900">
            {suggestion.name}
          </p>
          <p className="text-xs text-ink-500">
            {suggestion.categoryName} · per {suggestion.unit}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={0}
            step={0.5}
            placeholder="₹"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            aria-label={`Price for ${suggestion.name}`}
            className="w-20 rounded-lg border border-cream-200 px-2 py-1 text-sm"
          />
          <Button size="sm" disabled={busy} onClick={add}>
            Add
          </Button>
        </div>
      </div>
      {error ? <p className="mt-1.5 text-xs text-red-600">{error}</p> : null}
    </Card>
  );
}
