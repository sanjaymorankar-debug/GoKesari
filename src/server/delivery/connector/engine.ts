/**
 * The universal delivery-partner connector (docs/delivery-partner-hub-2026-11): one adapter that runs any
 * partner from its approved setup (./config.ts). Adding a partner = entering its setup in Admin; no code.
 *
 * Safety:
 *  - https only and the host must resolve to public addresses (no calls into GoKesari's own network);
 *  - credentials are read from the encrypted store, sent only to the partner, never logged or returned;
 *  - a reply's error text is trimmed and never echoes our request;
 *  - multi-step bookings are not repeated after a timeout unless the setup says the partner ignores repeats;
 *  - an unknown partner status is reported, never guessed.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { BookingStatus } from "@/server/db/hdms-schema";
import { assertPublicUrl } from "@/server/integrations/net";

import {
  ProviderError,
  type BookRequest,
  type BookResult,
  type DeliveryProviderAdapter,
  type ProviderContext,
  type ProviderEvent,
  type QuoteRequest,
  type QuoteResult,
  type ServiceQuote,
  type TrackResult,
} from "../providers/types";
import { makeTraceEntry, type TraceEntry } from "../providers/trace";
import type { ConnectorConfig, RequestSpec } from "./config";
import { etaToMinutes, feeToPaise, getPath, istStamp, mapStatus, parseTime, phone10, render, renderText, toNumber, type Context } from "./template";

/* ------------------------------------------------------------------ context */

function party(p: QuoteRequest["pickup"]) {
  return {
    name: p.name,
    phone: p.phone,
    phone10: phone10(p.phone),
    /** 91 + the 10-digit number ("919876543210"): country code without "+", as Borzo wants it. */
    phone91: phone10(p.phone).length === 10 ? `91${phone10(p.phone)}` : phone10(p.phone),
    address: p.address,
    /** The address cut to 255 characters, for partners with that limit (Shadowfax Hyperlocal). */
    address255: p.address.slice(0, 255),
    pincode: p.pincode ?? "",
    city: p.city ?? "",
    state: p.state ?? "",
    email: p.email ?? "",
    lat: p.point.lat,
    lng: p.point.lng,
    /** The coordinates as text, for partners that take them as JSON strings (Borzo). */
    latText: String(p.point.lat),
    lngText: String(p.point.lng),
  };
}

/** Everything a template may read for one call. */
export function buildContext(
  config: ConnectorConfig,
  credentials: Record<string, unknown>,
  req: QuoteRequest | BookRequest | null,
  extra: Context = {},
): Context {
  const ctx: Context = { const: config.constants, credentials, now: new Date().toISOString(), ...extra };
  if (req) {
    const s = req.shipment;
    const book = req as BookRequest;
    const attempt = book.attempt ?? 1;
    const weightKg = Math.max(0.05, s.weightGrams / 1000);
    ctx.order = {
      number: s.orderNumber,
      /** Our order number; "-2", "-3"… after a cancel, so the partner sees a new order id. */
      reference: attempt > 1 ? `${s.orderNumber}-${attempt}` : s.orderNumber,
      attempt,
      valuePaise: s.orderValuePaise,
      valueRupees: Math.round(s.orderValuePaise) / 100,
      codPaise: s.codPaise,
      codRupees: Math.round(s.codPaise) / 100,
      /** Cash to collect as text with two decimals ("270.00"), for partners that take money as strings (Borzo). */
      codRupeesText: (Math.round(s.codPaise) / 100).toFixed(2),
      isCod: s.codPaise > 0,
      cod: s.codPaise > 0 ? 1 : 0,
      paymentMethod: s.codPaise > 0 ? "COD" : "Prepaid",
      /** Lower-case form some partners require ("cod" / "prepaid", e.g. Shadowfax). */
      paymentMode: s.codPaise > 0 ? "cod" : "prepaid",
      /** "true" = prepaid, "false" = cash on delivery, as text (Shadowfax Hyperlocal's `paid`). */
      paidText: s.codPaise > 0 ? "false" : "true",
      weightGrams: s.weightGrams,
      weightKg: Math.round(weightKg * 1000) / 1000,
      /** Weight rounded up to whole kilograms (at least 1), for partners that take an integer (Borzo). */
      weightKgWhole: Math.max(1, Math.ceil(weightKg)),
      itemCount: s.itemCount,
      /** Parcel kind (Electronics, Clothes, Medicines, Food, Documents, Groceries, Others). */
      category: s.parcelCategory || "Others",
      fragile: s.fragile,
      refrigeration: s.requiresRefrigeration,
      distanceKm: Math.round(req.distanceM / 100) / 10,
      date: istStamp(new Date()),
    };
    ctx.items = (s.items ?? []).map((i) => ({
      name: i.name,
      sku: i.sku ?? i.name.slice(0, 40),
      units: i.units,
      pricePaise: i.pricePaise,
      priceRupees: Math.round(i.pricePaise) / 100,
      hsn: i.hsn ?? "",
      reason: i.reason ?? "",
    }));
    const pickup: Record<string, unknown> = { ...party(req.pickup), shopId: book.shopId ?? "", shopCode: book.shopCode ?? "" };
    pickup.locationName =
      book.pickupLocationName ?? (config.operations.registerPickup ? renderText(config.operations.registerPickup.nameTemplate, { ...ctx, pickup }) : "");
    ctx.pickup = pickup;
    ctx.drop = party(req.drop);
    ctx.service = { id: book.serviceId ?? "", name: book.serviceName ?? "" };
  }
  return ctx;
}

