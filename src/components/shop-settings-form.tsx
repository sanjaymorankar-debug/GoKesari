"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Card } from "@/components/ui";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface OpeningHour {
  day: number;
  open: string;
  close: string;
  closed?: boolean;
}

/**
 * Shop owner "shop time" editor (§9). Lets an owner set opening/closing time
 * per weekday, or mark a day closed — the same shape the storefront already
 * reads via `isShopOpenNow`.
 */
export function ShopSettingsForm({
  shopId,
  initialHours,
  initialDeliveryHours = [],
}: {
  shopId: string;
  initialHours: OpeningHour[];
  /** Owner 08-Dec-2026: delivery time, separate from shop time; [] = deliver whenever open. */
  initialDeliveryHours?: OpeningHour[];
}) {
  const router = useRouter();
  const [hours, setHours] = useState<OpeningHour[]>(() => {
    const byDay = new Map(initialHours.map((h) => [h.day, h]));
    return Array.from({ length: 7 }, (_, day) =>
      byDay.get(day) ?? { day, open: "06:00", close: "22:00", closed: false },
    );
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function update(day: number, patch: Partial<OpeningHour>) {
    setHours((prev) =>
      prev.map((h) => (h.day === day ? { ...h, ...patch } : h)),
    );
    setSaved(false);
  }

  async function save() {
    // Same rule as the server (TC-FLD-052): an open day needs a time to open and a different time to close.
    const bad = hours.find((h) => !h.closed && (!h.open || !h.close || h.open === h.close));
    if (bad) {
      setError(`${DAY_NAMES[bad.day]}: set different opening and closing times, or mark the day closed.`);
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    const response = await fetch(`/api/shops/${shopId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ openingHours: hours }),
    });
    setBusy(false);

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const fields = payload?.error?.details?.fields as Record<string, string> | undefined;
      setError(fields ? Object.values(fields).join(" ") : (payload?.error?.message ?? "Could not save shop time."));
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <div className="space-y-4">
    <Card className="p-4">
      <h2 className="mb-1 text-lg font-semibold text-ink-900">Shop time</h2>
      <p className="mb-3 text-sm text-ink-500">
        Set your opening and closing time for each day, or mark a day closed.
      </p>

      <div className="space-y-2">
        {hours.map((h) => (
          <div
            key={h.day}
            className="flex flex-wrap items-center gap-2 border-b border-cream-100 py-2 last:border-0"
          >
            <span className="w-10 text-sm font-medium text-ink-700">
              {DAY_NAMES[h.day]}
            </span>
            <input
              type="time"
              value={h.open}
              disabled={h.closed}
              onChange={(e) => update(h.day, { open: e.target.value })}
              className="rounded-lg border border-cream-200 px-2 py-1 text-sm disabled:opacity-50"
              aria-label={`${DAY_NAMES[h.day]} opening time`}
            />
            <span className="text-ink-500">–</span>
            <input
              type="time"
              value={h.close}
              disabled={h.closed}
              onChange={(e) => update(h.day, { close: e.target.value })}
              className="rounded-lg border border-cream-200 px-2 py-1 text-sm disabled:opacity-50"
              aria-label={`${DAY_NAMES[h.day]} closing time`}
            />
            <label className="ml-auto flex items-center gap-1.5 text-xs text-ink-600">
              <input
                type="checkbox"
                checked={Boolean(h.closed)}
                onChange={(e) => update(h.day, { closed: e.target.checked })}
              />
              Closed
            </label>
          </div>
        ))}
      </div>

      {error ? (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}

      <div className="mt-4 flex items-center gap-3">
        <Button disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save shop time"}
        </Button>
        {saved ? <span className="text-xs text-leaf-700">Saved.</span> : null}
      </div>
    </Card>
    <DeliveryTimeCard shopId={shopId} initial={initialDeliveryHours} />
    </div>
  );
}

/**
 * Owner 08-Dec-2026: "Delivery time" — a shop may stay open (e.g. 24 hours)
 * but deliver only between two times. One window for every day; unticked =
 * deliver whenever the shop is open. Outside it customers can only pick up.
 */
function DeliveryTimeCard({ shopId, initial }: { shopId: string; initial: OpeningHour[] }) {
  const router = useRouter();
  const first = initial.find((h) => !h.closed);
  const [limited, setLimited] = useState(initial.length > 0);
  const [from, setFrom] = useState(first?.open ?? "09:00");
  const [to, setTo] = useState(first?.close ?? "21:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    if (limited && (!from || !to || from === to)) {
      setError("Set different start and end times for delivery.");
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    const deliveryHours = limited ? Array.from({ length: 7 }, (_, day) => ({ day, open: from, close: to })) : [];
    const response = await fetch(`/api/shops/${shopId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deliveryHours }),
    });
    setBusy(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.error?.message ?? "Could not save delivery time.");
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <Card className="p-4" data-testid="delivery-time-card">
      <h2 className="mb-1 text-lg font-semibold text-ink-900">Delivery time</h2>
      <p className="mb-3 text-sm text-ink-500">
        Deliver only between these times, every day. Outside them customers can still order for pickup.
      </p>
      <label className="flex items-center gap-2 text-sm text-ink-700">
        <input
          type="checkbox"
          checked={limited}
          onChange={(e) => {
            setLimited(e.target.checked);
            setSaved(false);
          }}
        />
        Deliver only at set times
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="time"
          value={from}
          disabled={!limited}
          onChange={(e) => {
            setFrom(e.target.value);
            setSaved(false);
          }}
          className="rounded-lg border border-cream-200 px-2 py-1 text-sm disabled:opacity-50"
          aria-label="Delivery starts"
        />
        <span className="text-ink-500">–</span>
        <input
          type="time"
          value={to}
          disabled={!limited}
          onChange={(e) => {
            setTo(e.target.value);
            setSaved(false);
          }}
          className="rounded-lg border border-cream-200 px-2 py-1 text-sm disabled:opacity-50"
          aria-label="Delivery ends"
        />
      </div>
      {error ? (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
      <div className="mt-4 flex items-center gap-3">
        <Button disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save delivery time"}
        </Button>
        {saved ? <span className="text-xs text-leaf-700">Saved.</span> : null}
      </div>
    </Card>
  );
}
