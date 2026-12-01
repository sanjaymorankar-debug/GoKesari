"use client";

/**
 * Purchase prices stay the shop's own (owner, 01-Dec-2026).
 * CostAccessCard: the shop owner allows GoKesari support to see them for one open support ticket.
 * CostTicketForm: support staff quote that ticket number to see them.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Card, inputClass } from "@/components/ui";

export interface CostAccessTicket {
  ticketNumber: string;
  subject: string;
  status: string;
  allowed: boolean;
  allowedUntil: string | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export function CostAccessCard({ shopId, tickets }: { shopId: string; tickets: CostAccessTicket[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (ticketNumber: string, allow: boolean) => {
    if (allow && !window.confirm(`Allow GoKesari support to see your purchase prices for ${ticketNumber}? It ends after 7 days, when the ticket is resolved, or when you stop it.`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/shops/${shopId}/integration/cost-access`, {
      method: allow ? "POST" : "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: ticketNumber }),
    });
    setBusy(false);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.error?.message ?? "That did not work. Try again.");
      return;
    }
    router.refresh();
  };

  return (
    <Card className="space-y-2 p-4">
      <h2 className="text-base font-semibold text-ink-900">Your purchase prices</h2>
      <p className="text-sm text-ink-500">
        Only you see them. If GoKesari support needs them to help you, allow it for one of your open support tickets: they must quote that ticket
        number, and every look is recorded.
      </p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {tickets.length === 0 ? (
        <p className="text-sm text-ink-500">You have no open support ticket.</p>
      ) : (
        <ul className="divide-y divide-cream-200 text-sm">
          {tickets.map((t) => (
            <li key={t.ticketNumber} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <b>{t.ticketNumber}</b> · {t.subject}
                <span className="block text-xs text-ink-500">{t.allowed && t.allowedUntil ? `Support may see purchase prices until ${day(t.allowedUntil)}` : "Purchase prices hidden from support"}</span>
              </span>
              <Button size="sm" variant={t.allowed ? "secondary" : "primary"} disabled={busy} onClick={() => void change(t.ticketNumber, !t.allowed)}>
                {t.allowed ? "Stop" : "Allow for this ticket"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** For GoKesari staff: purchase prices only with the ticket number the shop owner approved. */
export function CostTicketForm({ shopId, ticket, shown, error, path }: { shopId: string; ticket: string | null; shown: boolean; error: string | null; path: string }) {
  return (
    <Card className="mb-4 space-y-2 p-4">
      {shown ? (
        <Alert tone="info">Purchase prices shown for {ticket?.toUpperCase()}, approved by the shop owner. This view is recorded.</Alert>
      ) : (
        <p className="text-sm text-ink-700">
          Purchase prices are hidden. To see them, the shop owner must allow it for their support ticket; enter that ticket number.
        </p>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {!shown ? (
        <form method="get" action={path} className="flex flex-wrap gap-2">
          <input type="hidden" name="shop" value={shopId} />
          <input name="ticket" aria-label="Ticket number" placeholder="TKT-000123" defaultValue={ticket ?? ""} className={`${inputClass} max-w-xs`} required />
          <Button type="submit" variant="secondary">Show purchase prices</Button>
        </form>
      ) : null}
    </Card>
  );
}
