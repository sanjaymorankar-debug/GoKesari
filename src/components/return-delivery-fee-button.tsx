"use client";

/**
 * docs/delivery-groups-2026-12 (owner, 23-Dec-2026): on an order the shop delivered itself, give the customer their
 * delivery fee back with one button (asks once). The customer is refunded by GoKesari; the shop's next payout
 * recovers the same amount, so the shop never pays it from its own pocket. Shown in the order list and the board.
 */
import { useState } from "react";

import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/ui";
import { errorText } from "@/lib/board/error-text";
import { L, tr, type Lang } from "@/lib/board/i18n";

export interface DeliveryFeeReturnView {
  feePaise: number;
  returnedPaise: number;
  canReturn: boolean;
}

const T = {
  button: L("Return delivery fee {fee} to customer", "ग्राहक को डिलीवरी शुल्क {fee} लौटाएँ", "ग्राहकाला डिलिव्हरी शुल्क {fee} परत करा"),
  question: L(
    "Return {fee} to the customer? It is taken from your next payout.",
    "ग्राहक को {fee} लौटाएँ? यह आपके अगले भुगतान से कटेगा।",
    "ग्राहकाला {fee} परत करायचे? हे तुमच्या पुढील पेमेंटमधून वजा होईल.",
  ),
  confirm: L("Yes, return it", "हाँ, लौटाएँ", "हो, परत करा"),
  keep: L("No", "नहीं", "नाही"),
  returned: L("Delivery fee {fee} returned to the customer", "डिलीवरी शुल्क {fee} ग्राहक को लौटाया", "डिलिव्हरी शुल्क {fee} ग्राहकाला परत केले"),
  error: L("Could not return the delivery fee. Try again.", "डिलीवरी शुल्क नहीं लौटा। फिर कोशिश करें।", "डिलिव्हरी शुल्क परत झाले नाही. पुन्हा प्रयत्न करा."),
};

const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function ReturnDeliveryFeeButton({
  orderId,
  view,
  lang,
  onChanged,
}: {
  orderId: string;
  view: DeliveryFeeReturnView | null | undefined;
  lang: Lang;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(0);
  if (!view) return null;
  const returned = done || view.returnedPaise;
  if (returned > 0) {
    const [before, after] = tr(T.returned, lang).split("{fee}");
    return (
      <p className="mt-2 text-xs font-semibold text-leaf-700" data-testid="delivery-fee-returned">
        {before}
        <Money paise={returned} />
        {after}
      </p>
    );
  }
  if (!view.canReturn || view.feePaise <= 0) return null;

  async function giveBack() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/orders/${orderId}/return-delivery-fee`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(errorText(payload?.error?.message ?? tr(T.error, lang), lang, payload?.error?.code));
        return;
      }
      setDone(payload?.amountPaise ?? view!.feePaise);
      onChanged();
    } catch {
      setError(tr(T.error, lang));
    } finally {
      setBusy(false);
    }
  }

  const fee = inr(view.feePaise);
  return (
    <div className="mt-2" data-testid="return-delivery-fee">
      <ConfirmButton
        size="sm"
        disabled={busy}
        question={tr(T.question, lang).replace("{fee}", fee)}
        confirmLabel={tr(T.confirm, lang)}
        keepLabel={tr(T.keep, lang)}
        onConfirm={giveBack}
      >
        {tr(T.button, lang).replace("{fee}", fee)}
      </ConfirmButton>
      {error ? <p className="mt-1 text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
