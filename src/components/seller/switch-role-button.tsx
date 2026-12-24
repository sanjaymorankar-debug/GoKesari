"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button } from "@/components/ui";

/** QA D-130: one tap to act in the shop role, then back to the page that asked for it. */
export function SwitchRoleButton({ role, label, next }: { role: string; label: string; next: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    const response = await fetch("/api/me/roles", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }) }).catch(() => null);
    if (response?.ok) {
      router.push(next);
      router.refresh();
      return;
    }
    setBusy(false);
    setError("The role could not be switched. Please try again.");
  }

  return (
    <div className="space-y-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button onClick={go} disabled={busy} data-testid="switch-role-button">
        {busy ? "Switching…" : `Switch to ${label}`}
      </Button>
    </div>
  );
}
