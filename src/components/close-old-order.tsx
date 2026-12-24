"use client";

/**
 * docs/close-old-orders-2026-12 (flag close_old_orders_enabled): close an order placed more than a day ago.
 * Completed = delivered with no money step; Rejected = the normal cancel (a paid order is refunded).
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ConfirmButton } from "@/components/confirm-button";
import { tr, type Lang } from "@/lib/board/i18n";

export function CloseOldOrder({
  orderId,
  orderNumber,
  side,
  paid,
  lang = "en",
}: {
  orderId: string;
  orderNumber: string;
  side: "CUSTOMER" | "SHOP";
  /** Paid online or by wallet: rejecting refunds it. */
  paid: boolean;
  lang?: Lang;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const L3 = (en: string, hi: string, mr: string) => tr({ en, hi, mr }, lang);

  async function close(outcome: "COMPLETE" | "REJECT") {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/orders/${orderId}/close-old`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome }),
    });
    setBusy(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.error?.message ?? L3("Could not close this order. Try again.", "यह ऑर्डर बंद नहीं हो सका। फिर कोशिश करें।", "ही ऑर्डर बंद करता आली नाही. पुन्हा प्रयत्न करा."));
      return;
    }
    router.refresh();
  }

  return (
    <div className="mt-3 rounded-xl border border-cream-200 bg-cream-50 p-3" data-testid="close-old-order">
      <p className="text-sm font-semibold text-ink-900">
        {L3("This order is more than a day old", "यह ऑर्डर एक दिन से पुराना है", "ही ऑर्डर एक दिवसापेक्षा जुनी आहे")}
      </p>
      <p className="mt-0.5 text-xs text-ink-600">
        {side === "CUSTOMER"
          ? L3("Close it if you got it, or if it never came.", "मिल गया हो या कभी नहीं आया, तो इसे बंद करें।", "मिळाली असेल किंवा कधीच आली नसेल, तर ती बंद करा.")
          : L3("Close it if it was handed over, or if it will not be supplied.", "सौंप दिया हो या नहीं दिया जाएगा, तो इसे बंद करें।", "दिली असेल किंवा दिली जाणार नसेल, तर ती बंद करा.")}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <ConfirmButton
          size="sm"
          disabled={busy}
          question={L3(
            `Mark order ${orderNumber} as completed? No payment, payout or commission is made for it.`,
            `ऑर्डर ${orderNumber} पूरा मानें? इसके लिए कोई भुगतान, पेआउट या कमीशन नहीं होगा।`,
            `ऑर्डर ${orderNumber} पूर्ण मानायची? यासाठी कोणतेही पेमेंट, पेआउट किंवा कमिशन होणार नाही.`,
          )}
          confirmLabel={L3("Yes, completed", "हाँ, पूरा", "हो, पूर्ण")}
          onConfirm={() => void close("COMPLETE")}
        >
          {side === "CUSTOMER" ? L3("I got it — completed", "मिल गया — पूरा", "मिळाली — पूर्ण") : L3("Mark completed", "पूरा करें", "पूर्ण करा")}
        </ConfirmButton>
        <ConfirmButton
          size="sm"
          disabled={busy}
          question={
            paid
              ? L3(
                  `Reject order ${orderNumber}? The customer gets a full refund of what was paid.`,
                  `ऑर्डर ${orderNumber} अस्वीकार करें? ग्राहक को चुकाई गई पूरी राशि वापस मिलेगी।`,
                  `ऑर्डर ${orderNumber} नाकारायची? ग्राहकाला भरलेली पूर्ण रक्कम परत मिळेल.`,
                )
              : L3(`Reject order ${orderNumber}? It is cancelled; no money moves.`, `ऑर्डर ${orderNumber} अस्वीकार करें? यह रद्द होगा; कोई पैसा नहीं जाएगा।`, `ऑर्डर ${orderNumber} नाकारायची? ती रद्द होईल; पैसे हलणार नाहीत.`)
          }
          confirmLabel={L3("Yes, reject", "हाँ, अस्वीकार", "हो, नाकारा")}
          onConfirm={() => void close("REJECT")}
        >
          {side === "CUSTOMER" ? L3("Never came — reject", "नहीं आया — अस्वीकार", "आली नाही — नाकारा") : L3("Reject", "अस्वीकार", "नाकारा")}
        </ConfirmButton>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
