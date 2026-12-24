"use client";

import { useEffect, useSyncExternalStore } from "react";

import { recoverFromChunkError } from "@/lib/app-update-policy";
import { LANG_COOKIE, LANG_TAG, parseLang, tr, UI } from "@/lib/board/i18n";

const noSubscription = () => () => {};

/**
 * Shown only when the root layout itself fails (src/app/error.tsx covers every page below it).
 * Without this file Next.js showed its own bare error page there, with no way back to the home
 * screen (owner, 24-Dec-2026: "from any place I should be able to go to home screen").
 *
 * It replaces the root layout, so it brings its own <html> and <body> and does not rely on the
 * site's stylesheet. Home is a plain link (a full page load), since the app frame is what broke.
 */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    if (recoverFromChunkError(error)) return;
    console.error(error);
  }, [error]);
  const lang = useSyncExternalStore(
    noSubscription,
    () => parseLang(document.cookie.split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`))?.split("=")[1]),
    () => parseLang(undefined),
  );
  const button = {
    display: "inline-flex",
    alignItems: "center",
    height: 48,
    padding: "0 20px",
    borderRadius: 12,
    fontSize: 16,
    fontWeight: 700,
    textDecoration: "none",
    cursor: "pointer",
  } as const;
  return (
    <html lang={LANG_TAG[lang]}>
      <body style={{ margin: 0, background: "#fffaf3", fontFamily: "system-ui, -apple-system, sans-serif", color: "#1f2937" }}>
        <div role="alert" data-testid="global-error-state" style={{ maxWidth: 420, margin: "0 auto", padding: "48px 16px", textAlign: "center" }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>{tr(UI.errorTitle, lang)}</h1>
          <p style={{ fontSize: 16, margin: "0 0 8px" }}>{tr(UI.errorText, lang)}</p>
          {error.digest ? <p style={{ fontSize: 14, color: "#4b5563" }}>Ref: {error.digest}</p> : null}
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 16 }}>
            <button type="button" onClick={() => retry()} style={{ ...button, border: "none", background: "#c2410c", color: "#fff" }}>
              {tr(UI.tryAgain, lang)}
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load on purpose: the app frame failed */}
            <a href="/" data-testid="global-error-home" style={{ ...button, border: "2px solid #ea580c", color: "#9a3412", background: "#fff" }}>
              {tr(UI.home, lang)}
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