/* --------------------------------------------------------------------- http */

const tokens = new Map<string, { token: string; expiresAt: number }>();
const checkedHosts = new Map<string, number>();

/** Test hook: forget signed-in tokens and checked hosts. */
export function resetConnectorCaches(): void {
  tokens.clear();
  checkedHosts.clear();
}

/** Test hooks (database tests): replace the network for every connector partner. Never set in the app. */
const testHooks: { fetchFn?: typeof fetch; checkUrl?: (url: string) => Promise<void> } = {};
export function setConnectorTestHooks(hooks: { fetchFn?: typeof fetch; checkUrl?: (url: string) => Promise<void> } | null): void {
  if (process.env.NODE_ENV !== "test") throw new Error("Connector test hooks are for tests only.");
  testHooks.fetchFn = hooks?.fetchFn;
  testHooks.checkUrl = hooks?.checkUrl;
}

export interface ConnectorRuntime {
  code: string;
  version: number;
  config: ConnectorConfig;
  credentials: Record<string, unknown>;
  timeoutMs: number;
  /** Replaced in tests. */
  fetchFn?: typeof fetch;
  /** Replaced in tests (DNS check of the partner's host). */
  checkUrl?: (url: string) => Promise<void>;
  /** Receives one redacted record per HTTP exchange (delivery_api_logs.trace). */
  trace?: (entry: TraceEntry) => void;
}

export interface BuiltRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** Fills one call (no auth headers). Exported for the test console's "show the request". */
export function buildRequest(config: ConnectorConfig, spec: RequestSpec, ctx: Context): BuiltRequest {
  const base = config.baseUrl.replace(/\/+$/, "");
  const rel = String(render(spec.path, ctx));
  const url = new URL(rel.startsWith("http") ? rel : `${base}/${rel.replace(/^\/+/, "")}`);
  if (url.origin !== new URL(base).origin) throw new ProviderError("A call may only go to the partner's base URL.", "REJECTED", false);
  for (const [k, v] of Object.entries(spec.query ?? {})) {
    const value = render(v, ctx);
    if (value !== "" && value != null) url.searchParams.set(k, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  for (const [k, v] of Object.entries(spec.headers ?? {})) headers[k] = String(render(v, ctx));
  let body: string | undefined;
  if (spec.body !== undefined && spec.method !== "GET") {
    const value = render(spec.body, ctx);
    if (spec.bodyType === "FORM") {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(Object.entries((value ?? {}) as Record<string, unknown>).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v ?? "")])).toString();
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(value);
    }
  }
  return { method: spec.method, url: url.toString(), headers, body };
}

