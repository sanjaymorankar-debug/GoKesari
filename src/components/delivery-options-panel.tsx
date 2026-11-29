"use client";

/**
 * The shop's delivery options for a ready order (docs/delivery-partner-hub-2026-11): own rider, GoKesari
 * rider and every delivery partner with price, time and a "Best" tag; one tap books it (the next option is
 * tried if a booking fails); otherwise Best is booked automatically after the wait. After booking: the live
 * map (riders) or the courier's timeline, and the shipping label for couriers. Shown only while the flags
 * are on; renders nothing otherwise.
 */
import { useCallback, useEffect, useState } from "react";

import { TrackDeliveryButton } from "@/components/live-tracking-map";
import { Alert, Badge, Button } from "@/components/ui";
import { L, tr, type Lang } from "@/lib/board/i18n";

const T = {
  title: L("Delivery options", "डिलीवरी के विकल्प", "डिलिव्हरीचे पर्याय"),
  best: L("Best", "सबसे अच्छा", "सर्वोत्तम"),
  book: L("Book", "बुक करें", "बुक करा"),
  refresh: L("Refresh prices", "कीमतें फिर देखें", "किंमती पुन्हा पहा"),
  auto: L("If you don't choose, Best is booked at", "आप न चुनें तो सबसे अच्छा विकल्प बुक होगा", "तुम्ही निवडले नाही तर सर्वोत्तम पर्याय बुक होईल"),
  yourRate: L("your own rate", "आपकी अपनी दर", "तुमचा स्वतःचा दर"),
  contract: L("contract price", "अनुबंध दर", "करार दर"),
  min: L("min", "मिनट", "मिनिटे"),
  hours: L("h", "घंटे", "तास"),
  days: L("days", "दिन", "दिवस"),
  reliable: L("reliable", "भरोसेमंद", "विश्वासार्ह"),
  map: L("live map", "लाइव मैप", "थेट नकाशा"),
  timeline: L("status updates", "स्थिति अपडेट", "स्थिती अपडेट"),
  booked: L("Delivery booked", "डिलीवरी बुक हुई", "डिलिव्हरी बुक झाली"),
  autoBooked: L("booked automatically", "अपने आप बुक हुई", "आपोआप बुक झाली"),
  label: L("Print shipping label", "शिपिंग लेबल प्रिंट करें", "शिपिंग लेबल प्रिंट करा"),
  track: L("Courier tracking page", "कूरियर ट्रैकिंग पेज", "कुरिअर ट्रॅकिंग पेज"),
  failed: L("Could not book. Choose another option.", "बुक नहीं हो सका। दूसरा विकल्प चुनें।", "बुक झाले नाही. दुसरा पर्याय निवडा."),
  loadFailed: L("Could not load delivery options.", "डिलीवरी विकल्प लोड नहीं हुए।", "डिलिव्हरी पर्याय लोड झाले नाहीत."),
  priceNote: L(
    "Prices are what each option costs; the customer's delivery fee does not change.",
    "कीमत हर विकल्प की लागत है; ग्राहक का डिलीवरी शुल्क नहीं बदलता।",
    "किंमत म्हणजे प्रत्येक पर्यायाचा खर्च; ग्राहकाचे डिलिव्हरी शुल्क बदलत नाही.",
  ),
};

interface OptionLine {
  key: string;
  kind: "SHOP_RIDER" | "GOKESARI_RIDER" | "PARTNER";
  label: string;
  providerKind: "HYPERLOCAL" | "COURIER" | null;
  available: boolean;
  reason: string | null;
  costPaise: number | null;
  etaMinutes: number | null;
  reliabilityPercent: number | null;
  best: boolean;
  liveMap: boolean;
}

interface OptionsView {
  enabled: boolean;
  reason: string | null;
  options: OptionLine[];
  bestKey: string | null;
  shopCanChoose: boolean;
  autoPickAt: string | null;
  chosenKey: string | null;
  chosenAt: string | null;
  autoPicked: boolean;
  outcome: string | null;
  detail: string | null;
  booking: { providerName: string; serviceName: string | null; status: string; labelUrl: string | null; trackingUrl: string | null; externalRef: string | null } | null;
}

function eta(min: number | null, lang: Lang): string {
  if (min == null) return "—";
  if (min < 120) return `~${min} ${tr(T.min, lang)}`;
  if (min < 48 * 60) return `~${Math.round(min / 60)} ${tr(T.hours, lang)}`;
  return `~${Math.round(min / 1440)} ${tr(T.days, lang)}`;
}

const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const istClock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

