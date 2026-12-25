"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Alert, Badge, Button, Card, Money, StatusBadge } from "@/components/ui";
import { ReturnDeliveryFeeButton } from "@/components/return-delivery-fee-button";
import { MoneySplit, ShopOrderManager, type ShopFulfilmentSettings, type ShopOrderRow, type SubstituteOption } from "@/components/shop-order-manager";
import { boardActionFor, type BoardAction, type BoardActionKey, type BoardStateKey } from "@/lib/board/order-board";
import { errorText } from "@/lib/board/error-text";
import { L, tr, type Lang, type Text } from "@/lib/board/i18n";
import { formatScheduledSlot } from "@/lib/scheduled-slots";

/**
 * Shop order board (docs/shop-order-board-2026-12, flag shop_order_board_enabled): one card per order
 * with the facts a shop needs at a glance and ONE big button for the next step. Every button calls the
 * existing order APIs, so the server's permission and status checks are unchanged. "More actions" opens
 * the full order panel (reject, substitutes, delivery options, planner, failed deliveries).
 */

const T = {
  // Owner 23-Dec-2026: the shop sees what the customer paid for products and delivery (not GoKesari's ₹5 platform fee).
  moneySplit: L("Products {items} · delivery collected {delivery}", "सामान {items} · डिलीवरी शुल्क लिया {delivery}", "माल {items} · डिलिव्हरी शुल्क घेतले {delivery}"),
  accept: L("Accept order", "ऑर्डर स्वीकारें", "ऑर्डर स्वीकारा"),
  startPreparing: L("Start preparing", "तैयारी शुरू करें", "तयारी सुरू करा"),
  markReady: L("Ready", "तैयार है", "तयार आहे"),
  foodReady: L("Food is ready", "खाना तैयार है", "जेवण तयार आहे"),
  findRider: L("Find rider", "राइडर खोजें", "रायडर शोधा"),
  dispatched: L("Dispatched", "भेज दिया", "पाठवली"),
  delivered: L("Delivered", "डिलीवर हुआ", "पोहोचली"),
  sWaitingCustomer: L("Waiting for customer", "ग्राहक का इंतज़ार", "ग्राहकाची वाट"),
  sChoosePlan: L("Choose how it goes out", "भेजने का तरीका चुनें", "पाठवण्याची पद्धत निवडा"),
  sFindingRider: L("Finding a rider…", "राइडर खोज रहे हैं…", "रायडर शोधत आहोत…"),
  sRiderComing: L("Rider is coming", "राइडर आ रहा है", "रायडर येत आहे"),
  sWithRider: L("Out with rider", "राइडर के पास है", "रायडरकडे आहे"),
  sChooseDelivery: L("Open delivery steps", "डिलीवरी के कदम खोलें", "डिलिव्हरीच्या पायऱ्या उघडा"),
  sNeedsAttention: L("Needs your action", "आपकी कार्रवाई चाहिए", "तुमची कृती हवी"),
  sDelivered: L("Delivered ✓", "डिलीवर हुआ ✓", "पोहोचली ✓"),
  sCancelled: L("Cancelled", "रद्द", "रद्द"),
  sRefunded: L("Refunded", "रिफंड हुआ", "परतावा दिला"),
  sClosed: L("Closed", "बंद", "बंद"),
  printInvoice: L("View / print invoice", "इनवॉइस देखें / प्रिंट करें", "इनव्हॉइस पहा / प्रिंट करा"),
  printOrder: L("Print order", "ऑर्डर प्रिंट करें", "ऑर्डर प्रिंट करा"),
  homeDelivery: L("Home delivery", "होम डिलीवरी", "होम डिलिव्हरी"),
  pickup: L("Pickup from shop", "दुकान से पिकअप", "दुकानातून पिकअप"),
  online: L("ONLINE", "ऑनलाइन", "ऑनलाइन"),
  cod: L("COD", "COD", "COD"),
  cashCollected: L("cash collected", "नकद मिल गया", "रोख मिळाली"),
  otp: L("Pickup OTP", "पिकअप OTP", "पिकअप OTP"),
  otpHint: L("Tell this code to the rider at handover", "सौंपते समय राइडर को यह कोड बताएँ", "देताना रायडरला हा कोड सांगा"),
  rider: L("Rider", "राइडर", "रायडर"),
  call: L("Call rider", "राइडर को कॉल करें", "रायडरला कॉल करा"),
  callCustomer: L("Call customer", "ग्राहक को कॉल करें", "ग्राहकाला कॉल करा"),
  track: L("Track", "ट्रैक करें", "ट्रॅक करा"),
  instructions: L("Order instructions", "ऑर्डर निर्देश", "ऑर्डर सूचना"),
  more: L("More actions", "और विकल्प", "आणखी पर्याय"),
  less: L("Hide actions", "विकल्प छिपाएँ", "पर्याय लपवा"),
  error: L("Could not update the order.", "ऑर्डर अपडेट नहीं हो सका।", "ऑर्डर अपडेट करता आली नाही."),
  errRider: L("No delivery partner is available right now.", "अभी कोई डिलीवरी पार्टनर उपलब्ध नहीं है।", "सध्या कोणताही डिलिव्हरी पार्टनर उपलब्ध नाही."),
  rOffered: L("offer sent", "ऑफ़र भेजा", "ऑफर पाठवली"),
  rAccepted: L("assigned", "असाइन", "नेमला"),
  rPicked: L("picked up", "उठा लिया", "उचलली"),
  rDelivered: L("delivered", "डिलीवर", "पोहोचवली"),
  rFailed: L("failed", "असफल", "अयशस्वी"),
} as const satisfies Record<string, Text>;