function partnerMessage(json: unknown, text: string): string {
  const pick = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" ? JSON.stringify(v) : "");
  const m =
    pick(getPath(json, "message")) ||
    pick(getPath(json, "error.message")) ||
    pick(getPath(json, "error")) ||
    pick(getPath(json, "errors")) ||
    text;
  return m.replace(/\s+/g, " ").trim().slice(0, 240);
}

async function authHeaders(rt: ConnectorRuntime, ctx: Context): Promise<Record<string, string>> {
  const a = rt.config.auth;
  const cred = (key: string) => {
    const v = rt.credentials[key];
    if (typeof v !== "string" || !v) throw new ProviderError(`Credential "${key}" is not set (Admin → Delivery → Partners).`, "NOT_CONFIGURED", false);
    return v;
  };
  switch (a.type) {
    case "NONE":
      return {};
    case "API_KEY":
      return { [a.header]: `${a.prefix ?? ""}${cred(a.credential)}` };
    case "BEARER":
      return { Authorization: `Bearer ${cred(a.credential)}` };
    case "BASIC":
      return { Authorization: `Basic ${Buffer.from(`${cred(a.userCredential)}:${cred(a.passwordCredential)}`).toString("base64")}` };
    case "LOGIN": {
      const key = `${rt.code}:${rt.version}`;
      const cached = tokens.get(key);
      if (cached && cached.expiresAt > Date.now()) return { [a.header]: `${a.prefix}${cached.token}` };
      const res = await send(rt, a.request, ctx, { auth: false, op: "sign in" });
      const token = getPath(res.json, a.tokenPath);
      if (typeof token !== "string" || !token) throw new ProviderError("Signing in to the partner gave no token (check the token path and the credentials).", "NOT_CONFIGURED", false);
      tokens.set(key, { token, expiresAt: Date.now() + a.ttlMinutes * 60_000 });
      return { [a.header]: `${a.prefix}${token}` };
    }
  }
}

interface SendResult {
  status: number;
  json: unknown;
  text: string;
  accepted: boolean;
}

/** One call to the partner. Throws ProviderError (retryable for timeouts, 408/429/5xx). */
async function send(rt: ConnectorRuntime, spec: RequestSpec, ctx: Context, opts: { auth?: boolean; op: string; retriedAuth?: boolean } = { op: "call" }): Promise<SendResult> {
  const built = buildRequest(rt.config, spec, ctx);
  const host = new URL(built.url).host;
  const checkedAt = checkedHosts.get(host);
  if (!checkedAt || Date.now() - checkedAt > 5 * 60_000) {
    await (rt.checkUrl ?? testHooks.checkUrl ?? ((u) => assertPublicUrl(u)))(built.url).catch((e: unknown) => {
      throw new ProviderError(`Partner address refused: ${e instanceof Error ? e.message : "not a public https address"}.`, "NOT_CONFIGURED", false);
    });
    checkedHosts.set(host, Date.now());
  }
  const headers = { ...built.headers, ...(opts.auth === false ? {} : await authHeaders(rt, ctx)) };
  const label = spec.name ?? opts.op;
  let response: Response;
  const sentAt = Date.now();
  try {
    response = await (rt.fetchFn ?? testHooks.fetchFn ?? fetch)(built.url, { method: built.method, headers, body: built.body, signal: AbortSignal.timeout(rt.timeoutMs), redirect: "error" });
  } catch (error) {
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    rt.trace?.(makeTraceEntry({ method: built.method, url: built.url, status: null, ms: Date.now() - sentAt, requestBody: built.body, error: timeout ? "timeout" : "could not reach the partner" }));
    throw new ProviderError(`${label}: ${timeout ? `no answer within ${rt.timeoutMs} ms` : "could not reach the partner"}.`, timeout ? "TIMEOUT" : "UNAVAILABLE", true);
  }
  const text = (await response.text().catch(() => "")).slice(0, 200_000);
  rt.trace?.(makeTraceEntry({ method: built.method, url: built.url, status: response.status, ms: Date.now() - sentAt, requestBody: built.body, responseBody: text }));
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  const accepts = (spec.acceptErrorContaining ?? []).some((t) => text.toLowerCase().includes(t.toLowerCase()));
  if (!response.ok) {
    if (accepts) return { status: response.status, json, text, accepted: true };
    if ((response.status === 401 || response.status === 403) && rt.config.auth.type === "LOGIN" && opts.auth !== false && !opts.retriedAuth) {
      tokens.delete(`${rt.code}:${rt.version}`);
      return send(rt, spec, ctx, { ...opts, retriedAuth: true });
    }
    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    throw new ProviderError(`${label}: partner answered ${response.status}${partnerMessage(json, text) ? ` — ${partnerMessage(json, text)}` : ""}.`, retryable ? "UNAVAILABLE" : "REJECTED", retryable, response.status);
  }
  if (spec.okWhen) {
    const v = getPath(json, spec.okWhen.path);
    if (String(v) !== String(spec.okWhen.equals) && !accepts) {
      // Partners that answer 200 with message "Failure" put the reason under errors (Shadowfax).
      const errors = getPath(json, "errors");
      const detail = typeof errors === "string" && errors.trim() ? errors.replace(/\s+/g, " ").trim().slice(0, 240) : partnerMessage(json, text);
      throw new ProviderError(`${label}: partner refused — ${detail || `${spec.okWhen.path} is ${String(v)}`}.`, "REJECTED", false, response.status);
    }
  }
  return { status: response.status, json, text, accepted: accepts && !response.ok };
}

