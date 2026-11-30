"use client";

/**
 * Admin → Dealers → Regional Admin areas. An admin picks the states and types district codes ("MH-PUN") each
 * Regional Admin works in. Operators see the list read-only. Every change is audited.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Card, inputClass } from "@/components/ui";
import type { RegionalAdminRow } from "@/server/dealers/staff-access";

export interface RegionalAdminAreasProps {
  rows: RegionalAdminRow[];
  states: { code: string; name: string }[];
  isAdmin: boolean;
}

export function RegionalAdminAreas({ rows, states, isAdmin }: RegionalAdminAreasProps) {
  if (rows.length === 0) {
    return (
      <Card className="p-4">
        <p className="text-sm text-ink-700" data-testid="regional-admins-empty">
          No one has the Regional Admin role yet. Give a staff member that role under Admin → Staff, then set their areas here.
        </p>
      </Card>
    );
  }
  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <RegionalAdminCard key={row.userId} row={row} states={states} isAdmin={isAdmin} />
      ))}
    </div>
  );
}

function RegionalAdminCard({ row, states, isAdmin }: { row: RegionalAdminRow; states: { code: string; name: string }[]; isAdmin: boolean }) {
  const router = useRouter();
  const stateCodes = new Set(states.map((s) => s.code));
  const [picked, setPicked] = useState<string[]>(row.codes.filter((c) => stateCodes.has(c)));
  const [districts, setDistricts] = useState(row.codes.filter((c) => !stateCodes.has(c)).join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const codes = [...picked, ...districts.split(/[\s,]+/).filter(Boolean)];
    try {
      const res = await fetch("/api/admin/dealers/regional-admins", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: row.userId, codes }) });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error?.message ?? "That did not work.");
      const saved: string[] = payload?.codes ?? [];
      setNotice(saved.length ? `Saved: ${saved.join(", ")}` : "Saved: no areas (this Regional Admin sees no dealers).");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3 p-4" data-testid={`regional-admin-${row.userId}`}>
      <div>
        <p className="font-semibold">{row.name ?? row.email}</p>
        <p className="text-sm text-ink-700">{row.email}</p>
        <p className="text-sm">
          Areas now: <span data-testid="regional-admin-codes">{row.codes.length ? row.codes.join(", ") : "none — sees no dealers"}</span>
        </p>
      </div>
      {isAdmin ? (
        <>
          <fieldset>
            <legend className="text-sm font-semibold">Whole states</legend>
            <div className="mt-1 grid gap-1 sm:grid-cols-3">
              {states.map((s) => (
                <label key={s.code} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.includes(s.code)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.code] : p.filter((c) => c !== s.code)))} />
                  {s.name} ({s.code})
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm font-semibold">
            Districts only (codes, comma separated, e.g. MH-PUN, MH-MUM)
            <input className={inputClass} value={districts} onChange={(e) => setDistricts(e.target.value)} />
          </label>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {notice ? <Alert tone="success">{notice}</Alert> : null}
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save areas"}
          </Button>
        </>
      ) : null}
    </Card>
  );
}
