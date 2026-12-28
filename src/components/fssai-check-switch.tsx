"use client";

/**
 * On/off switch for the online FSSAI check, and the vendor that does it (rule sellerVerification.fssaiProvider,
 * owner 23-Dec-2026). Off: no vendor is asked; every licence waits in the review queue below. Saved through the
 * business rules API, so it is admin only, audited, and asks a second admin where four-eye approval is on.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, Card, inputClass } from "@/components/ui";

type FssaiProvider = "cashfree" | "gridlines" | "kyc_provider" | "off";

export interface FssaiVendorOption {
  id: "cashfree" | "gridlines";
  label: string;
  /** This site has the vendor's keys. */
  ready: boolean;
}

export function FssaiCheckSwitch({ provider, vendors }: { provider: FssaiProvider; vendors: FssaiVendorOption[] }) {
  const router = useRouter();
  const ready = vendors.filter((v) => v.ready);
  const on = provider !== "off";
  const [vendor, setVendor] = useState<string>(ready.find((v) => v.id === provider)?.id ?? ready[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  async function save(next: string, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      // The API completes missing fields from the defaults, so send the rule as it is now with this one field changed.
      const current = await fetch("/api/admin/settings", { cache: "no-store" });
      const listed = await current.json().catch(() => null);
      const value = (listed?.rules as { key: string; value: Record<string, unknown> }[] | undefined)?.find((r) => r.key === "sellerVerification")?.value;
      if (!current.ok || !value) throw new Error(listed?.error?.message ?? "Couldn't read the current setting. Try again.");
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "sellerVerification", value: { ...value, fssaiProvider: next } }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error?.message ?? "That did not work.");
      setMessage({ tone: "success", text: payload?.pendingApproval ? payload.message : done });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "danger", text: error instanceof Error ? error.message : "That did not work." });
    } finally {
      setBusy(false);
    }
  }

  const label = vendors.find((v) => v.id === provider)?.label ?? "the main verification vendor";
  return (
    <Card className="space-y-3 p-4" data-testid="fssai-check-switch">
      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
        Automatic FSSAI check
        <Badge tone={on ? "success" : "neutral"}>{on ? `On (${label})` : "Off"}</Badge>
      </p>
      <p className="text-sm text-ink-600">
        {on
          ? "New FSSAI licences are checked online first. Turn it off if the vendor stops the service: licences then come here for you to check, and those already verified stay verified."
          : "Shops still enter their FSSAI licence, and each one comes here for you to check by hand. Licences already verified stay verified. Turn it on once a vendor offers the check again."}
      </p>
      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
      <div className="flex flex-wrap items-end gap-2">
        {ready.length ? (
          <label className="block">
            <span className="text-xs text-ink-500">Vendor</span>
            <select className={inputClass} value={vendor} onChange={(e) => setVendor(e.target.value)} disabled={busy}>
              {ready.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-xs text-ink-500">No FSSAI vendor&apos;s keys are set on this site.</p>
        )}
        {ready.length && (!on || vendor !== provider) ? (
          <Button disabled={busy} onClick={() => save(vendor, "The automatic FSSAI check is on.")}>
            {on ? "Change vendor" : "Turn on"}
          </Button>
        ) : null}
        {on ? (
          <Button variant="secondary" disabled={busy} onClick={() => save("off", "The automatic FSSAI check is off.")}>
            Turn off
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
