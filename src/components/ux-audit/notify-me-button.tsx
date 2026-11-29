"use client";

import { useState } from "react";

import { Icon } from "@/components/board/icons";

/**
 * docs/ux-audit-2026-11: "Notify me" for a shop still setting up or an out-of-stock item.
 * Guests are sent to sign in.
 */
export function NotifyMeButton({ shopId, shopProductId, signedIn, label = "Notify me", className = "" }: { shopId?: string; shopProductId?: string; signedIn: boolean; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const base = `inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-kesari-600 bg-white px-3 text-sm font-bold text-kesari-700 hover:bg-kesari-50 disabled:opacity-60 ${className}`;
  if (!signedIn) {
    return (
      <a href="/signin" className={base} data-testid="notify-me">
        <Icon name="bell" size={20} />
        {label}
      </a>
    );
  }
  if (state === "done") {
    return (
      <span className={`${base} border-emerald-600 text-emerald-800`} role="status" data-testid="notify-me-done">
        <Icon name="check" size={20} />
        We will tell you
      </span>
    );
  }
  return (
    <button
      type="button"
      className={base}
      disabled={state === "busy"}
      data-testid="notify-me"
      onClick={async () => {
        setState("busy");
        const res = await fetch("/api/notify-me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(shopId ? { shopId } : { shopProductId }) }).catch(() => null);
        setState(res?.ok ? "done" : "error");
      }}
    >
      <Icon name="bell" size={20} />
      {state === "error" ? "Try again" : label}
    </button>
  );
}