const ACTION_LABEL: Record<BoardActionKey, Text> = {
  accept: T.accept,
  startPreparing: T.startPreparing,
  markReady: T.markReady,
  findRider: T.findRider,
  dispatched: T.dispatched,
  delivered: T.delivered,
};

const STATE_LABEL: Record<BoardStateKey, Text> = {
  waitingCustomer: T.sWaitingCustomer,
  choosePlan: T.sChoosePlan,
  findingRider: T.sFindingRider,
  riderComing: T.sRiderComing,
  withRider: T.sWithRider,
  chooseDelivery: T.sChooseDelivery,
  needsAttention: T.sNeedsAttention,
  delivered: T.sDelivered,
  cancelled: T.sCancelled,
  refunded: T.sRefunded,
  closed: T.sClosed,
};

const RIDER_STATUS: Record<string, Text> = {
  OFFERED: T.rOffered,
  ACCEPTED: T.rAccepted,
  PICKED_UP: T.rPicked,
  DELIVERED: T.rDelivered,
  FAILED: T.rFailed,
};

export interface BoardCardRow extends ShopOrderRow {
  customerFirstName: string;
  customerArea: string | null;
  /** +91… while the order is open (owner 02-Dec-2026: the shop may call the customer); null otherwise. */
  customerPhone?: string | null;
  /** The rider's / courier's delivery instructions from the address (shown with the customer's note). */
  deliveryInstructions?: string | null;
  /** A delivery partner (courier) booking: Shadowfax, Pico… as the customer's tracking shows it. */
  courier?: { providerName: string; statusLabel: string; riderName: string | null; riderPhoneMasked: string | null; trackingUrl: string | null; finished: boolean } | null;
}

export function ShopOrderBoard({
  orders,
  deliveryAvailable,
  substitutes = [],
  fulfilment = null,
  isFood = false,
  lang = "en",
}: {
  orders: BoardCardRow[];
  deliveryAvailable: boolean;
  substitutes?: SubstituteOption[];
  fulfilment?: ShopFulfilmentSettings | null;
  /** Food shops read "Food is ready" on the Ready button. */
  isFood?: boolean;
  lang?: Lang;
}) {
  const router = useRouter();
  // New orders and rider updates arrive without a tap: refresh every 30 s while the page is on screen.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [router]);

  return (
    <div className="space-y-3" data-testid="order-board">
      {orders.map((order) => (
        <BoardCard
          key={order.id}
          order={order}
          deliveryAvailable={deliveryAvailable}
          substitutes={substitutes}
          fulfilment={fulfilment}
          isFood={isFood}
          lang={lang}
          onChanged={() => router.refresh()}
        />
      ))}
    </div>
  );
}

