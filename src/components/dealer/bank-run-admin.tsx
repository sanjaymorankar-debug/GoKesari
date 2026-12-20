"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Alert, Badge, Button, Card, inputClass } from "@/components/ui";
import type { BankResult } from "@/server/dealers/bank-file";
import type { BankRunView } from "@/server/dealers/bank-run";

const API = "/api/admin/dealer-bank-runs";
const rs = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const runName = (n: number) => `File ${String(n).padStart(5, "0")}`;
const LINE = { WITH_BANK: ["With SBI", "info"], PAID: ["Paid", "success"], REJECTED: ["Not paid", "danger"], CANCELLED: ["Cancelled", "neutral"] } as const;
const WAITING: Record<string, string> = { DRAFT: "To approve", APPROVED: "Approved", FAILED: "Failed" };

/** Admin → Dealers → Commission → Pay through SBI: the month's payouts in three steps. The server checks everything again. */
export function BankRunAdmin({ view }: { view: BankRunView }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<BankResult | null>(null);
  const drafts = view.waiting.filter((p) => p.status === "DRAFT");
  const approved = view.waiting.filter((p) => p.status === "APPROVED");
  const total = (list: { netPaise: number }[]) => rs(list.reduce((s, p) => s + p.netPaise, 0));

  const names = new Map(view.runs.flatMap((r) => r.items.map((i) => [i.reference, `${i.payeeName}, ${rs(i.amountPaise)}`])));

  async function send<T>(body: BodyInit, json: boolean): Promise<T | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(API, { method: "POST", body, ...(json ? { headers: { "content-type": "application/json" } } : {}) });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.message ?? "That did not work. Please try again.");
        return null;
      }
      router.refresh();
      return (data?.data ?? data) as T;
    } catch {
      setError("No connection. Reload the page to see whether it was saved before you try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }
  const act = <T,>(body: object) => send<T>(JSON.stringify(body), true);

  async function upload(apply: boolean) {
    const file = fileRef.current?.files?.[0];
    if (!file) return setError("Choose SBI's result file first.");
    const form = new FormData();
    form.set("file", file);
    if (apply) form.set("apply", "1");
    const r = await send<BankResult & { applied: number }>(form, false);
    if (!r) return;
    setPreview(apply && r.problems.length === 0 ? null : apply ? { results: [], problems: r.problems } : r);
    if (apply) {
      setNotice(`${r.applied} payment(s) recorded.`);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4" data-testid="bank-run">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Card className="space-y-3 p-4">
        <h2 className="text-base font-bold">1. Approve and make the payment file</h2>
        <p className="text-sm text-ink-700">
          Pay date: <strong>{dmy(view.payDate)}</strong>. Amounts are after TDS.
        </p>
        {view.waiting.length ? (
          <ul className="divide-y divide-cream-200 text-sm" data-testid="waiting">
            {view.waiting.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  {p.payee}
                  {p.month ? ` · ${p.month}` : ""} <Badge tone={p.status === "APPROVED" ? "success" : p.status === "FAILED" ? "danger" : "warning"}>{WAITING[p.status] ?? p.status}</Badge>
                  {p.note ? <span className="block text-xs text-ink-500">{p.note}</span> : null}
                </span>
                <span>
                  {p.tdsPaise ? `${rs(p.grossPaise)} − TDS ${rs(p.tdsPaise)} = ` : ""}
                  <strong>{rs(p.netPaise)}</strong>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-700">Nothing is waiting to be paid.</p>
        )}
        <div className="flex flex-wrap gap-2">
          {drafts.length ? (
            <Button
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(`Approve ${drafts.length} payout(s), ${total(drafts)} in all?`)) return;
                const r = await act<{ approved: number; refused: { reason: string }[] }>({ action: "approveAll" });
                if (r) setNotice(`${r.approved} approved.${r.refused.length ? ` ${r.refused.length} not approved: ${[...new Set(r.refused.map((x) => x.reason))].join(" ")}` : ""}`);
              }}
            >
              Approve all ({drafts.length})
            </Button>
          ) : null}
          {approved.length ? (
            <Button
              disabled={busy}
              onClick={async () => {
                const r = await act<{ runNumber: number; payouts: number; skipped: { reason: string }[] }>({ action: "create" });
                if (r) setNotice(`${runName(r.runNumber)} made with ${r.payouts} payment(s).${r.skipped.length ? ` ${r.skipped.length} left out: ${[...new Set(r.skipped.map((x) => x.reason))].join(" ")}` : ""}`);
              }}
            >
              Make payment file ({approved.length}, {total(approved)})
            </Button>
          ) : null}
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="text-base font-bold">2. Upload to SBI and authorise</h2>
        <p className="text-sm text-ink-700">
          Add the beneficiaries marked “new” at SBI first. Then upload the payment file there once, and have the authoriser approve it. A payout stays in its file until SBI&apos;s answer is recorded, so it cannot go into a second one.
        </p>
        {view.runs.map((run) => {
          const open = run.items.some((i) => i.status === "WITH_BANK");
          return (
            <details key={run.id} open={open} className="rounded border border-cream-200 p-3 text-sm" data-testid="run">
              <summary className="min-h-11 cursor-pointer font-semibold">
                {runName(run.runNumber)} · {run.itemCount} payment(s) · {rs(run.totalPaise)} · pay date {dmy(run.payDate)} <Badge tone={run.status === "DONE" ? "success" : run.status === "CANCELLED" ? "neutral" : "info"}>{run.status === "DONE" ? "Finished" : run.status === "CANCELLED" ? "Cancelled" : "With SBI"}</Badge>
              </summary>
              {open ? (
                <p className="my-2 flex flex-wrap gap-4">
                  {(view.separateSbiFile ? (["sbi", "other"] as const) : (["all"] as const)).map((part) => (
                    <a key={part} className="inline-flex min-h-11 items-center font-semibold text-kesari-800 underline" href={`${API}?runId=${run.id}&part=${part}`}>
                      {{ all: "Download payment file", sbi: "Payment file: SBI accounts", other: "Payment file: other banks" }[part]}
                    </a>
                  ))}
                  {run.items.some((i) => i.newBeneficiary) ? (
                    <a className="inline-flex min-h-11 items-center font-semibold text-kesari-800 underline" href={`${API}?runId=${run.id}&part=beneficiaries`}>
                      Download new beneficiaries
                    </a>
                  ) : null}
                </p>
              ) : null}
              <ul className="divide-y divide-cream-200">
                {run.items.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {i.payeeName} · account ending {i.accountLast4} · <strong>{rs(i.amountPaise)}</strong> <Badge tone={LINE[i.status][1]}>{LINE[i.status][0]}</Badge> {i.newBeneficiary ? <Badge tone="warning">new</Badge> : null}
                      <span className="block text-xs text-ink-500">
                        {i.reference}
                        {i.utr ? ` · UTR ${i.utr}` : ""}
                        {i.failureReason ? ` · ${i.failureReason}` : ""}
                      </span>
                    </span>
                    <span className="flex gap-2">
                      {i.status === "WITH_BANK" ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={async () => {
                            const utr = window.prompt(`UTR / bank reference for ${i.payeeName}, ${rs(i.amountPaise)}:`);
                            if (utr && (await act({ action: "paid", itemId: i.id, utr }))) setNotice("Recorded as paid. The dealer has been told.");
                          }}
                        >
                          Enter UTR
                        </Button>
                      ) : null}
                      {i.status === "WITH_BANK" || i.status === "PAID" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={async () => {
                            const reason = window.prompt(i.status === "PAID" ? "SBI returned this money. Why? (it goes into the next file)" : "Why did SBI not pay it? (it goes into the next file)");
                            if (reason && (await act({ action: "rejected", itemId: i.id, reason }))) setNotice("Recorded. The payout is ready for the next file.");
                          }}
                        >
                          {i.status === "PAID" ? "Returned by bank" : "Not paid"}
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              {run.cancelReason ? <p className="text-xs text-ink-500">Cancelled: {run.cancelReason}</p> : null}
              {open ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={async () => {
                    if (!window.confirm("Have you checked at SBI that this file was not paid and is not waiting for approval there? If it is paid later, the dealers would be paid twice.")) return;
                    const reason = window.prompt("Why is this file cancelled?");
                    if (reason && (await act({ action: "cancel", runId: run.id, reason, bankDidNotPay: true }))) setNotice("File cancelled. Its payouts can go into a new file.");
                  }}
                >
                  Cancel this file
                </Button>
              ) : null}
            </details>
          );
        })}
        {view.runs.length ? null : <p className="text-sm text-ink-700">No payment file yet.</p>}
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="text-base font-bold">3. Record SBI&apos;s answer</h2>
        <p className="text-sm text-ink-700">Upload SBI&apos;s payment status file (.xlsx, .csv or .txt). You see what it says before anything is recorded. With a few payments you can enter each UTR above instead.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" aria-label="SBI result file" className={inputClass} onChange={() => setPreview(null)} />
          <Button variant="secondary" disabled={busy} onClick={() => upload(false)}>
            Check file
          </Button>
        </div>
        {preview ? (
          <div className="space-y-2 text-sm" data-testid="result-preview">
            {preview.results.length ? (
              <ul className="divide-y divide-cream-200">
                {preview.results.map((r) => (
                  <li key={r.reference} className="py-1">
                    {names.get(r.reference) ?? r.reference} ({r.reference}): {r.outcome === "PAID" ? `paid, UTR ${r.utr}` : `not paid: ${r.reason}`}
                  </li>
                ))}
              </ul>
            ) : preview.problems.length ? null : (
              <p>No payment in this file belongs to an open payout.</p>
            )}
            {preview.problems.length ? (
              <Alert tone="warning">
                {preview.problems.map((p, n) => (
                  <span key={n} className="block">
                    Row {p.row}: {p.message}
                  </span>
                ))}
              </Alert>
            ) : null}
            {preview.results.length ? (
              <Button disabled={busy} onClick={() => upload(true)}>
                Record {preview.results.length} payment(s)
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