async function fetchView(orderId: string, refresh: boolean, lang: Lang): Promise<OptionsView> {
  const res = await fetch(`/api/orders/${orderId}/delivery-options${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.error?.message ?? tr(T.loadFailed, lang));
  return payload as OptionsView;
}

export function DeliveryOptionsPanel({ orderId, lang = "en", onChanged }: { orderId: string; lang?: Lang; onChanged?: () => void }) {
  const [view, setView] = useState<OptionsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (refresh = false) => {
      try {
        setView(await fetchView(orderId, refresh, lang));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : tr(T.loadFailed, lang));
      }
    },
    [orderId, lang],
  );

  useEffect(() => {
    let alive = true;
    fetchView(orderId, false, lang)
      .then((v) => {
        if (alive) setView(v);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : tr(T.loadFailed, lang));
      });
    return () => {
      alive = false;
    };
  }, [orderId, lang]);

  // While waiting for a choice, look again after the automatic pick time (the server books Best then).
  useEffect(() => {
    if (!view?.autoPickAt || view.chosenAt) return;
    const ms = Math.max(5_000, new Date(view.autoPickAt).getTime() - Date.now() + 70_000);
    const t = setTimeout(() => {
      void load();
      onChanged?.();
    }, ms);
    return () => clearTimeout(t);
  }, [view?.autoPickAt, view?.chosenAt, load, onChanged]);

  if (!view || !view.enabled || (view.reason && !view.chosenAt)) return error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null;

  if (view.chosenAt) {
    const chosen = view.options.find((o) => o.key === view.chosenKey);
    return (
      <div className="mt-3 space-y-2 rounded-lg border border-leaf-200 bg-leaf-50 p-3 text-sm" data-testid="delivery-options-booked">
        <p className="font-medium text-leaf-800">
          {tr(T.booked, lang)}: {chosen?.label ?? view.booking?.providerName}
          {view.autoPicked ? ` (${tr(T.autoBooked, lang)})` : ""}
        </p>
        {view.detail ? <p className="text-ink-700">{view.detail}</p> : null}
        {view.booking ? (
          <p className="text-ink-700">
            {view.booking.providerName}
            {view.booking.serviceName ? ` · ${view.booking.serviceName}` : ""} · {view.booking.status}
            {view.booking.externalRef ? ` · ${view.booking.externalRef}` : ""}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {view.booking?.labelUrl ? (
            <a href={view.booking.labelUrl} target="_blank" rel="noreferrer" className="font-medium text-kesari-700 underline">
              {tr(T.label, lang)}
            </a>
          ) : null}
          {view.booking?.trackingUrl ? (
            <a href={view.booking.trackingUrl} target="_blank" rel="noreferrer" className="text-kesari-700 underline">
              {tr(T.track, lang)}
            </a>
          ) : null}
        </div>
        <TrackDeliveryButton orderId={orderId} lang={lang} />
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-cream-200 p-3" data-testid="delivery-options">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{tr(T.title, lang)}</h3>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load(true)}>
          {tr(T.refresh, lang)}
        </Button>
      </div>
      {view.outcome === "ERROR" && view.detail ? <Alert tone="danger">{`${tr(T.failed, lang)} ${view.detail}`}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="divide-y divide-cream-100 text-sm">
        {view.options.map((o) => (
          <li key={o.key} className={`flex flex-wrap items-center gap-2 py-2 ${o.available ? "" : "opacity-60"}`} data-testid="delivery-option">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {o.label} {o.best ? <Badge tone="success">{tr(T.best, lang)}</Badge> : null}
              </p>
              <p className="text-xs text-ink-600">
                {o.available ? (
                  <>
                    {o.costPaise != null ? rupees(o.costPaise) : o.kind === "SHOP_RIDER" ? tr(T.yourRate, lang) : tr(T.contract, lang)} · {eta(o.etaMinutes, lang)}
                    {o.reliabilityPercent != null ? ` · ${o.reliabilityPercent}% ${tr(T.reliable, lang)}` : ""} · {o.liveMap ? tr(T.map, lang) : tr(T.timeline, lang)}
                  </>
                ) : (
                  o.reason
                )}
              </p>
            </div>
            {o.available && view.shopCanChoose ? (
              <Button
                size="sm"
                variant={o.best ? "primary" : "secondary"}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const res = await fetch(`/api/orders/${orderId}/delivery-options`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ key: o.key }),
                    });
                    const payload = await res.json().catch(() => null);
                    if (!res.ok) throw new Error(payload?.error?.message ?? tr(T.failed, lang));
                    setView(payload as OptionsView);
                    onChanged?.();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : tr(T.failed, lang));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {tr(T.book, lang)}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {view.autoPickAt ? (
        <p className="text-xs text-ink-600">
          {tr(T.auto, lang)} {istClock(view.autoPickAt)}.
        </p>
      ) : null}
      <p className="text-xs text-ink-500">{tr(T.priceNote, lang)}</p>
    </div>
  );
}
