"use client";

/**
 * "Scan my list" capture (docs/smart-shopping-2026-11, Feature 1 §1–2): camera or gallery, several pages,
 * rotate / retake / remove per page; each photo is oriented, auto-cropped and compressed in the browser
 * before upload. The read lines open in the wishlist editor. An unreadable photo is explained and the
 * customer is asked to retake it — never an empty wishlist.
 *
 * Without the AI reader (aiAvailable false, 24-Dec-2026) the same buttons stay: the customer's phone reads
 * the photo itself (tesseract.js, English model, src/lib/kyc/browser-ocr.ts) and the server turns the text
 * into lines; "Type my list" works with or without the AI.
 */
import { useState } from "react";

import { tr, type Lang } from "@/lib/board/i18n";
import { readInBrowser } from "@/lib/kyc/browser-ocr";
import { prepareListPhoto } from "@/lib/smart-list-image";
import { LANGUAGE_NAMES, type ScannedLine, UNREADABLE_MESSAGES } from "@/lib/smart-list";

import { type EditorItem, WishlistEditor } from "./wishlist-editor";

type Page = { id: string; file: File; url: string; rotation: 0 | 90 | 180 | 270 };

const T = {
  camera: { en: "📷 Take photo", hi: "📷 फोटो लें", mr: "📷 फोटो काढा" },
  gallery: { en: "🖼️ From gallery", hi: "🖼️ गैलरी से", mr: "🖼️ गॅलरीमधून" },
  pages: { en: "Pages", hi: "पेज", mr: "पाने" },
  rotate: { en: "Rotate", hi: "घुमाएँ", mr: "फिरवा" },
  remove: { en: "Remove", hi: "हटाएँ", mr: "काढा" },
  read: { en: "Read my list", hi: "मेरी सूची पढ़ें", mr: "माझी यादी वाचा" },
  reading: { en: "Reading your list…", hi: "आपकी सूची पढ़ी जा रही है…", mr: "तुमची यादी वाचत आहोत…" },
  hint: {
    en: "Lay the list flat in good light and fill the frame. Add another page for a long list.",
    hi: "सूची को अच्छी रोशनी में सीधा रखें और पूरा फ्रेम भरें। लंबी सूची के लिए दूसरा पेज जोड़ें।",
    mr: "यादी चांगल्या प्रकाशात सपाट ठेवा आणि पूर्ण फ्रेम भरा. मोठ्या यादीसाठी दुसरे पान जोडा.",
  },
  retake: { en: "Retake photo", hi: "फिर से फोटो लें", mr: "पुन्हा फोटो काढा" },
  type: { en: "⌨️ Type my list", hi: "⌨️ सूची टाइप करें", mr: "⌨️ यादी टाइप करा" },
  typeHint: {
    en: "One item per line, with the quantity if you like: Sugar 2 kg",
    hi: "हर लाइन में एक आइटम, चाहें तो मात्रा के साथ: चीनी 2 किलो",
    mr: "प्रत्येक ओळीत एक वस्तू, हवे तर प्रमाणासह: साखर २ किलो",
  },
  useTyped: { en: "Make my list", hi: "मेरी सूची बनाएँ", mr: "माझी यादी बनवा" },
  deviceHint: {
    en: "Your phone reads the photo itself. Printed English lists read best; for handwriting or Hindi / Marathi, type your list.",
    hi: "आपका फ़ोन खुद फोटो पढ़ता है। छपी अंग्रेज़ी सूची सबसे अच्छी पढ़ी जाती है; हाथ से लिखी या हिंदी / मराठी सूची टाइप करें।",
    mr: "तुमचा फोन स्वतः फोटो वाचतो. छापील इंग्रजी यादी उत्तम वाचली जाते; हस्तलिखित किंवा हिंदी / मराठी यादी टाइप करा.",
  },
  deviceFailed: {
    en: "Your phone could not read this photo. Retake it in good light, or type your list.",
    hi: "आपका फ़ोन यह फोटो नहीं पढ़ सका। अच्छी रोशनी में फिर से लें, या सूची टाइप करें।",
    mr: "तुमचा फोन हा फोटो वाचू शकला नाही. चांगल्या प्रकाशात पुन्हा काढा, किंवा यादी टाइप करा.",
  },
  found: { en: "items found", hi: "आइटम मिले", mr: "वस्तू सापडल्या" },
  lang: { en: "Language", hi: "भाषा", mr: "भाषा" },
  bill: {
    en: "This looks like a shop bill: only product names were taken, not the bill amounts. Check the quantities.",
    hi: "यह दुकान का बिल लगता है: केवल उत्पादों के नाम लिए गए, बिल की रकम नहीं। मात्रा जाँचें।",
    mr: "हे दुकानाचे बिल दिसते: फक्त उत्पादनांची नावे घेतली, बिलाची रक्कम नाही. प्रमाण तपासा.",
  },
};

