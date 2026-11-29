"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { Alert, Badge, Button, Card, Money } from "@/components/ui";

interface PreviewRow {
  rowNumber: number;
  productCode: string;
  productName: string;
  unit: string;
  category?: string;
  pricePaise: number | null;
  previousPricePaise: number | null;
  differencePaise: number | null;
  /** Per-channel values (29-Nov-2026); absent on an older stored preview. */
  onlinePricePaise?: number | null;
  offlinePricePaise?: number | null;
  previousOfflinePricePaise?: number | null;
  offlineDifferencePaise?: number | null;
  quantity?: number | null;
  previousQuantity?: number | null;
  quantityDifference?: number | null;
  note?: string | null;
  matchedShopProductId?: string | null;
  status:
    | "VALID"
    | "NO_CHANGE"
    | "INVALID_PRICE"
    | "DUPLICATE"
    | "NOT_FOUND"
    | "MISSING_FIELD"
    | "NEW_PRODUCT";
  errorMessage: string | null;
}

interface Preview {
  uploadId: string;
  fileName: string;
  rows: PreviewRow[];
  counts: {
    total: number;
    valid: number;
    unchanged: number;
    invalid: number;
    duplicate: number;
    notFound: number;
    newProducts: number;
  };
}

const STATUS_LABEL: Record<PreviewRow["status"], string> = {
  VALID: "Update",
  NO_CHANGE: "No change",
  INVALID_PRICE: "Invalid value",
  DUPLICATE: "Duplicate",
  NOT_FOUND: "Not found",
  MISSING_FIELD: "Missing field",
  NEW_PRODUCT: "New",
};

/**
 * Excel price upload (§2.3, §8, §24).
 *
 * Two explicit steps, mirroring the server: upload validates and returns a
 * preview; a second click applies it. Nothing about the shop's live prices
 * changes until that second click, which is what the preview exists to inform.
 */
