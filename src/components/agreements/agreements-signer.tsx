"use client";

/**
 * Review and e-sign the shop's personalised agreements (docs/seller-agreements-2026-11, brief §2–§3).
 * Used by the registration Agreements step, Seller Central → My Agreements and the owner signing link.
 *
 * - Each document is the shop's own copy (not the blank template), in English / मराठी / हिंदी, with Download PDF.
 * - One tick box accepts the documents and the platform policies (06-Dec-2026, owner: "a check box for acceptance").
 *   The documents open in place, full height (no scroll box inside the page) and as PDFs; reading them to the end is
 *   no longer required before ticking — on a phone that meant scrolling ~26 screens inside a small box first.
 * - Signature: full name + designation + the tick box; no SMS code (owner, 06-Dec-2026: "remove sign in via SMS").
 * - Staff / the dealer who registered the shop can only send the owner a signing link.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Alert, Button, Card, Field, inputClass, signatureInputClass } from "@/components/ui";
import { AGREEMENT_REASON_TEXT } from "@/lib/seller-agreements";

type Lang = "en" | "mr" | "hi";
type DocStatus = { docType: "SELLER_SLA" | "MEDICAL_ONBOARDING"; version: string; title: string; languages: Lang[]; signed: boolean; lastSignedVersion: string | null };
type HistoryItem = { id: string; title: string; version: string; signedAtIst: string; verifyCode: string; files: { id: string; language: Lang; sha256: string }[] };
type View = {
  enabled: boolean;
  shopName: string;
  sellerId: string | null;
  required: boolean;
  reason: "REGISTRATION" | "EXISTING_SHOP" | "NEW_VERSION" | "ANNEXURE_UPDATE" | null;
  documents: DocStatus[];
  blockers: string[];
  /** Required licences not uploaded yet: they do not block signing. */
  pendingUploads?: string[];
  /** Owner, 28-Nov-2026: expired licences a registration (not live yet) may renew after go-live on a promise. */
  renewals?: { key: string; label: string; expiredOn: string; days: number; message: string }[];
  graceUntil: string | null;
  overdue: boolean;
  noPublishedDocuments: boolean;
  history: HistoryItem[];
  pendingOwnerLink: { sentAt: string | null; expiresAt: string | null; by: string } | null;
  maskedMobile: string | null;
  viewer: "OWNER" | "STAFF";
  canSign: boolean;
  defaults: { signerName: string; constitution: Constitution | null; designation: Designation; pharmacistNeeded: boolean } | null;
};
type Constitution = "PROPRIETORSHIP" | "PARTNERSHIP" | "LLP" | "COMPANY";
type Designation = "PROPRIETOR" | "PARTNER" | "DIRECTOR";

const LANG_LABEL: Record<Lang, string> = { en: "English", mr: "मराठी", hi: "हिंदी" };
const CONSTITUTION_LABEL: Record<Constitution, string> = { PROPRIETORSHIP: "Sole proprietorship", PARTNERSHIP: "Partnership firm", LLP: "LLP", COMPANY: "Company" };
const DESIGNATION_LABEL: Record<Designation, string> = { PROPRIETOR: "Proprietor", PARTNER: "Partner", DIRECTOR: "Director" };

const REASON_TEXT = AGREEMENT_REASON_TEXT;

const istFmt = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " IST";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await response.json().catch(() => null)) as { data?: T; error?: { message?: string } } | T | null;
  if (!response.ok) throw new Error((body as { error?: { message?: string } } | null)?.error?.message ?? "Something went wrong. Please try again.");
  return ((body as { data?: T })?.data ?? body) as T;
}

/** Fits the agreement to a phone's width inside the viewer only (the signed PDFs are printed from the same HTML). */
const FIT_CSS = "<style>html,body{overflow-x:hidden}img.gk-watermark{max-width:100%}table{max-width:100%;table-layout:fixed;word-break:break-word}</style>";