function extract(spec: RequestSpec, json: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, p] of Object.entries(spec.extract ?? {})) {
    const v = getPath(json, p);
    if (v !== undefined) out[name] = v;
  }
  return out;
}

/* ---------------------------------------------------------------- operations */

export async function connectorQuote(rt: ConnectorRuntime, req: QuoteRequest): Promise<QuoteResult> {
  const q = rt.config.operations.quote;
  const ctx = buildContext(rt.config, rt.credentials, req);
  let res: SendResult;
  try {
    res = await send(rt, q, ctx, { op: "quote" });
  } catch (error) {
    // A 4xx on a quote usually means "we don't serve this": an answer, not an outage.
    if (error instanceof ProviderError && error.code === "REJECTED") return { serviceable: false, reason: error.message };
    throw error;
  }
  const r = q.result;
  const entries: unknown[] = r.listPath ? ((getPath(res.json, r.listPath) as unknown[]) ?? []) : [res.json];
  const services: ServiceQuote[] = [];
  for (const [i, e] of (Array.isArray(entries) ? entries : []).entries()) {
    if (r.serviceable) {
      const s = getPath(e, r.serviceable);
      if (s === false || s === 0 || s === "false" || s === "0" || s === "no") continue;
    }
    const base = feeToPaise(getPath(e, r.fee), r.feeUnit);
    if (base == null) continue;
    const fee = base + ((r.feeExtra ? feeToPaise(getPath(e, r.feeExtra), r.feeUnit) : null) ?? 0);
    const eta = r.eta ? etaToMinutes(getPath(e, r.eta), r.etaUnit) : null;
    const id = r.serviceId ? getPath(e, r.serviceId) : null;
    const name = r.serviceName ? getPath(e, r.serviceName) : null;
    services.push({
      serviceId: id != null && id !== "" ? String(id) : String(i),
      serviceName: name != null && name !== "" ? String(name).slice(0, 80) : "Standard",
      feePaise: fee,
      etaMinutes: eta,
    });
  }
  if (services.length === 0) return { serviceable: false, reason: "The partner does not serve this delivery." };
  const cheapest = [...services].sort((a, b) => a.feePaise - b.feePaise)[0];
  return {
    serviceable: true,
    feePaise: cheapest.feePaise,
    etaMinutes: cheapest.etaMinutes ?? undefined,
    services: r.listPath ? services.slice(0, 20) : undefined,
  };
}

export async function connectorRegisterPickup(rt: ConnectorRuntime, req: BookRequest): Promise<{ externalName: string; externalId: string | null }> {
  const spec = rt.config.operations.registerPickup;
  if (!spec) throw new ProviderError("This partner has no pickup registration step.", "NOT_CONFIGURED", false);
  const ctx = buildContext(rt.config, rt.credentials, req);
  const res = await send(rt, spec, ctx, { op: "register pickup" });
  const name = String((ctx.pickup as Record<string, unknown>).locationName ?? "");
  const id = spec.idPath ? getPath(res.json, spec.idPath) : null;
  return { externalName: name, externalId: id != null && id !== "" ? String(id) : null };
}

