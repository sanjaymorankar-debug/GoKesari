"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { PicoShipmentCard, fetchPicoOption, type PicoOption } from "@/components/pico-delivery";

import { Alert, Badge, Button } from "@/components/ui";
import { formatPaise } from "@/lib/money";
import {
  FULFILMENT_OPTION_HINTS,
  FULFILMENT_OPTION_KEYS,
  FULFILMENT_OPTION_LABELS,
  PICO_PARTNER_HINT,
  PICO_PARTNER_LABEL,
  type FulfilmentOptionKey,
  type SlotDay,
} from "@/lib/fulfilment-options";

/** docs/delivery-groups-2026-12: GET /api/orders/[id]/delivery-choices — what the shop receives or pays per option. */
export interface DeliveryChoices {
  customerFeePaise: number;
  actualCostPaise: number | null;
  walletBalancePaise: number;
  walletShort: boolean;
  choices: { option: "PICKUP" | "SHOP_DELIVERY" | "GOKESARI_DELIVERY"; label: string; shopReceivesPaise: number; shopPaysPaise: number; enabled: boolean; disabledReason: string | null }[];
}

/** What the shop's order card knows about an order's plan (services/fulfilment-options.ts ShopFulfilmentView). */
export interface PlannerPlan {
  option: FulfilmentOptionKey;
  optionLabel: string;
  whenLabel: string;
  slotKey: string;
  staff: { id: string; name: string; phoneE164: string } | null;
  staffLinkPath: string | null;
  outForDelivery: boolean;
  completed: boolean;
  locked: boolean;
  riderSearchFrom: string | null;
  /** Pickup: the customer's delivery fee given back (paise). */
  deliveryFeeRefundedPaise?: number | null;
  /** docs/pico-xpress-2026-11: booked with the Pico Xpress delivery partner. */
  partner?: "PICO" | null;
}

export interface PlannerStaff {
  id: string;
  name: string;
  phoneE164: string;
}

/**
 * Fulfilment options (docs/four-features-2026-10, feature 1) on the shop's
 * order card: choose pickup / own delivery / GoKesari partner and a time when
 * marking the order ready, change it until the order leaves, and hand it over
 * with the customer's code. The server re-checks everything.
 */
