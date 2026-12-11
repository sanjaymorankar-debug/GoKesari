"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Card } from "@/components/ui";
import { L, tr, type Lang } from "@/lib/board/i18n";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface OpeningHour {
  day: number;
  open: string;
  close: string;
  closed?: boolean;
}

/** One weekday in the editor: its first opening time and an optional second one. */
interface DayRow extends OpeningHour {
  second: { open: string; close: string } | null;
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
  lang = "en",
}: {
  shopId: string;
  initialHours: OpeningHour[];
  /** Owner 08-Dec-2026: delivery time, separate from shop time; [] = deliver whenever open. */
  initialDeliveryHours?: OpeningHour[];
  lang?: Lang;
}) {
  const router = useRouter();
  // One row per weekday; a day may carry a second opening time (split shift, e.g. 11:30–15:30 and 17:30–04:00).
  const [hours, setHours] = useState<DayRow[]>(() =>
    Array.from({ length: 7 }, (_, day) => {
      const entries = initialHours.filter((h) => h.day === day).sort((a, b) => a.open.localeCompare(b.open));
      const [first, second] = entries;
      return first
        ? { ...first, second: second ? { open: second.open, close: second.close } : null }
        : { day, open: "06:00", close: "22:00", closed: false, second: null };
    }),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function update(day: number, patch: Partial<DayRow>) {
    setHours((prev) =>
      prev.map((h) => (h.day === day ? { ...h, ...patch } : h)),
    );
    setSaved(false);
  }

  async function save() {
    // Same rule as the server (TC-FLD-052): an open day needs a time to open and a different time to close.
    const bad = hours.find(
      (h) =>
        !h.closed &&
        (!h.open || !h.close || h.open === h.close || (h.second && (!h.second.open || !h.second.close || h.second.open === h.second.close))),
    );
    if (bad) {
      setError(`${DAY_NAMES[bad.day]}: set different opening and closing times, or mark the day closed.`);
      return;
    }
    const overlap = hours.find((h) => !h.closed && h.second && (h.close < h.open || h.close > h.second.open));
    if (overlap) {
      setError(`${DAY_NAMES[overlap.day]}: the first time must end before the second one starts (the second may run past midnight).`);
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    const response = await fetch(`/api/shops/${shopId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        openingHours: hours.flatMap((h) => [
          { day: h.day, open: h.open, close: h.close, closed: Boolean(h.closed) },
          ...(h.second && !h.closed ? [{ day: h.day, open: h.second.open, close: h.second.close, closed: false }] : []),
        ]),
      }),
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
        Set your opening and closing time for each day, or mark a day closed. Open twice a day (for example 11:30 am–3:30 pm and 5:30 pm–4:00 am)? Add a second opening time. A closing time earlier than the opening time runs past midnight.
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
            {h.second ? (
              <div className="flex w-full flex-wrap items-center gap-2 pl-12">
                <input
                  type="time"
                  value={h.second.open}
                  disabled={h.closed}
                  onChange={(e) => update(h.day, { second: { ...h.second!, open: e.target.value } })}
                  className="rounded-lg border border-cream-200 px-2 py-1 text-sm disabled:opacity-50"
                  aria-label={`${DAY_NAMES[h.day]} second opening time`}
                />
                <span className="text-ink-500">–</span>
                <input
                  type="time"
                  value={h.second.close}
                  disabled={h.closed}
                  onChange={(e) => update(h.day, { second: { ...h.second!, close: e.target.value } })}
                  className="rounded-lg border border-cream-200 px-2 py-1 text-sm disabled:opacity-50"
                  aria-label={`${DAY_NAMES[h.day]} second closing time`}
                />
                <button type="button" className="text-xs font-medium text-kesari-700 hover:underline" onClick={() => update(h.day, { second: null })}>
                  Remove
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={h.closed}
                className="w-full pl-12 text-left text-xs font-medium text-kesari-700 hover:underline disabled:opacity-50"
                onClick={() => update(h.day, { second: { open: "17:30", close: "22:00" } })}
              >
                + Add a second opening time
              </button>
            )}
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
    <DeliveryTimeCard shopId={shopId} initial={initialDeliveryHours} lang={lang} />
    </div>
  );
}

const DT = {
  title: L("Delivery time", "डिलीवरी का समय", "डिलिव्हरीची वेळ"),
  intro: L(
    "Choose when you deliver. Outside these times customers can still order for pickup.",
    "चुनें कि आप कब डिलीवरी करते हैं। इस समय के बाहर ग्राहक पिकअप के लिए ऑर्डर कर सकते हैं।",
    "तुम्ही कधी डिलिव्हरी करता ते निवडा. या वेळेबाहेर ग्राहक पिकअपसाठी ऑर्डर करू शकतात.",
  ),
  off: L("Off — deliver whenever the shop is open", "बंद — दुकान खुली हो तब कभी भी डिलीवरी", "बंद — दुकान उघडे असेल तेव्हा कधीही डिलिव्हरी"),
  on: L("Deliver only between these times, every day", "हर दिन केवल इस समय के बीच डिलीवरी", "दररोज फक्त या वेळेत डिलिव्हरी"),
  from: L("Delivery starts", "डिलीवरी शुरू", "डिलिव्हरी सुरू"),
  to: L("Delivery ends", "डिलीवरी बंद", "डिलिव्हरी बंद"),
  same: L(
    "Set different start and end times for delivery.",
    "डिलीवरी शुरू और बंद होने का समय अलग-अलग रखें।",
    "डिलिव्हरी सुरू आणि बंद होण्याची वेळ वेगवेगळी ठेवा.",
  ),
  failed: L("Could not save delivery time.", "डिलीवरी का समय सेव नहीं हो सका।", "डिलिव्हरीची वेळ सेव्ह झाली नाही."),
  save: L("Save delivery time", "डिलीवरी का समय सेव करें", "डिलिव्हरीची वेळ सेव्ह करा"),
  saving: L("Saving…", "सेव हो रहा है…", "सेव्ह होत आहे…"),
  saved: L("Saved.", "सेव हो गया।", "सेव्ह झाले."),
};

/**
 * Owner 08-Dec-2026: "Delivery time" — a shop may stay open (e.g. 24 hours)
 * but deliver only between two times. One window for every day; "Off" =
 * deliver whenever the shop is open. Outside it customers can only pick up.
 * Saved by anyone with settings.edit on the shop (PATCH /api/shops/{id}).
 */
function DeliveryTimeCard({ shopId, initial, lang }: { shopId: string; initial: OpeningHour[]; lang: Lang }) {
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
      setError(tr(DT.same, lang));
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
      setError(payload?.error?.message ?? tr(DT.failed, lang));
      return;
    }
    setSaved(true);
    router.refresh();
  }

  const choose = (value: boolean) => {
    setLimited(value);
    setSaved(false);
  };

  return (
    <Card className="p-4" data-testid="delivery-time-card">
      <h2 className="mb-1 text-lg font-semibold text-ink-900">{tr(DT.title, lang)}</h2>
      <p className="mb-3 text-sm text-ink-500">{tr(DT.intro, lang)}</p>
      <div className="space-y-2 text-sm text-ink-700">
        <label className="flex items-center gap-2">
          <input type="radio" name={`delivery-time-${shopId}`} checked={!limited} onChange={() => choose(false)} />
          {tr(DT.off, lang)}
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name={`delivery-time-${shopId}`} checked={limited} onChange={() => choose(true)} />
          {tr(DT.on, lang)}
        </label>
      </div>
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
          aria-label={tr(DT.from, lang)}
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
          aria-label={tr(DT.to, lang)}
        />
      </div>
      {error ? (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
      <div className="mt-4 flex items-center gap-3">
        <Button disabled={busy} onClick={save}>
          {busy ? tr(DT.saving, lang) : tr(DT.save, lang)}
        </Button>
        {saved ? <span className="text-xs text-leaf-700">{tr(DT.saved, lang)}</span> : null}
      </div>
    </Card>
  );
}