export async function connectorBook(rt: ConnectorRuntime, req: BookRequest): Promise<BookResult> {
  const b = rt.config.operations.book;
  const vars: Record<string, unknown> = {};
  const done: string[] = [];
  for (const [i, step] of b.steps.entries()) {
    const ctx = buildContext(rt.config, rt.credentials, req, { vars });
    try {
      const res = await send(rt, step, ctx, { op: `book step ${i + 1}` });
      Object.assign(vars, extract(step, res.json));
      done.push(step.name ?? `step ${i + 1}`);
    } catch (error) {
      if (i === 0 || !(error instanceof ProviderError)) throw error;
      // Later steps: the partner already has part of the booking. Never repeated blindly; operations see what exists.
      const kept = Object.entries(vars)
        .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
        .join(", ")
        .slice(0, 200);
      const undo = await undoPartialBooking(rt, vars);
      throw new ProviderError(
        `${error.message} (after ${done.join(", ")}; partner refs: ${kept || "none"}; ${undo})`,
        error.code === "TIMEOUT" ? "UNAVAILABLE" : error.code,
        false,
        error.httpStatus,
      );
    }
  }
  const ctx = buildContext(rt.config, rt.credentials, req, { vars });
  const ref = renderText(b.result.externalRef, ctx);
  if (!ref) throw new ProviderError("The partner accepted the booking but gave no reference (check result.externalRef).", "BAD_RESPONSE", false);
  const fee = b.result.fee ? feeToPaise(render(b.result.fee, ctx), b.result.feeUnit) : null;
  const tracking = renderText(b.result.trackingUrl, ctx);
  const label = renderText(b.result.labelUrl, ctx);
  return {
    externalRef: ref.slice(0, 120),
    status: b.result.status,
    feePaise: fee ?? undefined,
    trackingUrl: tracking && /^https:\/\//.test(tracking) ? tracking : null,
    labelUrl: label && /^https:\/\//.test(label) ? label : null,
    externalData: { ...vars, ref },
  };
}

/**
 * A later book step failed after the partner already created part of the booking (e.g. Shiprocket Quick:
 * the order exists, then "No Couriers Serviceable right now" on assigning a rider). Cancel that leftover
 * so it does not sit in the partner's panel (12-Dec-2026: shipments 1799913730 and 1799914967 for
 * DB-20261212-SXFAW7). Never throws: the booking failure is what the caller reports.
 */
async function undoPartialBooking(rt: ConnectorRuntime, vars: Record<string, unknown>): Promise<string> {
  if (!rt.config.operations.cancel || Object.keys(vars).length === 0) return "partner order left as is";
  const ref = renderText(rt.config.operations.book.result.externalRef, buildContext(rt.config, rt.credentials, null, { vars })) ?? "";
  try {
    const r = await connectorCancel(rt, ref, "Booking not completed: no rider assigned", vars);
    return r.cancelled ? "partner order cancelled" : "partner refused to cancel; cancel it in the partner's panel";
  } catch (error) {
    const msg = error instanceof Error ? error.message.slice(0, 80) : "cancel failed";
    return `could not cancel the partner order (${msg}); cancel it in the partner's panel`;
  }
}

function bookingCtx(rt: ConnectorRuntime, ref: string, data: Record<string, unknown> | null | undefined, extra: Context = {}): Context {
  return buildContext(rt.config, rt.credentials, null, { booking: { ...(data ?? {}), ref, refNumber: /^\d{1,15}$/.test(ref) ? Number(ref) : ref }, vars: data ?? {}, ...extra });
}