export function ScanCapture({
  lang,
  maxPages,
  lowConfidenceBelow,
  aiAvailable = true,
}: {
  lang: Lang;
  maxPages: number;
  lowConfidenceBelow: number;
  /** False: the server has no AI reader, so the phone reads the photo (or the customer types). */
  aiAvailable?: boolean;
}) {
  const [pages, setPages] = useState<Page[]>([]);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ scanId: string; lines: ScannedLine[]; languages: string[]; isBill: boolean } | null>(null);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...pages];
    for (const file of Array.from(list)) {
      if (next.length >= maxPages) break;
      next.push({ id: `${Date.now()}-${next.length}`, file, url: URL.createObjectURL(file), rotation: 0 });
    }
    setPages(next);
    setError(null);
  }

  async function read(mode: "photo" | "typed" = "photo") {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("lang", lang);
      if (mode === "typed") {
        form.append("text", typed);
        form.append("source", "typed");
      } else {
        const prepared: Blob[] = [];
        for (const p of pages) prepared.push(await prepareListPhoto(p.file, p.rotation));
        for (const blob of prepared) form.append("page", blob, "page.jpg");
        if (!aiAvailable) {
          // The phone reads each page; the server only turns the text into lines.
          const reads = [];
          for (const blob of prepared) reads.push(await readInBrowser(blob));
          const text = reads.map((r) => r?.text ?? "").join("\n").trim();
          if (!text) {
            setError(tr(T.deviceFailed, lang));
            return;
          }
          const got = reads.filter((r): r is NonNullable<typeof r> => r != null);
          form.append("text", text);
          form.append("source", "device");
          form.append("confidence", String(Math.round(got.reduce((a, r) => a + r.confidence, 0) / Math.max(1, got.length))));
        }
      }
      const res = await fetch("/api/smart-list/scans", { method: "POST", body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Could not read the photo. Try again.");
        return;
      }
      if (body.status !== "READ") {
        setError(mode === "photo" && !aiAvailable ? tr(T.deviceFailed, lang) : (UNREADABLE_MESSAGES[body.unreadableReason] ?? UNREADABLE_MESSAGES.EMPTY));
        return;
      }
      setResult({ scanId: body.scanId, lines: body.lines, languages: body.languages, isBill: body.isBill });
    } catch {
      setError("Could not read the list. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    const items: EditorItem[] = result.lines.map((l, i) => {
      const best = l.candidates.find((c) => c.productId === l.productId) ?? null;
      return {
        key: `l${i}`,
        originalText: l.raw,
        originalLang: l.language,
        nameEn: l.nameEn,
        nameLocal: l.nameLocal,
        productId: l.productId,
        productName: best?.name ?? null,
        aiProductId: l.productId,
        matchConfidence: l.productId ? l.matchConfidence : null,
        candidates: l.candidates,
        quantityAmount: l.quantityAmount,
        quantityUnit: l.quantityUnit,
        userEdited: false,
      };
    });
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-white p-3">
          {pages.map((p) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={p.id} src={p.url} alt="" className="h-24 w-20 rounded-lg object-cover" style={{ transform: `rotate(${p.rotation}deg)` }} />
          ))}
          <div className="text-sm">
            <strong>
              {result.lines.length} {tr(T.found, lang)}
            </strong>
            <div>
              {tr(T.lang, lang)}: {result.languages.map((l) => LANGUAGE_NAMES[l] ?? l).join(" + ") || "—"}
            </div>
          </div>
        </div>
        {result.isBill ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{tr(T.bill, lang)}</p> : null}
        <WishlistEditor lang={lang} initial={items} lowConfidenceBelow={lowConfidenceBelow} scanId={result.scanId} />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="scan-capture">
      <p className="text-sm text-ink-700">{tr(T.hint, lang)}</p>
      {aiAvailable ? null : (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="scan-device-hint">
          {tr(T.deviceHint, lang)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <label className="inline-flex h-12 cursor-pointer items-center rounded-xl bg-kesari-600 px-5 font-bold text-white">
          {tr(T.camera, lang)}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => addFiles(e.target.files)} data-testid="scan-camera" />
        </label>
        <label className="inline-flex h-12 cursor-pointer items-center rounded-xl border-2 border-kesari-600 px-5 font-bold text-kesari-800">
          {tr(T.gallery, lang)}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple className="sr-only" onChange={(e) => addFiles(e.target.files)} data-testid="scan-gallery" />
        </label>
        <button
          type="button"
          onClick={() => setTyping((v) => !v)}
          aria-expanded={typing}
          className="inline-flex h-12 items-center rounded-xl border-2 border-ink-300 px-5 font-bold text-ink-800"
          data-testid="scan-type"
        >
          {tr(T.type, lang)}
        </button>
      </div>
      {typing ? (
        <div className="space-y-2 rounded-2xl border bg-white p-3">
          <label htmlFor="typed-list" className="block text-sm text-ink-700">
            {tr(T.typeHint, lang)}
          </label>
          <textarea
            id="typed-list"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            rows={8}
            maxLength={20_000}
            className="w-full rounded-xl border-2 border-[var(--gk-line)] p-3 text-base focus:border-kesari-600 focus:outline-none"
            data-testid="scan-typed-text"
          />
          <button
            type="button"
            disabled={busy || !typed.trim()}
            onClick={() => void read("typed")}
            className="h-12 rounded-xl bg-ink-900 px-6 font-bold text-white disabled:opacity-60"
            data-testid="scan-typed-submit"
          >
            {busy ? tr(T.reading, lang) : tr(T.useTyped, lang)}
          </button>
        </div>
      ) : null}
      {pages.length > 0 ? (
        <>
          <h2 className="font-bold">
            {tr(T.pages, lang)} ({pages.length}/{maxPages})
          </h2>
          <ul className="flex flex-wrap gap-3">
            {pages.map((p, i) => (
              <li key={p.id} className="w-36 rounded-xl border bg-white p-2 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`Page ${i + 1}`} className="mx-auto h-36 w-full object-contain" style={{ transform: `rotate(${p.rotation}deg)` }} />
                <div className="mt-1 flex justify-between gap-1">
                  <button
                    type="button"
                    className="min-h-10 flex-1 rounded-lg border text-xs font-semibold"
                    onClick={() => setPages((all) => all.map((x) => (x.id === p.id ? { ...x, rotation: (((x.rotation + 90) % 360) as Page["rotation"]) } : x)))}
                  >
                    ↻ {tr(T.rotate, lang)}
                  </button>
                  <button type="button" className="min-h-10 flex-1 rounded-lg border text-xs font-semibold text-red-700" onClick={() => setPages((all) => all.filter((x) => x.id !== p.id))}>
                    {tr(T.remove, lang)}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} onClick={() => void read("photo")} className="h-12 rounded-xl bg-ink-900 px-6 font-bold text-white disabled:opacity-60" data-testid="scan-read">
            {busy ? tr(T.reading, lang) : tr(T.read, lang)}
          </button>
        </>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-sm text-red-900" data-testid="scan-error">
          {error}
          <div className="mt-2">
            <button type="button" onClick={() => setPages([])} className="h-10 rounded-lg border border-red-400 px-3 font-semibold">
              {tr(T.retake, lang)}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
