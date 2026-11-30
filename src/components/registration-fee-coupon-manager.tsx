"use client";

/**
 * Registration-fee coupons (owner, 27 Oct 2026). ADMIN only. A code reduces the
 * one-time registration fee on Add my shop; GST is charged on what is left.
 * TRIAL (0242, owner 30-Nov-2026): nothing to pay now, a free trial of N days
 * from go-live, then the standard yearly fee as a renewal.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Money, inputClass } from "@/components/ui";

export interface RegistrationFeeCouponRow {
  id: string;
  code: string;
  description: string | null;
  discountType: "FLAT" | "PERCENT" | "TRIAL";
  flatPaise: number | null;
  percent: number | null;
  maxDiscountPaise: number | null;
  trialDays: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  usageLimit: number | null;
  perOwnerLimit: number | null;
  active: boolean;
  uses: number;
}

const rupees = (v: string) => (v.trim() === "" ? null : Math.round(Number(v) * 100));
const intOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
const date = (v: string) => (v ? new Date(`${v}T00:00:00+05:30`).toISOString() : null);

export function RegistrationFeeCouponManager({ rows }: { rows: RegistrationFeeCouponRow[] }) {
  const router = useRouter();
  const [form, setForm] = useState({
    code: "",
    description: "",
    discountType: "FLAT" as "FLAT" | "PERCENT" | "TRIAL",
    amount: "",
    maxDiscount: "",
    startsOn: "",
    expiresOn: "",
    usageLimit: "",
    perOwnerLimit: "1",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function send(url: string, method: string, body: unknown) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      setError(payload?.error?.message ?? "Could not save.");
      return false;
    }
    router.refresh();
    return true;
  }

  async function create() {
    const ok = await send("/api/admin/registration-fee-coupons", "POST", {
      code: form.code,
      description: form.description || null,
      discountType: form.discountType,
      flatPaise: form.discountType === "FLAT" ? rupees(form.amount) : null,
      percent: form.discountType === "PERCENT" ? intOrNull(form.amount) : null,
      maxDiscountPaise: form.discountType === "PERCENT" ? rupees(form.maxDiscount) : null,
      trialDays: form.discountType === "TRIAL" ? intOrNull(form.amount) : null,
      startsAt: date(form.startsOn),
      expiresAt: date(form.expiresOn),
      usageLimit: intOrNull(form.usageLimit),
      perOwnerLimit: intOrNull(form.perOwnerLimit),
    });
    if (ok) setForm((f) => ({ ...f, code: "", description: "", amount: "" }));
  }

  function toggle(row: RegistrationFeeCouponRow) {
    void send(`/api/admin/registration-fee-coupons/${row.id}`, "PUT", { ...row, active: !row.active });
  }

  return (
    <div className="space-y-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card className="space-y-3 p-4">
        <h3 className="font-semibold text-ink-900">New registration-fee coupon</h3>
        <p className="text-xs text-ink-500">
          Reduces the registration fee before GST. Shops already registered keep the fee they were charged. A free
          trial charges nothing now: the shop&apos;s registration runs for the trial days from go-live, then the standard
          yearly fee (Admin → Registration fee) is due as a renewal, with the usual reminders and grace.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Code">
            <input className={inputClass} value={form.code} onChange={set("code")} placeholder="LAUNCH50" />
          </Field>
          <Field label="Description (shown to the shop owner)">
            <input className={inputClass} value={form.description} onChange={set("description")} />
          </Field>
          <Field label="Type">
            <select className={inputClass} value={form.discountType} onChange={set("discountType")}>
              <option value="FLAT">Flat amount off (₹)</option>
              <option value="PERCENT">Percentage off (%)</option>
              <option value="TRIAL">Free trial (days)</option>
            </select>
          </Field>
          <Field label={form.discountType === "FLAT" ? "Amount off (₹)" : form.discountType === "TRIAL" ? "Free trial (days)" : "Percent off"} hint={form.discountType === "TRIAL" ? "Typically 30 or 60" : undefined}>
            <input className={inputClass} type="number" min={form.discountType === "TRIAL" ? 1 : 0} max={form.discountType === "TRIAL" ? 366 : undefined} value={form.amount} onChange={set("amount")} data-testid="coupon-amount" />
          </Field>
          {form.discountType === "TRIAL" ? (
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2" role="group" aria-label="Free days">
              {[30, 50, 60, 90].map((d) => (
                <Button key={d} type="button" size="sm" variant={form.amount === String(d) ? "primary" : "secondary"} onClick={() => setForm((f) => ({ ...f, amount: String(d) }))}>
                  {d} days
                </Button>
              ))}
              <p className="w-full text-xs text-ink-500">
                One free trial per shop owner and per business (PAN), whatever the code. After the trial the owner must pay
                the yearly fee online; unpaid after the grace days, the shop is suspended until it is paid.
              </p>
            </div>
          ) : null}
          {form.discountType === "PERCENT" ? (
            <Field label="Maximum discount (₹)" hint="Empty = no cap">
              <input className={inputClass} type="number" min={0} value={form.maxDiscount} onChange={set("maxDiscount")} />
            </Field>
          ) : null}
          <Field label="Starts on" hint="Empty = now">
            <input className={inputClass} type="date" value={form.startsOn} onChange={set("startsOn")} />
          </Field>
          <Field label="Expires on" hint="Empty = never; ends at the start of this day">
            <input className={inputClass} type="date" value={form.expiresOn} onChange={set("expiresOn")} />
          </Field>
          <Field label="Total uses" hint="Empty = unlimited">
            <input className={inputClass} type="number" min={1} value={form.usageLimit} onChange={set("usageLimit")} />
          </Field>
          <Field label="Uses per shop owner" hint="Empty = unlimited">
            <input className={inputClass} type="number" min={1} value={form.perOwnerLimit} onChange={set("perOwnerLimit")} />
          </Field>
        </div>
        <Button onClick={() => void create()} disabled={busy || !form.code || !form.amount}>
          Create coupon
        </Button>
      </Card>

      {rows.length === 0 ? (
        <EmptyState title="No registration-fee coupons yet." />
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid="registration-fee-coupon-row">
              <div>
                <p className="font-semibold text-ink-900">
                  {r.code} {r.active ? <Badge tone="success">active</Badge> : <Badge tone="neutral">off</Badge>}
                </p>
                <p className="text-sm text-ink-600">
                  {r.discountType === "TRIAL" ? (
                    <>Free trial for {r.trialDays} days, then the standard fee</>
                  ) : (
                    <>{r.discountType === "FLAT" ? <Money paise={r.flatPaise ?? 0} /> : `${r.percent}%`} off</>
                  )}
                  {r.maxDiscountPaise ? <> (up to <Money paise={r.maxDiscountPaise} />)</> : null}
                  {r.expiresAt ? ` · until ${new Date(r.expiresAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` : ""}
                </p>
                <p className="text-xs text-ink-500">
                  Used {r.uses}
                  {r.usageLimit ? ` of ${r.usageLimit}` : ""} · {r.perOwnerLimit ? `${r.perOwnerLimit} per owner` : "no per-owner limit"}
                </p>
              </div>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => toggle(r)}>
                {r.active ? "Switch off" : "Switch on"}
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
