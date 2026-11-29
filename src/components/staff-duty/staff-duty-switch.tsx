"use client";

/**
 * docs/shop-staff-duty-2026-11 (rule shopStaffDuty): a shop's own delivery person's On duty / Off duty
 * switch — the same big pill as the GoKesari rider's Online switch (rider-shell/rider-header.tsx).
 * Going on duty needs the browser's own location (never a maps API call); while on duty the page
 * sends the location about once a minute, and the server takes the person off duty when it stops.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";

import { errorText } from "@/lib/board/error-text";
import { L, tr, type Lang } from "@/lib/board/i18n";

const T = {
  onDuty: L("On duty", "ड्यूटी पर", "ड्युटीवर"),
  offDuty: L("Off duty", "ड्यूटी से बाहर", "ड्युटीबाहेर"),
  goOn: L("Tap to go on duty", "ड्यूटी पर आने के लिए दबाएँ", "ड्युटीवर येण्यासाठी दाबा"),
  goOff: L("Tap to go off duty", "ड्यूटी से हटने के लिए दबाएँ", "ड्युटी संपवण्यासाठी दाबा"),
  working: L("Please wait…", "कृपया रुकें…", "कृपया थांबा…"),
  switchLabel: L("On duty for deliveries", "डिलीवरी के लिए ड्यूटी पर", "डिलिव्हरीसाठी ड्युटीवर"),
  since: L("On duty since {time}", "{time} से ड्यूटी पर", "{time} पासून ड्युटीवर"),
  lastSent: L("Location sent {time}", "लोकेशन भेजी: {time}", "लोकेशन पाठवले: {time}"),
  keepOpen: L(
    "Keep this page open while you are on duty. If your location stops for {n} minutes you go off duty by yourself.",
    "ड्यूटी के दौरान यह पेज खुला रखें। {n} मिनट तक लोकेशन न मिलने पर आप अपने आप ड्यूटी से हट जाएँगे।",
    "ड्युटीवर असताना हे पान उघडे ठेवा. {n} मिनिटे लोकेशन न मिळाल्यास तुम्ही आपोआप ड्युटीबाहेर जाल.",
  ),
  autoOff: L(
    "You were taken off duty because your location stopped. Go on duty again when you are ready.",
    "लोकेशन रुकने से आपको ड्यूटी से हटा दिया गया। तैयार हों तो फिर ड्यूटी पर आएँ।",
    "लोकेशन थांबल्यामुळे तुम्हाला ड्युटीबाहेर केले. तयार असाल तेव्हा पुन्हा ड्युटीवर या.",
  ),
  shopsTitle: L("You deliver for", "आप इनके लिए डिलीवरी करते हैं", "तुम्ही यांच्यासाठी डिलिव्हरी करता"),
  errNoServer: L(
    "Could not reach the server. Check your connection and try again.",
    "सर्वर से संपर्क नहीं हो सका। इंटरनेट देखें और फिर कोशिश करें।",
    "सर्व्हरशी संपर्क झाला नाही. इंटरनेट तपासा आणि पुन्हा प्रयत्न करा.",
  ),
  errFailed: L("Could not change your duty. Try again.", "ड्यूटी नहीं बदल सकी। फिर कोशिश करें।", "ड्युटी बदलता आली नाही. पुन्हा प्रयत्न करा."),
  errNoGeo: L(
    "Your browser does not support location — cannot go on duty.",
    "आपका ब्राउज़र लोकेशन सपोर्ट नहीं करता — ड्यूटी पर नहीं आ सकते।",
    "तुमचा ब्राउझर लोकेशनला सपोर्ट करत नाही — ड्युटीवर येता येणार नाही.",
  ),
  errNoFix: L("Could not get your location. Try again.", "आपकी लोकेशन नहीं मिली। फिर कोशिश करें।", "तुमचे लोकेशन मिळाले नाही. पुन्हा प्रयत्न करा."),
  errPermission: L(
    "Location permission is required to go on duty.",
    "ड्यूटी पर आने के लिए लोकेशन की अनुमति ज़रूरी है।",
    "ड्युटीवर येण्यासाठी लोकेशनची परवानगी आवश्यक आहे.",
  ),
} as const;

export interface StaffDutyInitial {
  onDuty: boolean;
  onDutySince: string | null;
  lastLocationAt: string | null;
  autoOff: boolean;
  maxLocationAgeMinutes: number;
  shops: { staffId: string; shopName: string }[];
}

const LOCATION_TIMEOUT_MS = 20_000;
const HEARTBEAT_MS = 60_000;

function clock(iso: string | null, lang: Lang): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString(lang === "en" ? "en-IN" : `${lang}-IN`, { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

async function patch(body: Record<string, string | number>, lang: Lang): Promise<{ ok: true; view: StaffDutyInitial } | { ok: false; error: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch("/api/delivery-staff/duty", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (response.ok) return { ok: true, view: payload as StaffDutyInitial };
    return { ok: false, error: errorText(payload?.error?.message ?? tr(T.errFailed, lang), lang, payload?.error?.code) };
  } catch {
    return { ok: false, error: tr(T.errNoServer, lang) };
  } finally {
    clearTimeout(timeout);
  }
}

function currentPosition(lang: Lang): Promise<{ ok: true; latitude: number; longitude: number } | { ok: false; error: string }> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return Promise.resolve({ ok: false, error: tr(T.errNoGeo, lang) });
  return new Promise((resolve) => {
    let settled = false;
    const watchdog = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: tr(T.errNoFix, lang) });
    }, LOCATION_TIMEOUT_MS + 10_000);
    const done = (value: { ok: true; latitude: number; longitude: number } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      resolve(value);
    };
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => done({ ok: true, latitude: p.coords.latitude, longitude: p.coords.longitude }),
        (err) => done({ ok: false, error: err.code === err.PERMISSION_DENIED ? tr(T.errPermission, lang) : tr(T.errNoFix, lang) }),
        { timeout: LOCATION_TIMEOUT_MS, maximumAge: 60_000 },
      );
    } catch {
      done({ ok: false, error: tr(T.errNoFix, lang) });
    }
  });
}

export function StaffDutySwitch({ initial, lang }: { initial: StaffDutyInitial; lang: Lang }) {
  const router = useRouter();
  const [view, setView] = useState<StaffDutyInitial>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastSent = useRef<number>(initial.lastLocationAt ? new Date(initial.lastLocationAt).getTime() : 0);
  const onDuty = view.onDuty;

  // Heartbeat while on duty: watch the position and send it at most once a minute.
  useEffect(() => {
    if (!onDuty || typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    let cancelled = false;
    const send = async (latitude: number, longitude: number) => {
      if (Date.now() - lastSent.current < HEARTBEAT_MS - 5_000) return;
      lastSent.current = Date.now();
      const result = await patch({ action: "location", latitude, longitude }, lang);
      if (!cancelled && result.ok) setView(result.view);
    };
    let latest: { latitude: number; longitude: number } | null = null;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        latest = { latitude: p.coords.latitude, longitude: p.coords.longitude };
        void send(latest.latitude, latest.longitude);
      },
      () => undefined,
      { enableHighAccuracy: false, maximumAge: 30_000, timeout: LOCATION_TIMEOUT_MS },
    );
    // A phone standing still may not fire watchPosition: resend the last fix every minute.
    const timer = setInterval(() => {
      if (latest) void send(latest.latitude, latest.longitude);
    }, HEARTBEAT_MS);
    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(id);
      clearInterval(timer);
    };
  }, [onDuty, lang]);

  async function toggle() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      let result;
      if (onDuty) {
        result = await patch({ action: "off" }, lang);
      } else {
        const fix = await currentPosition(lang);
        if (!fix.ok) {
          setError(fix.error);
          return;
        }
        result = await patch({ action: "on", latitude: fix.latitude, longitude: fix.longitude }, lang);
        if (result.ok) lastSent.current = Date.now();
      }
      if (result.ok) {
        setView(result.view);
        router.refresh();
      } else {
        setError(result.error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-cream-200 bg-white p-2 shadow-sm" data-testid="staff-duty-header">
        <button
          type="button"
          role="switch"
          aria-checked={onDuty}
          aria-label={tr(T.switchLabel, lang)}
          onClick={toggle}
          disabled={busy}
          data-testid="staff-duty-toggle"
          className={clsx(
            "flex min-h-14 w-full items-center gap-3 rounded-full border px-2 py-2 text-left transition-colors disabled:cursor-not-allowed",
            onDuty ? "border-green-700 bg-green-50" : "border-cream-200 bg-cream-50",
          )}
        >
          <span className={clsx("relative h-8 w-14 shrink-0 rounded-full transition-colors", onDuty ? "bg-green-700" : "bg-ink-400")} aria-hidden>
            <span className={clsx("absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all", onDuty ? "left-7" : "left-1")} />
          </span>
          <span className="min-w-0">
            <span className={clsx("block text-lg font-bold leading-tight", onDuty ? "text-green-900" : "text-ink-800")}>
              {tr(onDuty ? T.onDuty : T.offDuty, lang)}
            </span>
            <span className="block truncate text-xs text-ink-600">{busy ? tr(T.working, lang) : tr(onDuty ? T.goOff : T.goOn, lang)}</span>
          </span>
        </button>
        {error ? (
          <p className="mt-1 px-1 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {onDuty ? (
        <div className="rounded-xl bg-green-50 p-3 text-sm text-green-900" data-testid="staff-duty-status">
          <p className="font-medium">{tr(T.since, lang).replace("{time}", clock(view.onDutySince, lang))}</p>
          <p>{tr(T.lastSent, lang).replace("{time}", clock(view.lastLocationAt, lang))}</p>
          <p className="mt-1 text-xs text-green-800">{tr(T.keepOpen, lang).replace("{n}", String(view.maxLocationAgeMinutes))}</p>
        </div>
      ) : view.autoOff ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="status" data-testid="staff-duty-auto-off">
          {tr(T.autoOff, lang)}
        </p>
      ) : null}

      {view.shops.length > 0 ? (
        <div className="rounded-xl border border-cream-200 bg-white p-3">
          <p className="text-xs font-semibold uppercase text-ink-500">{tr(T.shopsTitle, lang)}</p>
          <ul className="mt-1 text-sm text-ink-900">
            {view.shops.map((s) => (
              <li key={s.staffId}>{s.shopName}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
