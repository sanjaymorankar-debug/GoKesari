"use client";

/**
 * Admin → Delivery → Partner API setup (docs/delivery-partner-hub-2026-11): add a delivery partner and set
 * up its API without code — the setup (JSON, checked by the server), credentials, coverage, a second admin's
 * approval and a test console. Every action calls /api/admin/delivery/partners/*.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, Field, inputClass } from "@/components/ui";

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: unknown; error: string | null }> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await res.json().catch(() => null);
  return { ok: res.ok, data: payload, error: res.ok ? null : (payload?.error?.message ?? "Request failed.") };
}

export interface PresetSummary {
  key: string;
  name: string;
  code: string;
  kind: "HYPERLOCAL" | "COURIER";
  description: string;
  partnerSideSteps: string[];
}

export function AddPartnerForm({ presets }: { presets: PresetSummary[] }) {
  const router = useRouter();
  const [presetKey, setPresetKey] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"HYPERLOCAL" | "COURIER">("HYPERLOCAL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = (key: string) => {
    setPresetKey(key);
    const p = presets.find((x) => x.key === key);
    if (p) {
      setCode(p.code);
      setName(p.name);
      setKind(p.kind);
    }
  };
  return (
    <form
      className="grid gap-3 sm:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await call("/api/admin/delivery/partners", "POST", { code, name, kind, presetKey: presetKey || null });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        router.push(`/admin/delivery/setup/${code.trim().toUpperCase()}`);
      }}
      data-testid="add-partner-form"
    >
      <Field label="Start from">
        <select className={inputClass} value={presetKey} onChange={(e) => choose(e.target.value)}>
          <option value="">Blank (enter the API yourself)</option>
          {presets.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Code (A–Z, 0–9, _)">
        <input className={inputClass} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required minLength={3} maxLength={24} placeholder="SHIPROCKET" />
      </Field>
      <Field label="Name">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
      </Field>
      <Field label="Kind">
        <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as "HYPERLOCAL" | "COURIER")} disabled={Boolean(presetKey)}>
          <option value="HYPERLOCAL">Rider in minutes (hyperlocal)</option>
          <option value="COURIER">Courier (PIN to PIN, days)</option>
        </select>
      </Field>
      {presetKey ? <p className="text-xs text-ink-600 sm:col-span-4">{presets.find((p) => p.key === presetKey)?.description}</p> : null}
      <div className="sm:col-span-4">
        <Button size="sm" type="submit" disabled={busy}>
          Add partner
        </Button>
      </div>
      {error ? (
        <div className="sm:col-span-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
    </form>
  );
}

export interface SetupValue {
  code: string;
  name: string;
  kind: "HYPERLOCAL" | "COURIER";
  custom: boolean;
  enabled: boolean;
  environment: "SANDBOX" | "PRODUCTION";
  connector: unknown;
  connectorVersion: number;
  pendingConnector: unknown;
  pendingBy: string | null;
  pendingAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  coverage: {
    pincodePrefixes?: string[];
    excludedPincodePrefixes?: string[];
    codAllowed?: boolean;
    maxOrderValuePaise?: number | null;
    maxCodValuePaise?: number | null;
    openFrom?: string | null;
    openTo?: string | null;
    days?: number[];
  };
  webhookUrl: string | null;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  credentialFields: { key: string; label: string; secret: boolean }[];
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ist = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—");

export function PartnerSetupEditor({
  view,
  me,
  requireSecondAdmin,
  presets,
  presetConfigs,
}: {
  view: SetupValue;
  me: string;
  requireSecondAdmin: boolean;
  presets: PresetSummary[];
  presetConfigs: Record<string, unknown>;
}) {
  const router = useRouter();
  const [text, setText] = useState(() => JSON.stringify(view.pendingConnector ?? view.connector ?? {}, null, 2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = async (fn: () => Promise<{ ok: boolean; error: string | null }>, okText: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) setError(r.error);
    else {
      setNotice(okText);
      router.refresh();
    }
  };
  const base = `/api/admin/delivery/partners/${view.code}`;
  const pendingMine = view.pendingBy === me;

  return (
    <div className="space-y-5" data-testid="partner-setup-editor">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">1. Status</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge tone={view.connector ? "success" : "warning"}>{view.connector ? `Live setup v${view.connectorVersion}` : "No live setup"}</Badge>
          {view.pendingConnector ? <Badge tone="info">Change waiting for approval</Badge> : null}
          <Badge tone={view.enabled ? "success" : "neutral"}>{view.enabled ? "Switched on" : "Switched off"}</Badge>
          <Badge tone="neutral">{view.environment === "PRODUCTION" ? "Production" : "Sandbox"}</Badge>
          <Badge tone="neutral">{view.kind === "COURIER" ? "Courier" : "Hyperlocal"}</Badge>
        </div>
        <p className="text-xs text-ink-600">
          {view.approvedAt ? `Approved ${ist(view.approvedAt)}.` : "Not approved yet."} {view.pendingConnector ? `Change saved ${ist(view.pendingAt)}${pendingMine ? " by you" : ""}.` : ""} Switch the partner on, set its priority and environment under Delivery providers &amp; API.
        </p>
        {view.pendingConnector ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || (requireSecondAdmin && pendingMine)} onClick={() => run(() => call(`${base}/connector/approve`, "POST"), "Approved: the new setup is live.")}>
              Approve and make live
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => call(`${base}/connector`, "DELETE"), "Change discarded.")}>
              Discard change
            </Button>
            {requireSecondAdmin && pendingMine ? <span className="text-xs text-ink-500">Another admin must approve your change.</span> : null}
          </div>
        ) : null}
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">2. API setup</h2>
        <p className="text-xs text-ink-600">
          Base URL, sign-in, and the calls for price, booking, tracking and cancelling, with the partner&apos;s status names. Placeholders like <code>{"{{drop.pincode}}"}</code> are filled per order; see
          docs/delivery-partner-hub-2026-11. Saving checks the setup and keeps it waiting for approval; nothing changes for orders until it is approved.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Load a ready-made setup">
            <select
              className={inputClass}
              defaultValue=""
              onChange={(e) => {
                const cfg = presetConfigs[e.target.value];
                if (cfg) setText(JSON.stringify(cfg, null, 2));
              }}
            >
              <option value="">—</option>
              {presets.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              try {
                setText(JSON.stringify(JSON.parse(text), null, 2));
                setError(null);
              } catch (e) {
                setError(`Not valid JSON: ${e instanceof Error ? e.message : "parse error"}`);
              }
            }}
          >
            Tidy
          </Button>
        </div>
        <textarea className={`${inputClass} h-96 font-mono text-xs`} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} aria-label="Partner API setup (JSON)" />
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            run(async () => {
              let parsed: unknown;
              try {
                parsed = JSON.parse(text);
              } catch (e) {
                return { ok: false, error: `Not valid JSON: ${e instanceof Error ? e.message : "parse error"}` };
              }
              return call(`${base}/connector`, "PUT", { connector: parsed });
            }, "Saved. Waiting for a second admin's approval.")
          }
        >
          Save for approval
        </Button>
      </section>

      <Credentials view={view} />

      <Coverage view={view} />

      <TestConsole code={view.code} />

      {view.custom ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">Remove</h2>
          <p className="text-xs text-ink-600">Only a switched-off partner that never booked a delivery can be removed.</p>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || view.enabled}
            onClick={async () => {
              if (!window.confirm(`Remove ${view.name}? Its setup and credentials are deleted.`)) return;
              const r = await call(base, "DELETE");
              if (!r.ok) setError(r.error);
              else router.push("/admin/delivery/partner-setup");
            }}
          >
            Remove partner
          </Button>
        </section>
      ) : null}
    </div>
  );
}

function Credentials({ view }: { view: SetupValue }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [secret, setSecret] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const fields = view.credentialFields;
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">3. Credentials and webhook</h2>
      <p className="text-xs text-ink-600">
        Stored encrypted; never shown again. Saving replaces all of them. {view.hasCredentials ? "Credentials are set." : "No credentials yet."} {view.hasWebhookSecret ? "Webhook secret is set." : "No webhook secret yet."}
      </p>
      {view.webhookUrl ? (
        <p className="text-sm">
          Webhook URL for the partner: <code className="break-all">{view.webhookUrl}</code>
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        {fields.map((f) => (
          <Field key={f.key} label={f.label}>
            <input className={inputClass} type={f.secret ? "password" : "text"} autoComplete="off" value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          </Field>
        ))}
        <Field label="Webhook secret / security token">
          <input className={inputClass} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      </div>
      {fields.length === 0 ? <p className="text-xs text-ink-500">The setup lists no credential fields (credentialFields).</p> : null}
      <Button
        size="sm"
        onClick={async () => {
          const missing = fields.filter((f) => !values[f.key]);
          const body: Record<string, unknown> = {};
          if (fields.length && missing.length === 0) body.credentials = Object.fromEntries(fields.map((f) => [f.key, values[f.key]]));
          else if (fields.length && missing.length < fields.length) return setMsg({ tone: "danger", text: `Fill in every credential (${missing.map((f) => f.label).join(", ")}).` });
          if (secret) body.webhookSecret = secret;
          if (Object.keys(body).length === 0) return setMsg({ tone: "danger", text: "Nothing to save." });
          const r = await call(`/api/admin/delivery/providers/${view.code}`, "PATCH", body);
          setMsg(r.ok ? { tone: "success", text: "Saved." } : { tone: "danger", text: r.error ?? "Failed." });
          if (r.ok) {
            setValues({});
            setSecret("");
            router.refresh();
          }
        }}
      >
        Save credentials
      </Button>
      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
    </section>
  );
}

function Coverage({ view }: { view: SetupValue }) {
  const router = useRouter();
  const c = view.coverage ?? {};
  const [v, setV] = useState({
    name: view.name,
    kind: view.kind,
    pins: (c.pincodePrefixes ?? []).join(", "),
    excluded: (c.excludedPincodePrefixes ?? []).join(", "),
    cod: c.codAllowed !== false,
    maxValue: c.maxOrderValuePaise != null ? String(c.maxOrderValuePaise / 100) : "",
    maxCod: c.maxCodValuePaise != null ? String(c.maxCodValuePaise / 100) : "",
    from: c.openFrom ?? "",
    to: c.openTo ?? "",
    days: c.days ?? [],
  });
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const list = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">4. Coverage (where and when it is offered)</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name">
          <input className={inputClass} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        <Field label="Kind">
          <select className={inputClass} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as "HYPERLOCAL" | "COURIER" })}>
            <option value="HYPERLOCAL">Rider in minutes (hyperlocal)</option>
            <option value="COURIER">Courier (PIN to PIN, days)</option>
          </select>
        </Field>
        <Field label="Max order value (₹, empty = any)">
          <input className={inputClass} type="number" min={0} value={v.maxValue} onChange={(e) => setV({ ...v, maxValue: e.target.value })} />
        </Field>
        <Field label="Serves PIN codes starting with (empty = all)">
          <input className={inputClass} value={v.pins} onChange={(e) => setV({ ...v, pins: e.target.value })} placeholder="411, 4120" />
        </Field>
        <Field label="Never these PIN codes / prefixes">
          <input className={inputClass} value={v.excluded} onChange={(e) => setV({ ...v, excluded: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.cod} onChange={(e) => setV({ ...v, cod: e.target.checked })} /> Carries cash on delivery
        </label>
        <Field label="Max cash-on-delivery order (₹, empty = any)">
          <input className={inputClass} type="number" min={0} value={v.maxCod} disabled={!v.cod} onChange={(e) => setV({ ...v, maxCod: e.target.value })} />
        </Field>
        <Field label="Works from (IST, HH:MM)">
          <input className={inputClass} value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} placeholder="08:00" />
        </Field>
        <Field label="Works until (IST, HH:MM)">
          <input className={inputClass} value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} placeholder="22:00" />
        </Field>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {DAYS.map((d, i) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" checked={v.days.includes(i)} onChange={(e) => setV({ ...v, days: e.target.checked ? [...v.days, i].sort() : v.days.filter((x) => x !== i) })} /> {d}
            </label>
          ))}
          <span className="text-xs text-ink-500">(none ticked = every day)</span>
        </div>
      </div>
      <Button
        size="sm"
        onClick={async () => {
          const r = await call(`/api/admin/delivery/partners/${view.code}`, "PATCH", {
            name: v.name,
            kind: v.kind,
            coverage: {
              pincodePrefixes: list(v.pins),
              excludedPincodePrefixes: list(v.excluded),
              codAllowed: v.cod,
              maxOrderValuePaise: v.maxValue ? Math.round(Number(v.maxValue) * 100) : null,
              maxCodValuePaise: v.maxCod ? Math.round(Number(v.maxCod) * 100) : null,
              openFrom: v.from || null,
              openTo: v.to || null,
              days: v.days,
            },
          });
          setMsg(r.ok ? { tone: "success", text: "Saved." } : { tone: "danger", text: r.error ?? "Failed." });
          if (r.ok) router.refresh();
        }}
      >
        Save coverage
      </Button>
      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
    </section>
  );
}

function TestConsole({ code }: { code: string }) {
  const [s, setS] = useState({ pickupPincode: "411001", dropPincode: "411038", weightKg: "0.5", cod: false, valueRupees: "500", ref: "" });
  const [out, setOut] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const test = async (operation: string) => {
    setBusy(true);
    const r = await call(`/api/admin/delivery/partners/${code}/test`, "POST", {
      operation,
      ref: s.ref || null,
      sample: { pickupPincode: s.pickupPincode, dropPincode: s.dropPincode, weightKg: Number(s.weightKg), cod: s.cod, valueRupees: Number(s.valueRupees) },
    });
    setBusy(false);
    setOut(JSON.stringify(r.ok ? r.data : { error: r.error }, null, 2));
  };
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">5. Test console</h2>
      <p className="text-xs text-ink-600">
        Tests the change waiting for approval if there is one, else the live setup, with the stored credentials. Sign in, price and track are real calls that change nothing. Booking and cancelling are only shown, never sent (at
        partners without a sandbox a test booking would be real).
      </p>
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="Pickup PIN">
          <input className={inputClass} value={s.pickupPincode} onChange={(e) => setS({ ...s, pickupPincode: e.target.value })} />
        </Field>
        <Field label="Drop PIN">
          <input className={inputClass} value={s.dropPincode} onChange={(e) => setS({ ...s, dropPincode: e.target.value })} />
        </Field>
        <Field label="Weight (kg)">
          <input className={inputClass} value={s.weightKg} onChange={(e) => setS({ ...s, weightKg: e.target.value })} />
        </Field>
        <Field label="Value (₹)">
          <input className={inputClass} value={s.valueRupees} onChange={(e) => setS({ ...s, valueRupees: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.cod} onChange={(e) => setS({ ...s, cod: e.target.checked })} /> COD
        </label>
        <Field label="Reference to track">
          <input className={inputClass} value={s.ref} onChange={(e) => setS({ ...s, ref: e.target.value })} placeholder="AWB / task id" />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          ["signin", "Sign in"],
          ["quote", "Get price"],
          ["track", "Track"],
          ["book_preview", "Show booking calls"],
          ["cancel_preview", "Show cancel call"],
        ].map(([op, label]) => (
          <Button key={op} size="sm" variant="secondary" disabled={busy} onClick={() => void test(op)}>
            {label}
          </Button>
        ))}
      </div>
      {out ? <pre className="max-h-96 overflow-auto rounded bg-cream-100 p-3 text-xs">{out}</pre> : null}
    </section>
  );
}