function BoardCard({
  order,
  deliveryAvailable,
  substitutes,
  fulfilment,
  isFood,
  lang,
  onChanged,
}: {
  order: BoardCardRow;
  deliveryAvailable: boolean;
  substitutes: SubstituteOption[];
  fulfilment: ShopFulfilmentSettings | null;
  isFood: boolean;
  lang: Lang;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [showNotes, setShowNotes] = useState(false);

  const plan = order.fulfilmentPlan ?? null;
  const action: BoardAction = boardActionFor({
    status: order.status,
    deliveryAvailable,
    plannerEnabled: Boolean(fulfilment?.enabled),
    planOption: plan?.option ?? null,
    packFromAccepted: Boolean(order.packFromAccepted),
    waitingOnCustomer: order.items.some((i) => i.fulfilmentStatus === "SUBSTITUTION_PROPOSED"),
    riderStatus: order.deliveryStatus,
    riderSearchState: order.riderSearch?.state ?? null,
    courierLive: Boolean(order.courier && !order.courier.finished),
  });

  async function run(a: BoardAction) {
    if (a.kind === "details") {
      setOpen(true);
      return;
    }
    if (a.kind === "state") return;
    setBusy(true);
    setError(null);
    const [url, method, body, fallback] =
      a.kind === "fulfil"
        ? [`/api/orders/${order.id}/fulfilment`, "POST", a.body, tr(T.error, lang)]
        : a.kind === "status"
          ? [`/api/orders/${order.id}/status`, "PATCH", { status: a.to }, tr(T.error, lang)]
          : [`/api/orders/${order.id}/assign`, "POST", {}, tr(T.errRider, lang)];
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setError(errorText(payload?.error?.message ?? fallback, lang, payload?.error?.code));
        return;
      }
      onChanged();
    } catch {
      setError(fallback);
    } finally {
      setBusy(false);
    }
  }

  const label =
    action.kind === "state" || action.kind === "details"
      ? tr(STATE_LABEL[action.key], lang)
      : action.key === "markReady" && isFood
        ? tr(T.foodReady, lang)
        : tr(ACTION_LABEL[action.key], lang);
  const tone =
    action.kind === "state"
      ? action.key === "delivered"
        ? "bg-emerald-600 text-white"
        : action.key === "cancelled" || action.key === "refunded" || action.key === "closed"
          ? "bg-cream-200 text-ink-700"
          : "bg-sky-600 text-white"
      : action.kind === "details"
        ? "bg-amber-500 text-ink-900"
        : "bg-kesari-700 text-white hover:bg-kesari-800";

  const pickup = plan?.option === "PICKUP" || order.hasAddress === false;
  const partner = order.deliveryPartner?.partner ?? null;
  const riderPhone = partner?.mobile ?? null;
  const placed = new Date(order.createdAt);
  const notes = [order.notes, order.deliveryInstructions].filter((n): n is string => Boolean(n && n.trim()));

  return (
    <Card className="overflow-hidden p-0" data-testid="board-order" data-status={order.status}>
      <div className="flex items-start justify-between gap-3 bg-kesari-50 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-bold text-ink-900" data-testid="board-order-number">
            #{order.orderNumber}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={order.status} />
            <Badge tone="info">{pickup ? tr(T.pickup, lang) : tr(T.homeDelivery, lang)}</Badge>
            {order.scheduledSlot ? <Badge tone="warning">{formatScheduledSlot(order.scheduledSlot.start, order.scheduledSlot.end)}</Badge> : null}
          </div>
        </div>
        <div className="shrink-0 text-right text-sm tabular-nums text-ink-700">
          <p className="font-semibold">{placed.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })}</p>
          <p className="text-xs text-ink-500">{placed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
        </div>
      </div>

      <div className="space-y-2 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold text-ink-900" data-testid="board-customer">{order.customerFirstName}</p>
            {order.customerArea ? <p className="text-sm text-ink-500">{order.customerArea}</p> : null}
            {order.customerPhone ? (
              <a href={`tel:${order.customerPhone}`} className="text-sm font-medium text-kesari-700 hover:underline" data-testid="board-customer-phone">
                {order.customerPhone.replace(/^\+91/, "+91 ")}
              </a>
            ) : null}
          </div>
          <div className="shrink-0 text-right">
            <p className="text-lg font-bold text-ink-900">
              <Money paise={order.totalPaise} />
            </p>
            {order.subtotalPaise != null && (order.deliveryFeePaise ?? 0) > 0 ? (
              <p className="text-xs text-ink-500" data-testid="board-money-split">
                <MoneySplit text={tr(T.moneySplit, lang)} items={order.subtotalPaise} delivery={order.deliveryFeePaise ?? 0} />
              </p>
            ) : null}
            <p className="text-xs font-semibold tracking-wide text-ink-500" data-testid="board-payment">
              {order.paymentMethod === "COD" ? `${tr(T.cod, lang)}${order.cashCollected ? ` · ${tr(T.cashCollected, lang)}` : ""}` : tr(T.online, lang)}
            </p>
          </div>
        </div>
        <ReturnDeliveryFeeButton orderId={order.id} view={order.deliveryFeeReturn} lang={lang} onChanged={onChanged} />

        {/* Owner 25-Dec-2026: every order can be printed, and printed again later, whatever its status. */}
        {order.packingSlipUrl ? (
          <a
            href={order.packingSlipUrl}
            className="mr-2 inline-block rounded-lg border border-kesari-700 px-3 py-1.5 text-sm font-semibold text-kesari-700 hover:bg-kesari-50"
            data-testid="board-print-order"
          >
            🖨 {tr(T.printOrder, lang)}
          </a>
        ) : null}
        {order.invoiceUrl ? (
          <a
            href={order.invoiceUrl}
            className="inline-block rounded-lg border border-kesari-700 px-3 py-1.5 text-sm font-semibold text-kesari-700 hover:bg-kesari-50"
            data-testid="board-invoice"
          >
            🖨 {tr(T.printInvoice, lang)}
          </a>
        ) : null}

        {order.pickupCode && order.status === "ASSIGNED" ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-ink-900 px-3 py-2 text-white" data-testid="board-otp">
            <span className="text-xs">{tr(T.otpHint, lang)}</span>
            <span className="font-mono text-lg font-bold tracking-widest">
              {tr(T.otp, lang)}: {order.pickupCode}
            </span>
          </div>
        ) : null}

        {order.deliveryPartner || order.courier ? (
          <div className="flex items-start justify-between gap-3 text-sm" data-testid="board-rider">
            <p>
              <span className="text-ink-500">{tr(T.rider, lang)}: </span>
              <span className="font-semibold uppercase text-sky-700">
                {order.courier && !order.deliveryPartner
                  ? order.courier.statusLabel
                  : order.deliveryStatus && RIDER_STATUS[order.deliveryStatus]
                    ? tr(RIDER_STATUS[order.deliveryStatus], lang)
                    : (order.deliveryStatus ?? "")}
              </span>
            </p>
            <div className="text-right">
              <p className="font-semibold text-ink-900">
                {order.deliveryPartner ? order.deliveryPartner.label : (order.courier?.riderName ?? order.courier?.providerName)}
              </p>
              {riderPhone ? (
                <a href={`tel:+91${riderPhone}`} className="font-medium text-kesari-700 hover:underline">
                  {riderPhone}
                </a>
              ) : order.courier?.riderPhoneMasked ? (
                <p className="text-xs text-ink-500">{order.courier.riderPhoneMasked}</p>
              ) : null}
              {order.courier?.trackingUrl ? (
                <a href={order.courier.trackingUrl} target="_blank" rel="noreferrer" className="block text-xs font-medium text-kesari-700 hover:underline">
                  {tr(T.track, lang)} · {order.courier.providerName}
                </a>
              ) : null}
            </div>
          </div>
        ) : null}

        {notes.length > 0 ? (
          <div>
            <button type="button" className="text-sm font-medium text-red-700 underline" onClick={() => setShowNotes((v) => !v)} aria-expanded={showNotes}>
              {tr(T.instructions, lang)}
            </button>
            {showNotes ? (
              <div className="mt-1 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-ink-800" data-testid="board-notes">
                {notes.map((n, i) => (
                  <p key={i}>{n}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>

      {/* Phone: the big button across the card, call and More actions under it; wider screens: one row. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-cream-100 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {order.customerPhone ? (
            <a
              href={`tel:${order.customerPhone}`}
              className="flex h-11 items-center gap-1 whitespace-nowrap rounded-xl border border-[var(--gk-line)] px-3 text-sm font-semibold text-ink-900"
              data-testid="board-call-customer"
            >
              <span aria-hidden>📞</span> {tr(T.callCustomer, lang)}
            </a>
          ) : null}
          {riderPhone ? (
            <a
              href={`tel:+91${riderPhone}`}
              aria-label={tr(T.call, lang)}
              title={tr(T.call, lang)}
              className="flex h-11 items-center gap-1 whitespace-nowrap rounded-xl border border-[var(--gk-line)] px-3 text-sm font-semibold text-ink-900"
              data-testid="board-call"
            >
              <span aria-hidden>🛵</span> {tr(T.rider, lang)}
            </a>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="board-more">
            {open ? tr(T.less, lang) : tr(T.more, lang)}
          </Button>
        </div>
        <button
          type="button"
          disabled={busy || action.kind === "state"}
          onClick={() => run(action)}
          className={`order-first h-12 w-full rounded-xl px-5 text-base font-bold sm:order-none sm:ml-auto sm:h-11 sm:w-auto sm:min-w-[9rem] sm:text-sm disabled:cursor-default ${tone} ${busy ? "opacity-60" : ""}`}
          data-testid="board-action"
          data-action={action.kind === "state" || action.kind === "details" ? `state:${action.key}` : action.key}
        >
          {label}
        </button>
      </div>

      {open ? (
        <div className="border-t border-cream-100 bg-cream-50 p-2" data-testid="board-details">
          <ShopOrderManager orders={[order]} deliveryAvailable={deliveryAvailable} substitutes={substitutes} fulfilment={fulfilment} lang={lang} />
        </div>
      ) : null}
    </Card>
  );
}