export async function connectorTrack(rt: ConnectorRuntime, ref: string, data?: Record<string, unknown> | null): Promise<TrackResult> {
  const t = rt.config.operations.track;
  const res = await send(rt, t, bookingCtx(rt, ref, data), { op: "track" });
  const raw = getPath(res.json, t.result.status);
  const status = mapStatus(raw, rt.config.statusMap);
  if (!status) throw new ProviderError(`Partner status "${String(raw ?? "(none)").slice(0, 60)}" is not in the status table.`, "BAD_RESPONSE", false);
  const num = (p?: string) => (p ? toNumber(getPath(res.json, p)) : null);
  const lat = num(t.result.lat);
  const lng = num(t.result.lng);
  const str = (p?: string) => {
    const v = p ? getPath(res.json, p) : null;
    return v == null || v === "" ? null : String(v).slice(0, 120);
  };
  return {
    status,
    riderName: str(t.result.riderName),
    riderPhone: str(t.result.riderPhone),
    riderLocation: lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null,
    etaMinutes: t.result.eta ? etaToMinutes(getPath(res.json, t.result.eta), t.result.etaUnit) : null,
    failureReason: str(t.result.reason),
  };
}

export async function connectorCancel(rt: ConnectorRuntime, ref: string, reason: string, data?: Record<string, unknown> | null): Promise<{ cancelled: boolean }> {
  const c = rt.config.operations.cancel;
  if (!c) throw new ProviderError("This partner's setup has no cancel call; cancel in the partner's own panel.", "NOT_CONFIGURED", false);
  let res: SendResult;
  try {
    res = await send(rt, c, bookingCtx(rt, ref, data, { reason }), { op: "cancel" });
  } catch (error) {
    if (error instanceof ProviderError && error.code === "REJECTED") return { cancelled: false };
    throw error;
  }
  if (!c.result?.cancelled) return { cancelled: true };
  const v = getPath(res.json, c.result.cancelled);
  return { cancelled: c.result.cancelledEquals !== undefined ? String(v) === String(c.result.cancelledEquals) : Boolean(v) };
}

/* ------------------------------------------------------------------ webhooks */

