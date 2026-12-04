"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, Card, Field, inputClass } from "@/components/ui";

/**
 * Where an approved dealer's commission is paid: his PAN (added here) and his verified bank account (added and
 * verified on the bank page he already has — src/server/dealers/payout-details.ts).
 */
export function PayoutDetailsCard({
  panMasked,
  panEditable,
  bank,
  unverified,
  bankHref,
}: {
  panMasked: string | null;
  panEditable: boolean;
  bank: { masked: string; ifsc: string; holderName: string } | null;
  unverified: { masked: string; failed: boolean } | null;
  bankHref: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pan, setPan] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dealer/payout-details", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pan }) });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error?.message ?? "The PAN was not saved. Try again.");
      setPan("");
      setEditing(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The PAN was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id="payment-details" className="scroll-mt-20 space-y-3 p-4" data-testid="dealer-payout-details">
      <h2 className="text-base font-bold text-ink-900">Where your commission is paid</h2>

      <div className="space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">Bank account</span>
          {bank ? (
            <>
              <span>
                {bank.holderName} · {bank.masked} · {bank.ifsc}
              </span>
              <Badge tone="success">verified</Badge>
            </>
          ) : (
            <Badge tone="warning">{unverified ? "not verified" : "missing"}</Badge>
          )}
        </p>
        {unverified ? (
          <p className="text-ink-700">
            {unverified.failed ? `The check of your account ${unverified.masked} failed. Correct it or try again.` : `Your account ${unverified.masked} is saved. Verify it to ${bank ? "be paid there" : "receive commission"}.`}
          </p>
        ) : null}
        <Link className="inline-flex min-h-11 items-center font-semibold text-kesari-800 underline" href={bankHref}>
          {unverified ? "Verify bank account" : bank ? "Change bank account" : "Add bank account"}
        </Link>
      </div>

      <div className="space-y-2 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">PAN</span>
          {panMasked ? <span>{panMasked}</span> : <Badge tone="warning">missing</Badge>}
          {panMasked && panEditable && !editing ? (
            <button type="button" className="min-h-11 font-semibold text-kesari-800 underline" onClick={() => setEditing(true)}>
              Change PAN
            </button>
          ) : null}
        </p>
        {!panMasked || editing ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
            <Field label="Your PAN (like ABCDE1234F)">
              <input className={inputClass} value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} maxLength={10} autoComplete="off" required />
            </Field>
            <Button type="submit" disabled={busy || pan.length !== 10}>
              Save PAN
            </Button>
          </form>
        ) : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>
    </Card>
  );
}