export function ExcelPriceUpload({
  shopId,
  /** False for an operator: their upload becomes a proposal, not a live change. */
  appliesImmediately,
  /** GOODS uploads may create brand-new products; PRICES only ever update existing ones. */
  uploadType = "PRICES",
}: {
  shopId: string;
  appliesImmediately: boolean;
  uploadType?: "PRICES" | "GOODS";
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<{ rowNumber: number; reason: string }[]>([]);
  // docs/ux-audit-2026-11: Quantity sets the stock (default) or is added to it.
  const [stockMode, setStockMode] = useState<"SET" | "ADD">("SET");

  async function upload(file: File): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    setSkipped([]);

    try {
      const form = new FormData();
      form.append("shopId", shopId);
      form.append("file", file);
      form.append("uploadType", uploadType);

      const response = await fetch("/api/excel-uploads", {
        method: "POST",
        body: form,
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "That file could not be read.");
      }
      setPreview(payload);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(): Promise<void> {
    if (!preview) return;
    setBusy(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/excel-uploads/${preview.uploadId}/apply`,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stockMode }) },
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "That did not work.");
      }
      const parts: string[] = [];
      if (payload.applied) parts.push(`${payload.applied} product(s) updated`);
      if (payload.created) parts.push(`${payload.created} product(s) added`);
      if (payload.pending) parts.push(`${payload.pending} change(s) sent for approval`);
      if (payload.quantityNotApplied) {
        parts.push(`${payload.quantityNotApplied} quantity change(s) left for the owner`);
      }
      setSkipped(Array.isArray(payload.skipped) ? payload.skipped : []);
      setNotice(
        parts.length > 0
          ? `${parts.join(", ")}.${payload.wentLive ? " Now live." : ""}`
          : "Nothing to apply.",
      );
      setPreview(null);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  async function discard(): Promise<void> {
    if (!preview) return;
    await fetch(`/api/excel-uploads/${preview.uploadId}/apply`, {
      method: "DELETE",
    });
    setPreview(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink-900">
          {uploadType === "GOODS" ? "Upload product list (Excel)" : "Upload price list (Excel)"}
        </h2>
        <a
          href={`/api/shops/${shopId}/price-template${uploadType === "GOODS" ? "?type=goods" : ""}`}
          className="text-sm font-medium text-kesari-600 hover:underline"
        >
          Download template →
        </a>
      </div>

      {error ? <Alert tone="danger" title="Could not process">{error}</Alert> : null}
      {notice ? <Alert tone="success" title="Done">{notice}</Alert> : null}
      {skipped.length > 0 ? (
        <Alert tone="warning" title={`${skipped.length} row(s) not saved`}>
          <ul className="list-disc pl-5">
            {skipped.map((s) => (
              <li key={s.rowNumber}>
                Row {s.rowNumber}: {s.reason}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {!preview ? (
        <Card className="p-4">
          <p className="mb-3 text-sm text-ink-600">
            {uploadType === "GOODS"
              ? "Download the template, add or edit rows, then upload it here. Rows with a known Product ID update that product's price; rows without one create a new product. Nothing is saved until you confirm the preview."
              : "Download the template, edit the Price column in rupees, then upload it here. You will see exactly what changes before anything is saved."}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xlsm"
            aria-label={uploadType === "GOODS" ? "Upload goods price list (.xlsx)" : "Upload price list (.xlsx)"}
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
            className="block w-full text-sm text-ink-600 file:mr-3 file:rounded-lg file:border-0 file:bg-kesari-600 file:px-4 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-kesari-800"
          />
          {busy ? (
            <p className="mt-2 text-sm text-ink-500">Validating…</p>
          ) : null}
        </Card>
      ) : (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-ink-900">
              {preview.fileName}
            </span>
            <Badge>{preview.counts.total} rows</Badge>
            <Badge>{preview.counts.valid - preview.counts.newProducts} to update</Badge>
            {preview.counts.newProducts > 0 ? (
              <Badge>{preview.counts.newProducts} new</Badge>
            ) : null}
            <Badge>{preview.counts.unchanged} unchanged</Badge>
            {preview.counts.invalid > 0 ? (
              <Badge>{preview.counts.invalid} invalid</Badge>
            ) : null}
            {preview.counts.duplicate > 0 ? (
              <Badge>{preview.counts.duplicate} duplicate</Badge>
            ) : null}
            {preview.counts.notFound > 0 ? (
              <Badge>{preview.counts.notFound} not found</Badge>
            ) : null}
          </div>

          {/* Scrolls both ways: a visible scrollbar left-right on narrow screens, and down for long sheets. */}
          <div
            className="max-h-[28rem] overflow-x-scroll overflow-y-auto rounded-lg border border-cream-200 [scrollbar-gutter:stable]"
            role="region"
            aria-label="Upload preview (scroll left or right to see every column)"
            tabIndex={0}
          >
            <table className="w-full min-w-[60rem] text-left text-sm">
              <thead className="sticky top-0 z-10 bg-cream-100 text-xs uppercase text-ink-500">
                <tr>
                  <th rowSpan={2} className="px-3 py-2 align-bottom">Row</th>
                  <th rowSpan={2} className="sticky left-0 bg-cream-100 px-3 py-2 align-bottom">Product</th>
                  <th colSpan={3} className="border-l border-cream-200 px-3 pt-2 text-center">Online price</th>
                  <th colSpan={3} className="border-l border-cream-200 px-3 pt-2 text-center">Offline price</th>
                  <th colSpan={3} className="border-l border-cream-200 px-3 pt-2 text-center">Quantity</th>
                  <th rowSpan={2} className="border-l border-cream-200 px-3 py-2 align-bottom">Action</th>
                </tr>
                <tr>
                  <SubHeads />
                  <SubHeads />
                  <SubHeads />
                </tr>
              </thead>
              <tbody className="divide-y divide-cream-200">
                {preview.rows.map((row) => {
                  // A new or attached product has the sheet's one price; a listing shows its online price.
                  const online = row.matchedShopProductId ? (row.onlinePricePaise ?? null) : row.pricePaise;
                  return (
                    <tr key={row.rowNumber} className={row.status === "NO_CHANGE" ? "text-ink-500" : undefined}>
                      <td className="px-3 py-2 text-ink-500">{row.rowNumber}</td>
                      <td className="sticky left-0 min-w-[16rem] bg-white px-3 py-2">
                        <span className="font-medium text-ink-900">
                          {row.productName || row.productCode || "—"}
                        </span>
                        <span className="ml-1 text-xs text-ink-500">{row.productCode}</span>
                        {row.note ? <p className="text-xs text-ink-500">{row.note}</p> : null}
                        {row.errorMessage ? (
                          <p className="text-xs text-red-700">{row.errorMessage}</p>
                        ) : null}
                      </td>
                      <MoneyCells before={row.previousPricePaise} after={online ?? null} diff={row.differencePaise} />
                      <MoneyCells
                        before={row.previousOfflinePricePaise ?? null}
                        after={row.offlinePricePaise ?? null}
                        diff={row.offlineDifferencePaise ?? null}
                      />
                      <QtyCells
                        before={row.previousQuantity ?? null}
                        after={row.quantity ?? null}
                        diff={row.quantityDifference ?? null}
                      />
                      <td className="border-l border-cream-200 px-3 py-2">
                        <Badge>{STATUS_LABEL[row.status]}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-ink-500">
            Each value is compared with what the shop has now. A blank cell or the same
            value means no change; a row with no change at all is skipped.
          </p>

          {uploadType === "PRICES" && appliesImmediately ? (
            <fieldset className="mt-3 flex flex-wrap items-center gap-4 text-sm" data-testid="stock-mode">
              <legend className="sr-only">How to use the Quantity column</legend>
              <label className="flex min-h-11 items-center gap-2">
                <input type="radio" name="stock-mode" checked={stockMode === "SET"} onChange={() => setStockMode("SET")} />
                Quantity is the stock now
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input type="radio" name="stock-mode" checked={stockMode === "ADD"} onChange={() => setStockMode("ADD")} />
                Add Quantity to the stock (goods received)
              </label>
            </fieldset>
          ) : null}
          {preview.rows.some((r) => r.errorMessage) ? (
            <button
              type="button"
              className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-kesari-700 underline"
              data-testid="download-error-rows"
              onClick={() => {
                const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
                const lines = [["Row", "Product ID", "Product Name", "Error"].map(esc).join(",")].concat(
                  preview.rows.filter((r) => r.errorMessage).map((r) => [r.rowNumber, r.productCode, r.productName, r.errorMessage].map(esc).join(",")),
                );
                const url = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = `${preview.fileName.replace(/\.[^.]+$/, "")}-errors.csv`;
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download the rows with errors (with an Error column)
            </button>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button disabled={busy || preview.counts.valid === 0} onClick={confirm}>
              {appliesImmediately
                ? `Apply ${preview.counts.valid} change(s)`
                : `Submit ${preview.counts.valid} change(s) for approval`}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={discard}>
              Discard
            </Button>
            {preview.counts.valid === 0 ? (
              <span className="text-sm text-ink-500">
                Nothing to apply — no row contains a valid price change.
              </span>
            ) : null}
          </div>

          <p className="mt-2 text-xs text-ink-500">
            Only rows marked &ldquo;Update&rdquo; or &ldquo;New&rdquo; are applied, and only the
            values that changed. Unchanged, invalid, duplicate and unknown rows are skipped
            and never overwrite existing prices.
          </p>
        </Card>
      )}
    </section>
  );
}

function SubHeads() {
  return (
    <>
      <th className="border-l border-cream-200 px-3 pb-2 font-normal">Existing</th>
      <th className="px-3 pb-2 font-normal">Uploaded</th>
      <th className="px-3 pb-2 font-normal">Difference</th>
    </>
  );
}

function Diff({ value, render }: { value: number | null; render: (v: number) => ReactNode }) {
  if (value == null || value === 0) return <>—</>;
  return (
    <span className={value > 0 ? "text-kesari-600" : "text-green-700"}>
      {value > 0 ? "+" : ""}
      {render(value)}
    </span>
  );
}

function MoneyCells({ before, after, diff }: { before: number | null; after: number | null; diff: number | null }) {
  return (
    <>
      <td className="border-l border-cream-200 px-3 py-2">{before != null ? <Money paise={before} /> : "—"}</td>
      <td className="px-3 py-2">{after != null ? <Money paise={after} /> : "—"}</td>
      <td className="px-3 py-2">
        <Diff value={diff} render={(v) => <Money paise={v} />} />
      </td>
    </>
  );
}

function QtyCells({ before, after, diff }: { before: number | null; after: number | null; diff: number | null }) {
  const fmt = (v: number) => <span className="tabular-nums">{v.toLocaleString("en-IN")}</span>;
  return (
    <>
      <td className="border-l border-cream-200 px-3 py-2">{before != null ? fmt(before) : "—"}</td>
      <td className="px-3 py-2">{after != null ? fmt(after) : "—"}</td>
      <td className="px-3 py-2">
        <Diff value={diff} render={fmt} />
      </td>
    </>
  );
}