export function connectorVerifyWebhook(config: ConnectorConfig, rawBody: string, headers: Headers, secret: string | null): boolean {
  const w = config.webhook;
  if (!w) return false;
  const a = w.auth;
  // Unsigned webhooks are refused (anyone could move a booking); such a partner is tracked by polling.
  if (a.type === "NONE") return false;
  if (!secret) return false;
  const given = headers.get(a.header) ?? "";
  if (a.type === "HEADER_TOKEN") {
    const x = createHash("sha256").update(given).digest();
    const y = createHash("sha256").update(secret).digest();
    return given.length > 0 && timingSafeEqual(x, y);
  }
  const sig = given.startsWith(a.prefix) ? given.slice(a.prefix.length) : given;
  const expected = createHmac("sha256", secret).update(rawBody).digest(a.encoding);
  const x = Buffer.from(sig);
  const y = Buffer.from(expected);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * A webhook field path, or several joined by "??" (e.g. "cancel_reason_text ?? reason_text"): the first that is
 * present and not empty. Partners sometimes name one field differently in different events.
 */
function pickPath(value: unknown, path: string): unknown {
  for (const alt of path.split("??")) {
    const v = getPath(value, alt.trim());
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

/** Partner webhook body → normalised events. Events with an unknown status are dropped (and reported). */
export function connectorParseWebhook(config: ConnectorConfig, rawBody: string): { events: ProviderEvent[]; unknownStatuses: string[] } {
  const w = config.webhook;
  if (!w) throw new ProviderError("This partner's setup has no webhook section.", "NOT_CONFIGURED", false, 401);
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new ProviderError("Webhook body is not JSON.", "BAD_RESPONSE", false, 400);
  }
  const list = w.eventsPath ? getPath(body, w.eventsPath) : Array.isArray(body) ? body : [body];
  const events: ProviderEvent[] = [];
  const unknownStatuses: string[] = [];
  for (const e of Array.isArray(list) ? list : []) {
    const ref = pickPath(e, w.ref);
    const rawStatus = pickPath(e, w.status);
    if (ref == null || ref === "" || rawStatus == null) continue;
    const status: BookingStatus | null = mapStatus(rawStatus, config.statusMap);
    if (!status) {
      unknownStatuses.push(String(rawStatus).slice(0, 60));
      continue;
    }
    const rawTime = w.time ? pickPath(e, w.time) : null;
    const at = parseTime(rawTime, w.timeFormat) ?? new Date();
    const given = w.eventId ? pickPath(e, w.eventId) : null;
    const eventId =
      given != null && given !== ""
        ? String(given).slice(0, 120)
        : `h:${createHash("sha256").update(`${String(ref)}|${String(rawStatus)}|${String(rawTime ?? "")}`).digest("hex").slice(0, 32)}`;
    const num = (p?: string) => (p ? toNumber(pickPath(e, p)) : null);
    const str = (p?: string) => {
      const v = p ? pickPath(e, p) : null;
      return v == null || v === "" ? null : String(v).slice(0, 120);
    };
    const lat = num(w.lat);
    const lng = num(w.lng);
    events.push({
      eventId,
      externalRef: String(ref),
      status,
      occurredAt: at,
      riderName: str(w.riderName),
      riderPhone: str(w.riderPhone),
      riderLocation: lat != null && lng != null ? { lat, lng } : null,
      etaMinutes: w.eta ? etaToMinutes(pickPath(e, w.eta), w.etaUnit) : null,
      reason: str(w.reason),
    });
  }
  return { events, unknownStatuses };
}

/* ------------------------------------------------------------------- adapter */

/**
 * docs/shadowfax-2026-12: the setup as seen by a return pickup — the reverse calls and the reverse status table
 * in place of the forward ones (sign-in, base URL, constants and webhook fields stay shared). A reverse setup
 * without its own price call reuses the forward one (pickup = customer, drop = shop).
 */
export function reverseView(config: ConnectorConfig): ConnectorConfig | null {
  const r = config.reverse;
  if (!r) return null;
  return {
    ...config,
    operations: { quote: r.quote ?? config.operations.quote, book: r.book, track: r.track, cancel: r.cancel },
    statusMap: r.statusMap,
    reverse: undefined,
  };
}

/** The adapter for one partner's approved setup. */
export function connectorAdapter(code: string, version: number, config: ConnectorConfig, overrides: Partial<Pick<ConnectorRuntime, "fetchFn" | "checkUrl">> = {}): DeliveryProviderAdapter {
  const rt = (ctx: ProviderContext): ConnectorRuntime => ({ code, version, config, credentials: ctx.credentials, timeoutMs: ctx.timeoutMs, trace: ctx.trace, ...overrides });
  const rev = reverseView(config);
  const rrt = (ctx: ProviderContext): ConnectorRuntime => ({ ...rt(ctx), config: rev! });
  return {
    reverse: rev
      ? {
          quote: (ctx, req) => connectorQuote(rrt(ctx), req),
          book: (ctx, req) => connectorBook(rrt(ctx), req),
          track: (ctx, ref, data) => connectorTrack(rrt(ctx), ref, data),
          cancel: (ctx, ref, reason, data) => connectorCancel(rrt(ctx), ref, reason, data),
          parseWebhook: (raw) => connectorParseWebhook(rev, raw).events,
        }
      : undefined,
    code,
    integrated: true,
    bookRetrySafe: config.operations.book.retrySafe,
    quote: (ctx, req) => connectorQuote(rt(ctx), req),
    book: (ctx, req) => connectorBook(rt(ctx), req),
    track: (ctx, ref, data) => connectorTrack(rt(ctx), ref, data),
    cancel: (ctx, ref, reason, data) => connectorCancel(rt(ctx), ref, reason, data),
    verifyWebhook: (raw, headers, secret) => connectorVerifyWebhook(config, raw, headers, secret),
    parseWebhook: (raw) => connectorParseWebhook(config, raw).events,
    registerPickup: config.operations.registerPickup ? (ctx, req) => connectorRegisterPickup(rt(ctx), req) : undefined,
  };
}

/** Test console: signs in with the stored credentials (no token is returned to the caller). */
export async function connectorSignIn(rt: ConnectorRuntime): Promise<void> {
  await authHeaders(rt, buildContext(rt.config, rt.credentials, null));
}