export function FulfilmentPlanner({
  orderId,
  status,
  plan,
  days,
  staff,
  hasAddress,
  addressPending = false,
  shopDelivers,
  cashOnDelivery,
  pickupRefundPaise = 0,
  waitingOnCustomer = false,
  onChanged,
}: {
  orderId: string;
  status: string;
  plan: PlannerPlan | null;
  days: SlotDay[];
  staff: PlannerStaff[];
  hasAddress: boolean;
  /** Onboarding v2 (QA D-166): paid delivery order waiting for the customer's location — delivery only, no pickup. */
  addressPending?: boolean;
  shopDelivers: boolean;
  cashOnDelivery: boolean;
  /** Choosing pickup gives the customer this delivery fee back (0: nothing to give back). */
  pickupRefundPaise?: number;
  /** A line waits for the customer's answer on a substitute: the order cannot be marked ready yet (the server refuses too). */
  waitingOnCustomer?: boolean;
  onChanged: () => void;
}) {
  const choosing = status === "PREPARING" && !plan;
  const changeable =
    plan != null &&
    !plan.completed &&
    !(plan.option === "SHOP_DELIVERY" && plan.outForDelivery) &&
    ["ACCEPTED", "PREPARING", "READY", "ASSIGNED"].includes(status);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [cash, setCash] = useState(false);
  // docs/delivery-groups-2026-12: amounts per option while the shop is choosing or changing (404 = an older order: none).
  const [choices, setChoices] = useState<DeliveryChoices | null>(null);
  const formOpen = choosing || editing;
  useEffect(() => {
    if (!formOpen) return;
    let live = true;
    fetch(`/api/orders/${orderId}/delivery-choices`)
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (live) setChoices(payload?.data ?? payload ?? null);
      })
      .catch(() => {
        if (live) setChoices(null);
      });
    return () => {
      live = false;
    };
  }, [formOpen, orderId]);

  async function post(url: string, body: unknown, fallback: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message ?? fallback);
      setEditing(false);
      setCode("");
      onChanged();
      // docs/pico-xpress-2026-11: the plan is saved; the delivery partner booking may still have been refused.
      if (payload?.pico?.booked === false) setError(`Plan saved, but the delivery partner was not booked: ${payload.pico.error}`);
      else if (payload?.pico?.booked) setNotice(`Booked with the gokesari.com delivery partner (AWB ${payload.pico.awbNumber}).`);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const handover = (body: Record<string, unknown>) =>
    post(`/api/orders/${orderId}/fulfilment-plan/handover`, body, "Could not update the order.");

  const showForm = choosing || editing;

  // docs/pico-xpress-2026-11: ask whether the gokesari.com delivery partner can take this order when the form opens.
  const [picoOption, setPicoOption] = useState<PicoOption | null>(null);
  useEffect(() => {
    if (!showForm || !shopDelivers || (!hasAddress && !addressPending)) return;
    let cancelled = false;
    void fetchPicoOption(orderId).then((o) => {
      if (!cancelled) setPicoOption(o);
    });
    return () => {
      cancelled = true;
    };
  }, [showForm, orderId, shopDelivers, hasAddress, addressPending]);

  return (
    <div className="mt-3 rounded-lg border border-cream-200 bg-cream-50 p-3 text-sm" data-testid="fulfilment-planner">
      {plan && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ink-800" data-testid="fulfilment-plan">
            <span className="font-medium">{plan.optionLabel}</span>
            {plan.staff ? ` · ${plan.staff.name}` : ""} · {plan.whenLabel}
          </p>
          <div className="flex flex-wrap gap-2">
            {plan.completed ? <Badge tone="success">handed over</Badge> : null}
            {plan.locked ? <Badge tone="danger">on hold — wrong codes</Badge> : null}
            {changeable ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
                Change
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {plan?.deliveryFeeRefundedPaise ? (
        <p className="mt-1 text-xs text-ink-600" data-testid="pickup-fee-refunded">
          The customer&apos;s {formatPaise(plan.deliveryFeeRefundedPaise)} delivery fee was given back for pickup.
        </p>
      ) : null}

      {plan?.partner === "PICO" && !editing ? <PicoShipmentCard orderId={orderId} onChanged={onChanged} /> : null}

      {plan?.option === "GOKESARI_PARTNER" && plan.riderSearchFrom && status === "READY" ? (
        <p className="mt-1 text-xs text-ink-600">
          The rider search starts at{" "}
          {new Date(plan.riderSearchFrom).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}
          {" "}— or press &quot;Find rider now&quot;.
        </p>
      ) : null}

      {addressPending ? (
        <p className="mt-1 text-xs font-medium text-kesari-800" data-testid="planner-address-pending">
          Waiting for the customer&apos;s delivery location. Pack the order and mark it ready — the delivery starts once the
          location is set.
        </p>
      ) : null}

      {showForm ? (
        <PlanForm
          choices={choices}
          initial={plan}
          days={days}
          staff={staff}
          hasAddress={hasAddress}
          addressPending={addressPending}
          shopDelivers={shopDelivers}
          pickupRefundPaise={plan?.deliveryFeeRefundedPaise ? 0 : pickupRefundPaise}
          picoOption={picoOption}
          busy={busy}
          submitBlocked={choosing && waitingOnCustomer}
          submitLabel={choosing ? "Packed — mark ready" : "Save the new plan"}
          onCancel={editing ? () => setEditing(false) : undefined}
          onSubmit={(input) =>
            void post(
              `/api/orders/${orderId}/fulfilment-plan`,
              { ...input, markReady: choosing },
              choosing ? "Could not mark the order ready." : "Could not save the plan.",
            )
          }
        />
      ) : null}

      {/* Handover */}
      {plan && !editing && !plan.completed && !plan.locked ? (
        <>
          {plan.option === "PICKUP" && status === "READY" ? (
            <CodeEntry
              label="Customer's pickup code"
              buttonLabel="Customer collected"
              code={code}
              setCode={setCode}
              cash={cash}
              setCash={setCash}
              cashOnDelivery={cashOnDelivery}
              busy={busy}
              onSubmit={() => void handover({ action: "pickup", code, cashCollected: cash })}
            />
          ) : null}
          {plan.option === "SHOP_DELIVERY" && plan.staffLinkPath ? (
            <StaffLink path={plan.staffLinkPath} staff={plan.staff} onCopied={() => setNotice("Delivery link copied.")} />
          ) : null}
          {plan.option === "SHOP_DELIVERY" && status === "READY" ? (
            <div className="mt-2">
              <Button size="sm" disabled={busy || addressPending} onClick={() => void handover({ action: "out_for_delivery" })}>
                Out for delivery{plan.staff ? ` with ${plan.staff.name}` : ""}
              </Button>
              <p className="mt-1 text-xs text-ink-500">The customer is emailed their delivery code when the order goes out.</p>
            </div>
          ) : null}
          {plan.option === "SHOP_DELIVERY" && status === "OUT_FOR_DELIVERY" ? (
            <CodeEntry
              label="Customer's delivery code"
              buttonLabel="Delivered"
              code={code}
              setCode={setCode}
              cash={cash}
              setCash={setCash}
              cashOnDelivery={cashOnDelivery}
              busy={busy}
              onSubmit={() => void handover({ action: "deliver", code, cashCollected: cash })}
            />
          ) : null}
        </>
      ) : null}
      {plan?.locked ? (
        <p className="mt-2 text-xs text-ink-600">Too many wrong codes: support will confirm the handover with the customer.</p>
      ) : null}

      {error ? (
        <div className="mt-2">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
      {notice ? <p className="mt-2 text-xs text-leaf-700">{notice}</p> : null}
    </div>
  );
}

function PlanForm({
  choices,
  initial,
  days,
  staff,
  hasAddress,
  addressPending,
  shopDelivers,
  pickupRefundPaise,
  picoOption,
  busy,
  submitBlocked,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  choices: DeliveryChoices | null;
  initial: PlannerPlan | null;
  days: SlotDay[];
  staff: PlannerStaff[];
  hasAddress: boolean;
  addressPending: boolean;
  shopDelivers: boolean;
  pickupRefundPaise: number;
  picoOption: PicoOption | null;
  busy: boolean;
  submitBlocked: boolean;
  submitLabel: string;
  onCancel?: () => void;
  onSubmit: (input: {
    option: FulfilmentOptionKey;
    slotKey: string;
    staffId: string | null;
    partner?: "PICO";
    ewayBillNo?: string | null;
    numBoxes?: number;
  }) => void;
}) {
  const unavailable = (option: FulfilmentOptionKey): string | null => {
    // QA D-166: the customer paid for delivery and is setting the location — the shop plans a delivery now
    // (it goes out once the location is set) and cannot turn the order into a pickup.
    if (option === "PICKUP") return addressPending ? "The customer chose delivery — not available." : null;
    if (!hasAddress && !addressPending) return "No delivery address on this order.";
    if (option === "SHOP_DELIVERY" && staff.length === 0) return "Add your delivery people first (My Shop → Delivery staff).";
    if (option === "GOKESARI_PARTNER" && !shopDelivers) return "Switch on delivery in your shop settings to use GoKesari partners.";
    if (option === "GOKESARI_PARTNER" && choices?.walletShort) return choices.choices.find((c) => c.option === "GOKESARI_DELIVERY")?.disabledReason ?? "Your wallet cannot cover the delivery share.";
    return null;
  };
  // The exact amounts, before the shop selects (orders placed under the delivery-fee rules only).
  const amountLine = (key: FulfilmentOptionKey): string | null => {
    if (!choices) return null;
    if (key === "SHOP_DELIVERY") return choices.choices.find((c) => c.option === "SHOP_DELIVERY")?.label ?? null;
    if (key === "GOKESARI_PARTNER") return choices.choices.find((c) => c.option === "GOKESARI_DELIVERY")?.label ?? null;
    return null;
  };
  const firstOption = FULFILMENT_OPTION_KEYS.find((o) => !unavailable(o)) ?? "PICKUP";
  type Choice = FulfilmentOptionKey | "PICO";
  const [option, setOption] = useState<Choice>(initial?.partner === "PICO" ? "PICO" : (initial?.option ?? firstOption));
  const [ewayBillNo, setEwayBillNo] = useState("");
  const [numBoxes, setNumBoxes] = useState(1);
  const pico = option === "PICO";
  const picoWhy = !picoOption ? null : picoOption.available || picoOption.booked ? null : (picoOption.reason ?? "Not available for this order.");
  // The current slot may have started already: it stays selectable while unchanged.
  const initialDay = initial ? initial.slotKey.split("@")[0] : days[0]?.date ?? "";
  const dayList = initial && !days.some((d) => d.date === initialDay)
    ? [{ date: initialDay, label: initialDay, slots: [] }, ...days]
    : days;
  const [date, setDate] = useState(initialDay);
  const daySlots = dayList.find((d) => d.date === date)?.slots ?? [];
  const slotOptions =
    initial && date === initialDay && !daySlots.some((s) => s.key === initial.slotKey)
      ? [{ key: initial.slotKey, start: "", end: "", label: `${initial.whenLabel.split(", ")[1] ?? initial.whenLabel} (current)` }, ...daySlots]
      : daySlots;
  const [slotKey, setSlotKey] = useState(initial?.slotKey ?? daySlots[0]?.key ?? "");
  const [staffId, setStaffId] = useState(initial?.staff?.id ?? staff[0]?.id ?? "");

  const selectClass = "w-full rounded-lg border border-cream-200 bg-white px-2 py-1.5 text-sm";

  return (
    <form
      className="mt-2 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (option === "PICO") {
          // The delivery partner is booked now: the current slot (the first offered, or the plan's own).
          const nowSlot = initial?.partner === "PICO" ? initial.slotKey : (days[0]?.slots[0]?.key ?? slotKey);
          onSubmit({ option: "GOKESARI_PARTNER", partner: "PICO", slotKey: nowSlot, staffId: null, ewayBillNo: ewayBillNo.trim() || null, numBoxes });
          return;
        }
        onSubmit({ option, slotKey, staffId: option === "SHOP_DELIVERY" ? staffId : null });
      }}
    >
      <fieldset>
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">How does it reach the customer?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {FULFILMENT_OPTION_KEYS.map((key) => {
            const why = unavailable(key);
            return (
              <label
                key={key}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${option === key ? "border-kesari-500 bg-white" : "border-cream-200 bg-white/60"} ${why ? "cursor-not-allowed opacity-60" : ""}`}
              >
                <input
                  type="radio"
                  name="fulfilment-option"
                  value={key}
                  checked={option === key}
                  disabled={Boolean(why)}
                  onChange={() => setOption(key)}
                  className="mt-0.5 accent-kesari-600"
                />
                <span>
                  <span className="block font-medium text-ink-900">{FULFILMENT_OPTION_LABELS[key]}</span>
                  <span className="block text-xs text-ink-500">{why ?? FULFILMENT_OPTION_HINTS[key]}</span>
                  {amountLine(key) ? (
                    <span className="mt-0.5 block text-xs font-semibold text-ink-800" data-testid={`amount-${key}`}>{amountLine(key)}</span>
                  ) : null}
                </span>
              </label>
            );
          })}
          {picoOption?.enabled ? (
            <label
              className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${pico ? "border-kesari-500 bg-white" : "border-cream-200 bg-white/60"} ${picoWhy ? "cursor-not-allowed opacity-60" : ""}`}
              data-testid="pico-option"
            >
              <input
                type="radio"
                name="fulfilment-option"
                value="PICO"
                checked={pico}
                disabled={Boolean(picoWhy)}
                onChange={() => setOption("PICO")}
                className="mt-0.5 accent-kesari-600"
              />
              <span>
                <span className="block font-medium text-ink-900">{PICO_PARTNER_LABEL}</span>
                <span className="block text-xs text-ink-500">{picoWhy ?? PICO_PARTNER_HINT}</span>
              </span>
            </label>
          ) : null}
        </div>
        {pico && picoOption ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-3" data-testid="pico-details">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-600">Boxes</span>
              <input
                type="number"
                min={1}
                max={picoOption.maxBoxes}
                value={numBoxes}
                onChange={(e) => setNumBoxes(Math.max(1, Math.min(picoOption.maxBoxes, Number(e.target.value) || 1)))}
                className="w-full rounded-lg border border-cream-200 bg-white px-2 py-1.5 text-sm"
                aria-label="Number of boxes"
              />
            </label>
            {picoOption.needsEwayBill ? (
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-xs font-medium text-ink-600">Part-A e-way bill number (goods over ₹50,000)</span>
                <input
                  inputMode="numeric"
                  maxLength={12}
                  value={ewayBillNo}
                  onChange={(e) => setEwayBillNo(e.target.value.replace(/\D/g, ""))}
                  className="w-full rounded-lg border border-cream-200 bg-white px-2 py-1.5 font-mono text-sm"
                  aria-label="E-way bill number"
                  required
                />
              </label>
            ) : null}
            <p className="text-xs text-ink-600 sm:col-span-3">
              Booked now; a rider comes to your shop. {picoOption.paymentType === "COD" ? "The rider collects the cash from the customer." : "Paid order: the rider collects nothing."}
            </p>
          </div>
        ) : null}
        {option === "PICKUP" && pickupRefundPaise > 0 ? (
          <p className="mt-1 text-xs text-ink-600" data-testid="pickup-fee-hint">
            With pickup, the customer&apos;s {formatPaise(pickupRefundPaise)} delivery fee goes back to them.
          </p>
        ) : null}
      </fieldset>

      <div className={`grid gap-2 sm:grid-cols-3 ${pico ? "hidden" : ""}`}>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-600">{option === "PICKUP" ? "Pickup date" : "Delivery date"}</span>
          <select
            className={selectClass}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              const next = dayList.find((d) => d.date === e.target.value)?.slots[0]?.key ?? "";
              setSlotKey(next);
            }}
            aria-label="Date"
          >
            {dayList.map((d) => (
              <option key={d.date} value={d.date}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-600">Time slot</span>
          <select className={selectClass} value={slotKey} onChange={(e) => setSlotKey(e.target.value)} aria-label="Time slot">
            {slotOptions.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {option === "SHOP_DELIVERY" ? (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-600">Delivery person</span>
            <select className={selectClass} value={staffId} onChange={(e) => setStaffId(e.target.value)} aria-label="Delivery person">
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.phoneE164.replace(/^\+91/, "")})
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="submit"
          disabled={busy || submitBlocked || (!pico && !slotKey) || (option === "SHOP_DELIVERY" && !staffId) || (pico && (Boolean(picoWhy) || (picoOption?.needsEwayBill === true && ewayBillNo.length !== 12)))}
        >
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function CodeEntry({
  label,
  buttonLabel,
  code,
  setCode,
  cash,
  setCash,
  cashOnDelivery,
  busy,
  onSubmit,
}: {
  label: string;
  buttonLabel: string;
  code: string;
  setCode: (v: string) => void;
  cash: boolean;
  setCash: (v: boolean) => void;
  cashOnDelivery: boolean;
  busy: boolean;
  onSubmit: () => void;
}) {
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-600">{label}</span>
        <input
          className="w-28 rounded-lg border border-cream-200 bg-white px-3 py-1.5 font-mono text-base tracking-widest"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={4}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          aria-label={label}
        />
      </label>
      {cashOnDelivery ? (
        <label className="flex items-center gap-1 pb-2 text-xs text-ink-700">
          <input type="checkbox" checked={cash} onChange={(e) => setCash(e.target.checked)} className="accent-kesari-600" />
          Cash collected
        </label>
      ) : null}
      <Button size="sm" type="submit" disabled={busy || code.length !== 4 || (cashOnDelivery && !cash)}>
        {buttonLabel}
      </Button>
    </form>
  );
}

function StaffLink({
  path,
  staff,
  onCopied,
}: {
  path: string;
  staff: PlannerPlan["staff"];
  onCopied: () => void;
}) {
  // The absolute link needs the browser's origin; the server renders without it.
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const url = `${origin}${path}`;
  const whatsapp = staff
    ? `https://wa.me/${staff.phoneE164.replace(/^\+/, "")}?text=${encodeURIComponent(`GoKesari delivery: ${url}`)}`
    : null;
  return (
    <div className="mt-2 rounded-lg bg-white px-3 py-2 text-xs text-ink-700" data-testid="staff-link">
      <p>
        Delivery link for {staff?.name ?? "your delivery person"} — they open it on their phone to see the address and
        enter the customer&apos;s code. Anyone with the link can do this, so share it only with them.
      </p>
      <div className="mt-1 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(onCopied).catch(() => undefined);
          }}
        >
          Copy link
        </Button>
        {whatsapp ? (
          <a href={whatsapp} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg border border-cream-200 px-2.5 py-1.5 font-medium text-leaf-700 hover:bg-cream-100">
            Send on WhatsApp
          </a>
        ) : null}
        <a href={path} target="_blank" rel="noreferrer" className="inline-flex items-center px-1 py-1.5 font-medium text-kesari-700 hover:underline">
          Open
        </a>
      </div>
    </div>
  );
}