function DocumentViewer({ src }: { src: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(600);

  useEffect(() => {
    // A new src remounts the viewer (key), so there is no stale state to clear here.
    let cancelled = false;
    fetch(src)
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? "Could not load the document.");
        return r.text();
      })
      .then((text) => !cancelled && setHtml(text.includes("</head>") ? text.replace("</head>", `${FIT_CSS}</head>`) : FIT_CSS + text))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [src]);

  // Full height: the page scrolls, not a small box inside it (a scroll trap on phones).
  const fit = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (doc) setHeight((doc.scrollingElement ?? doc.documentElement).scrollHeight + 8);
  }, []);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (html === null) return <div className="flex h-40 items-center justify-center rounded-lg border border-cream-200 bg-white text-sm text-ink-500">Preparing your document…</div>;
  return (
    <iframe
      ref={frame}
      title="Agreement"
      // Same origin so the page can measure the document; scripts never run inside.
      sandbox="allow-same-origin"
      srcDoc={html}
      onLoad={fit}
      style={{ height }}
      className="w-full rounded-lg border border-cream-200 bg-white"
    />
  );
}

export function AgreementsSigner({
  apiBase,
  onSigned,
  embedded = false,
}: {
  apiBase: string;
  onSigned?: () => void;
  /** Kept for the callers; since 06-Dec-2026 every acceptance is the tick box and the name (no SMS code). */
  registrationAccept?: boolean;
  /** Inside Seller Central's blocking screen, which already says what to sign and by when: no repeated notice, no inner card. */
  embedded?: boolean;
}) {
  const [view, setView] = useState<View | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lang, setLang] = useState<Lang>("en");
  const [active, setActive] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [reading, setReading] = useState(false);
  const [name, setName] = useState("");
  const [constitution, setConstitution] = useState<Constitution>("PROPRIETORSHIP");
  const [designation, setDesignation] = useState<Designation>("PROPRIETOR");
  const [pharmacistName, setPharmacistName] = useState("");
  const [pharmacistReg, setPharmacistReg] = useState("");
  const [shareLocation, setShareLocation] = useState(false);
  const [renewalPromise, setRenewalPromise] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const v = await call<View>(apiBase);
      setView(v);
      if (v.defaults) {
        setName((n) => n || v.defaults!.signerName);
        if (v.defaults.constitution) setConstitution(v.defaults.constitution);
        setDesignation(v.defaults.designation);
      }
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [apiBase]);
  useEffect(() => {
    // Loads the view once on mount (and when the API changes); setState runs after the fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const toSign = useMemo(() => view?.documents.filter((d) => !d.signed) ?? [], [view]);
  const current = toSign[active];
  const docLang: Lang = current && current.languages.includes(lang) ? lang : "en";
  const previewBase = apiBase.replace(/\/?$/, "") + "/preview";
  const params = (doc: DocStatus, l: Lang, format: "html" | "pdf") => {
    const q = new URLSearchParams({ doc: doc.docType, lang: l, format, constitution, designation, name });
    if (pharmacistName && pharmacistReg) {
      q.set("pharmacistName", pharmacistName);
      q.set("pharmacistReg", pharmacistReg);
    }
    return `${previewBase}?${q.toString()}`;
  };

  // The viewer re-renders when the signer's choices change; read status is kept per document.
  const [debounced, setDebounced] = useState({ name, constitution, designation, pharmacistName, pharmacistReg });
  useEffect(() => {
    const t = setTimeout(() => setDebounced({ name, constitution, designation, pharmacistName, pharmacistReg }), 600);
    return () => clearTimeout(t);
  }, [name, constitution, designation, pharmacistName, pharmacistReg]);
  const viewerSrc = current ? params(current, docLang, "html") : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableSrc = useMemo(() => viewerSrc, [current?.docType, docLang, debounced]);

  if (loadError) return <Alert tone="danger">{loadError}</Alert>;
  if (!view) return <p className="text-sm text-ink-500">Loading your agreements…</p>;
  if (!view.enabled || view.noPublishedDocuments) {
    return <Alert tone="info">No agreement needs your signature right now.</Alert>;
  }

  const allTicked = agreed;
  const pharmacistNeeded = Boolean(view.defaults?.pharmacistNeeded);
  const formOk = name.trim().length >= 3 && (!pharmacistNeeded || (pharmacistName.trim().length >= 3 && pharmacistReg.trim().length >= 2));

  async function position(): Promise<{ lat: number; lng: number; accuracyM?: number } | null> {
    if (!shareLocation || !("geolocation" in navigator)) return null;
    return new Promise((resolve) =>
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
        () => resolve(null),
        { timeout: 8000 },
      ),
    );
  }

  async function sign() {
    setBusy(true);
    setError(null);
    setNotice("Signing and preparing your signed copies in English, मराठी and हिंदी… this can take up to a minute.");
    try {
      await call(apiBase, {
        method: "POST",
        body: JSON.stringify({
          // Owner, 06-Dec-2026 ("remove sign in via SMS"): always the tick box and the typed name, no SMS code.
          action: "accept",
          signerName: name,
          designation,
          constitution,
          pharmacist: pharmacistNeeded ? { name: pharmacistName, registrationNumber: pharmacistReg } : null,
          accepted: toSign.map((d) => ({ docType: d.docType, version: d.version })),
          languageViewed: lang,
          acceptPolicies: agreed,
          ...((view?.renewals?.length ?? 0) > 0 ? { renewalPromise } : {}),
          geo: await position(),
        }),
      });
      setNotice("Signed. Your signed copies are below and will be e-mailed to you.");
      setAgreed(false);
      await load();
      onSigned?.();
    } catch (e) {
      setNotice(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function sendLink() {
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ expiresAt: string }>(apiBase, { method: "POST", body: JSON.stringify({ action: "link" }) });
      setNotice(`Signing link sent to the owner by SMS, WhatsApp and e-mail (valid until ${istFmt(r.expiresAt)}). The shop gets no orders until the owner signs.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="agreements-signer">
      {embedded && view.required ? null : view.required ? (
        <Alert tone={view.overdue ? "danger" : "warning"} title={`Agreements to sign – ${view.shopName}`}>
          {view.reason ? REASON_TEXT[view.reason] : null}
          {view.graceUntil && view.reason !== "REGISTRATION" ? (
            <span className="block">
              {view.overdue ? "The grace period ended on " : "Sign by "}
              <strong>{istFmt(view.graceUntil)}</strong>
              {view.overdue ? ": your shop can't accept new orders until you sign." : " – after that your shop can't accept new orders until you sign."}
            </span>
          ) : null}
          {view.pendingOwnerLink ? <span className="block">Pending owner acceptance: a signing link was sent to the owner{view.pendingOwnerLink.sentAt ? ` on ${istFmt(view.pendingOwnerLink.sentAt)}` : ""}.</span> : null}
        </Alert>
      ) : (
        <Alert tone="success" title="All agreements are signed">Your signed copies are listed below.</Alert>
      )}

      {view.required && view.blockers.length > 0 ? (
        <Alert tone="danger" title="Upload these licences before you can sign">
          <ul className="list-disc pl-5">{view.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          <a className="mt-1 inline-block font-medium text-kesari-700 underline" href="/shop/legal-documents">Upload licences →</a>
        </Alert>
      ) : null}

      {view.required && view.blockers.length === 0 && toSign.length > 0 ? (
        <Card className={embedded ? "space-y-4 border-0 shadow-none" : "space-y-4 p-4"}>
          {view.canSign ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-3">
                <Field label="✍️ Your full name (as signature)">
                  <input
                    id="agreement-signer-name"
                    className={signatureInputClass(name.trim().length >= 3)}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your name to accept the agreement"
                    autoComplete="name"
                    autoCapitalize="words"
                    enterKeyHint="done"
                    aria-required="true"
                    data-testid="signer-name"
                  />
                </Field>
              </div>
              <Field label="Business type">
                <select className={inputClass} value={constitution} onChange={(e) => setConstitution(e.target.value as Constitution)}>
                  {(Object.keys(CONSTITUTION_LABEL) as Constitution[]).map((c) => <option key={c} value={c}>{CONSTITUTION_LABEL[c]}</option>)}
                </select>
              </Field>
              <Field label="Your designation">
                <select className={inputClass} value={designation} onChange={(e) => setDesignation(e.target.value as Designation)} data-testid="signer-designation">
                  {(Object.keys(DESIGNATION_LABEL) as Designation[]).map((d) => <option key={d} value={d}>{DESIGNATION_LABEL[d]}</option>)}
                </select>
              </Field>
              {pharmacistNeeded ? (
                <>
                  <Field label="Registered pharmacist's name">
                    <input className={inputClass} value={pharmacistName} onChange={(e) => setPharmacistName(e.target.value)} />
                  </Field>
                  <Field label="Pharmacist registration no.">
                    <input className={inputClass} value={pharmacistReg} onChange={(e) => setPharmacistReg(e.target.value)} />
                  </Field>
                </>
              ) : null}
            </div>
          ) : null}

          {view.pendingUploads && view.pendingUploads.length > 0 ? (
            <Alert tone="info" title="Licences still to upload">
              {view.pendingUploads.join(", ")}: you can sign now. Upload {view.pendingUploads.length === 1 ? "it" : "them"} on{" "}
              <a className="font-medium text-kesari-700 underline" href="/shop/legal-documents">Licences</a> in time.
            </Alert>
          ) : null}

          <details className="rounded-lg border border-cream-200 p-3" data-testid="agreements-read" onToggle={(e) => setReading(e.currentTarget.open)}>
            <summary className="cursor-pointer text-sm font-medium text-kesari-800">
              Read {toSign.length === 1 ? `the ${toSign[0]!.title}` : `the ${toSign.length} agreements`} (English, मराठी, हिंदी)
            </summary>
            <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-ink-700">Language:</span>
            {(["en", "mr", "hi"] as Lang[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`rounded-full border px-3 py-1 text-sm ${lang === l ? "border-kesari-600 bg-kesari-50 text-kesari-800" : "border-cream-200 text-ink-700"}`}
                aria-pressed={lang === l}
              >
                {LANG_LABEL[l]}
              </button>
            ))}
          </div>
          {current && !current.languages.includes(lang) ? (
            <p className="text-xs text-ink-500">This document is not yet published in {LANG_LABEL[lang]} (translation pending legal review); showing English.</p>
          ) : null}

          {toSign.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="tablist">
              {toSign.map((d, i) => (
                <button key={d.docType} role="tab" aria-selected={i === active} type="button" onClick={() => setActive(i)} className={`rounded-lg border px-3 py-1.5 text-sm ${i === active ? "border-kesari-600 bg-kesari-50" : "border-cream-200"}`}>
                  {i + 1}. {d.title}
                </button>
              ))}
            </div>
          ) : null}

          {reading && current && stableSrc ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink-900">{current.title} <span className="font-normal text-ink-500">v{current.version}</span></h2>
                <a className="text-sm font-medium text-kesari-700 underline" href={params(current, docLang, "pdf")}>Download PDF</a>
              </div>
              <DocumentViewer key={stableSrc} src={stableSrc} />
            </div>
          ) : null}
            </div>
          </details>

          {view.canSign ? (
            <div className="space-y-2">
              <label className="flex items-start gap-3 rounded-lg border border-kesari-300 bg-kesari-50 p-3 text-sm text-ink-900">
                <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="accept-agreements-tick" />
                <span>
                  I have read and accept the {toSign.map((d) => `${d.title} (v${d.version})`).join(" and ")} prepared for <strong>{view.shopName}</strong>, and the{" "}
                  <a href="/legal/seller-terms" target="_blank" rel="noopener" className="inline min-h-0 underline">Seller Terms</a>,{" "}
                  <a href="/legal/terms" target="_blank" rel="noopener" className="inline min-h-0 underline">Terms of Use</a> and{" "}
                  <a href="/legal/privacy-policy" target="_blank" rel="noopener" className="inline min-h-0 underline">Privacy Policy</a> of gokesari.com.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm text-ink-700">
                <input type="checkbox" className="mt-1" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} />
                <span>Record my location with the signature (optional).</span>
              </label>

              {view.renewals && view.renewals.length > 0 ? (
                <Alert tone="warning" title="Expired licence">
                  <ul className="list-disc pl-5" data-testid="renewal-lines">
                    {view.renewals.map((r) => <li key={r.key}>{r.message}</li>)}
                  </ul>
                  <label className="mt-2 flex items-start gap-2 text-sm text-ink-700">
                    <input type="checkbox" className="mt-1" checked={renewalPromise} onChange={(e) => setRenewalPromise(e.target.checked)} data-testid="accept-renewal" />
                    <span>I will renew {view.renewals.length === 1 ? "this licence" : "these licences"} and upload the new one in time. GoKesari will remind me by e-mail and my shop can be paused if I don&apos;t.</span>
                  </label>
                </Alert>
              ) : null}
              <div className="rounded-lg bg-cream-50 p-3 text-sm">
                <p className="mb-2 text-ink-700">
                  By pressing Accept you accept these agreements with your name above as your signature. Signed copies in English, मराठी and हिंदी are
                  e-mailed to you.
                </p>
                <Button
                  className="w-full sm:w-auto"
                  disabled={busy || !allTicked || !formOk || ((view.renewals?.length ?? 0) > 0 && !renewalPromise)}
                  onClick={sign}
                  data-testid="accept-agreements"
                >
                  {busy ? "Accepting…" : "Accept the agreements"}
                </Button>
                {!formOk ? (
                  <p className="mt-1 text-sm text-amber-800" data-testid="signer-name-missing">
                    <a href="#agreement-signer-name" className="font-medium underline" onClick={(e) => { e.preventDefault(); document.getElementById("agreement-signer-name")?.focus(); }}>
                      Enter your full name
                    </a>{" "}
                    {pharmacistNeeded ? "and the pharmacist's details " : ""}to accept the agreement.
                  </p>
                ) : null}
                {!allTicked ? <p className="mt-1 text-xs text-ink-500">Tick the box above to continue.</p> : null}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-ink-700">Only the shop owner can sign. Send them a link to review these documents and accept them.</p>
              <Button disabled={busy} onClick={sendLink} data-testid="send-owner-link">Send signing link to the owner</Button>
            </div>
          )}
        </Card>
      ) : null}

      {notice ? <Alert tone="info">{notice}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}

      {view.history.length > 0 ? (
        <Card className="space-y-3">
          <h2 className="text-base font-semibold text-ink-900">My Agreements</h2>
          <ul className="divide-y divide-cream-200">
            {view.history.map((h) => (
              <li key={h.id} className="py-2 text-sm">
                <div className="font-medium text-ink-900">{h.title} <span className="font-normal text-ink-500">v{h.version}</span></div>
                <div className="text-ink-600">Signed {h.signedAtIst}</div>
                <div className="mt-1 flex flex-wrap gap-3">
                  {h.files.map((f) => (
                    <a key={f.id} className="font-medium text-kesari-700 underline" href={`/api/agreements/files/${f.id}`}>
                      Download PDF ({LANG_LABEL[f.language]})
                    </a>
                  ))}
                  <a className="text-ink-600 underline" href={`/agreements/verify/${h.verifyCode}`}>Verify ({h.verifyCode})</a>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
