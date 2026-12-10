/**
 * Admin → Delivery → Partners: add a delivery partner and set up its API without code
 * (docs/delivery-partner-hub-2026-11).
 *
 *  - add: code, name, kind (HYPERLOCAL / COURIER), optionally from a ready-made setup (Shiprocket…);
 *  - setup: the connector JSON is checked (./connector/config.ts) and saved as PENDING;
 *  - approve: a second admin (rule deliveryPartnerSetup.requireSecondAdmin) makes it live — the version
 *    goes up, so signed-in tokens are dropped and the new setup is used for the next call;
 *  - coverage, priority, credentials and the switch stay on the existing provider screen (updateProvider);
 *  - test console: real read-only calls (sign in, quote, track) with the stored credentials; booking and
 *    cancelling are only shown as the request that would be sent (never sent from here).
 * Secrets never leave the server; the test console masks every credential in what it shows.
 */
import { randomBytes } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import { conflict, forbidden, notFound, validationFailed } from "@/lib/errors";
import { getEnv } from "@/lib/env";
import { db } from "@/server/db";
import {
  DELIVERY_PROVIDER_CODES,
  deliveryProviders,
  PROVIDER_CODE_RE,
  type DeliveryProvider,
  type DeliveryProviderCoverage,
  type DeliveryProviderKind,
} from "@/server/db/hdms-schema";
import { getRule } from "@/server/services/settings";

import { parseConnectorConfig, type ConnectorConfig } from "./connector/config";
import { buildContext, buildRequest, connectorQuote, connectorSignIn, connectorTrack, type ConnectorRuntime } from "./connector/engine";
import { CONNECTOR_PRESETS, presetByKey } from "./connector/presets";
import { contextFor } from "./providers/registry";
import { ProviderError, type BookRequest, type QuoteRequest } from "./providers/types";

export interface PartnerSetupView {
  code: string;
  name: string;
  kind: DeliveryProviderKind;
  custom: boolean;
  enabled: boolean;
  environment: "SANDBOX" | "PRODUCTION";
  priority: number;
  connector: ConnectorConfig | null;
  connectorVersion: number;
  pendingConnector: ConnectorConfig | null;
  pendingBy: string | null;
  pendingAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  coverage: DeliveryProviderCoverage;
  webhookUrl: string | null;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  /** Fields the setup asks for, so the credentials form can show them. */
  credentialFields: { key: string; label: string; secret: boolean }[];
}

export function webhookUrlFor(slug: string | null): string | null {
  if (!slug) return null;
  const env = getEnv();
  const base = (env.PAYMENT_PUBLIC_BASE_URL ?? env.AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "");
  return `${base}/api/webhooks/delivery/${slug}`;
}

export function toSetupView(p: DeliveryProvider): PartnerSetupView {
  const cfg = p.pendingConnector ?? p.connector;
  return {
    code: p.code,
    name: p.name,
    kind: p.kind,
    custom: p.custom,
    enabled: p.enabled,
    environment: p.environment,
    priority: p.priority,
    connector: p.connector,
    connectorVersion: p.connectorVersion,
    pendingConnector: p.pendingConnector,
    pendingBy: p.pendingBy,
    pendingAt: p.pendingAt?.toISOString() ?? null,
    approvedBy: p.approvedBy,
    approvedAt: p.approvedAt?.toISOString() ?? null,
    coverage: p.coverage ?? {},
    webhookUrl: webhookUrlFor(p.webhookSlug),
    hasCredentials: Boolean(p.credentialsEncrypted),
    hasWebhookSecret: Boolean(p.webhookSecretEncrypted),
    credentialFields: cfg?.credentialFields ?? [],
  };
}

async function load(code: string): Promise<DeliveryProvider> {
  const [row] = await db.select().from(deliveryProviders).where(eq(deliveryProviders.code, code.toUpperCase()));
  if (!row) throw notFound("Delivery partner");
  return row;
}

export async function getPartnerSetup(code: string): Promise<PartnerSetupView> {
  return toSetupView(await load(code));
}

export async function listPartnerSetups(): Promise<PartnerSetupView[]> {
  const rows = await db.select().from(deliveryProviders).orderBy(asc(deliveryProviders.priority), asc(deliveryProviders.code));
  return rows.map(toSetupView);
}

export function listPresets() {
  return CONNECTOR_PRESETS.map((p) => ({ key: p.key, name: p.name, code: p.code, kind: p.kind, description: p.description, partnerSideSteps: p.partnerSideSteps }));
}

/** A webhook slug that never contains a partner's name (Shiprocket refuses URLs with "shiprocket", "sr", "kr"). */
export function newWebhookSlug(): string {
  for (;;) {
    const slug = `p-${randomBytes(12).toString("hex")}`;
    if (!/sr|kr/.test(slug)) return slug;
  }
}

export interface AddPartnerInput {
  code: string;
  name: string;
  kind: DeliveryProviderKind;
  presetKey?: string | null;
}

export async function addPartner(input: AddPartnerInput, actorId: string): Promise<PartnerSetupView> {
  const code = input.code.trim().toUpperCase();
  if (!PROVIDER_CODE_RE.test(code)) throw validationFailed("Code: 3–24 capital letters, digits or _ , starting with a letter.");
  if ((DELIVERY_PROVIDER_CODES as readonly string[]).includes(code)) throw conflict("That code belongs to a built-in partner.");
  const [exists] = await db.select({ code: deliveryProviders.code }).from(deliveryProviders).where(eq(deliveryProviders.code, code));
  if (exists) throw conflict("A partner with this code already exists.");
  const preset = input.presetKey ? presetByKey(input.presetKey) : null;
  if (input.presetKey && !preset) throw validationFailed("Unknown ready-made setup.");
  let pending: ConnectorConfig | null = null;
  if (preset) {
    const parsed = parseConnectorConfig(preset.config);
    if (!parsed.ok) throw validationFailed(`The ready-made setup is invalid: ${parsed.errors.join("; ")}`);
    pending = parsed.config;
  }
  const now = new Date();
  const [row] = await db
    .insert(deliveryProviders)
    .values({
      code,
      name: input.name.trim().slice(0, 80),
      enabled: false,
      // Shiprocket and other partners without a sandbox: production only (never booked on the test site).
      environment: defaultEnvironmentForPreset(preset?.key),
      priority: 60,
      kind: preset?.kind ?? input.kind,
      custom: true,
      coverage: preset?.coverage ?? {},
      baseUrl: pending?.baseUrl ?? null,
      capabilities: { integrated: true, maxWeightKg: preset?.kind === "COURIER" ? 30 : 20 },
      webhookSlug: newWebhookSlug(),
      pendingConnector: pending,
      pendingBy: pending ? actorId : null,
      pendingAt: pending ? now : null,
      updatedBy: actorId,
    })
    .returning();
  return toSetupView(row);
}

/** Partners with no sandbox (Shiprocket courier and Shiprocket Quick) start in PRODUCTION; the rest in SANDBOX. */
const PRODUCTION_ONLY_PRESETS = new Set(["shiprocket", "shiprocket-quick"]);
export function defaultEnvironmentForPreset(presetKey: string | null | undefined): "SANDBOX" | "PRODUCTION" {
  return presetKey && PRODUCTION_ONLY_PRESETS.has(presetKey) ? "PRODUCTION" : "SANDBOX";
}

/** Saves a changed API setup as pending (checked first); a second admin makes it live. */
export async function saveConnector(code: string, raw: unknown, actorId: string): Promise<PartnerSetupView> {
  const current = await load(code);
  const parsed = parseConnectorConfig(raw);
  if (!parsed.ok) throw validationFailed(`The setup has problems: ${parsed.errors.slice(0, 12).join("; ")}`);
  const [row] = await db
    .update(deliveryProviders)
    .set({ pendingConnector: parsed.config, pendingBy: actorId, pendingAt: new Date(), updatedBy: actorId, updatedAt: new Date() })
    .where(eq(deliveryProviders.code, current.code))
    .returning();
  return toSetupView(row);
}

export async function discardPendingConnector(code: string, actorId: string): Promise<PartnerSetupView> {
  const current = await load(code);
  const [row] = await db
    .update(deliveryProviders)
    .set({ pendingConnector: null, pendingBy: null, pendingAt: null, updatedBy: actorId, updatedAt: new Date() })
    .where(eq(deliveryProviders.code, current.code))
    .returning();
  return toSetupView(row);
}

/** Makes the pending setup live. With requireSecondAdmin, the admin who saved it cannot approve it. */
export async function approveConnector(code: string, actorId: string): Promise<PartnerSetupView> {
  const current = await load(code);
  if (!current.pendingConnector) throw conflict("There is no changed setup waiting for approval.");
  const { requireSecondAdmin } = await getRule("deliveryPartnerSetup");
  if (requireSecondAdmin && current.pendingBy === actorId) {
    throw forbidden("A second admin must approve this setup (you saved it). Rule deliveryPartnerSetup.requireSecondAdmin.");
  }
  const parsed = parseConnectorConfig(current.pendingConnector);
  if (!parsed.ok) throw validationFailed(`The setup has problems: ${parsed.errors.slice(0, 12).join("; ")}`);
  const [row] = await db
    .update(deliveryProviders)
    .set({
      connector: parsed.config,
      connectorVersion: current.connectorVersion + 1,
      baseUrl: parsed.config.baseUrl,
      pendingConnector: null,
      pendingBy: null,
      pendingAt: null,
      approvedBy: actorId,
      approvedAt: new Date(),
      capabilities: { ...current.capabilities, integrated: true },
      updatedBy: actorId,
      updatedAt: new Date(),
    })
    .where(eq(deliveryProviders.code, current.code))
    .returning();
  return toSetupView(row);
}

export interface PartnerDetailsInput {
  name?: string;
  kind?: DeliveryProviderKind;
  coverage?: DeliveryProviderCoverage;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function updatePartnerDetails(code: string, input: PartnerDetailsInput, actorId: string): Promise<PartnerSetupView> {
  const current = await load(code);
  if (input.coverage) {
    const c = input.coverage;
    if ((c.openFrom && !HHMM.test(c.openFrom)) || (c.openTo && !HHMM.test(c.openTo))) throw validationFailed("Working hours: use HH:MM (24-hour, IST).");
    if (Boolean(c.openFrom) !== Boolean(c.openTo)) throw validationFailed("Working hours need both a start and an end.");
    for (const p of [...(c.pincodePrefixes ?? []), ...(c.excludedPincodePrefixes ?? [])]) {
      if (!/^\d{1,6}$/.test(p)) throw validationFailed(`"${p}" is not a PIN code or PIN code prefix.`);
    }
    if (c.days?.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw validationFailed("Days are 0 (Sunday) to 6 (Saturday).");
  }
  const [row] = await db
    .update(deliveryProviders)
    .set({
      ...(input.name ? { name: input.name.trim().slice(0, 80) } : {}),
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.coverage ? { coverage: input.coverage } : {}),
      updatedBy: actorId,
      updatedAt: new Date(),
    })
    .where(eq(deliveryProviders.code, current.code))
    .returning();
  return toSetupView(row);
}

/** Removes a partner added in Admin that never booked anything; others can only be switched off. */
export async function removePartner(code: string): Promise<void> {
  const current = await load(code);
  if (!current.custom) throw conflict("Built-in partners cannot be removed; switch them off instead.");
  if (current.enabled) throw conflict("Switch the partner off first.");
  const { deliveryBookings } = await import("@/server/db/hdms-schema");
  const [used] = await db.select({ id: deliveryBookings.id }).from(deliveryBookings).where(eq(deliveryBookings.providerCode, current.code)).limit(1);
  if (used) throw conflict("This partner has bookings; it can only be switched off.");
  await db.delete(deliveryProviders).where(eq(deliveryProviders.code, current.code));
}

/* ------------------------------------------------------------- test console */

export interface TestSample {
  pickupPincode: string;
  dropPincode: string;
  weightKg: number;
  cod: boolean;
  valueRupees: number;
  distanceKm?: number;
}

export type TestOperation = "signin" | "quote" | "track" | "book_preview" | "cancel_preview";

export interface TestResult {
  ok: boolean;
  operation: TestOperation;
  /** Which setup was tested. */
  setup: "pending" | "approved";
  summary: string;
  request?: { method: string; url: string; headers: Record<string, string>; body: unknown }[];
  result?: unknown;
  error?: string;
  durationMs: number;
}

function sampleRequest(s: TestSample): BookRequest {
  const point = { lat: 18.52, lng: 73.85 };
  return {
    pickup: { name: "Test shop", phone: "+919000000000", address: "Test address, Pune", pincode: s.pickupPincode, point, city: "Pune", state: "Maharashtra", email: "" },
    drop: { name: "Test customer", phone: "+919000000001", address: "Test drop address, Pune", pincode: s.dropPincode, point, city: "Pune", state: "Maharashtra", email: "" },
    distanceM: Math.round((s.distanceKm ?? 3) * 1000),
    shipment: {
      orderNumber: "GK-TEST-0001",
      orderValuePaise: Math.round(s.valueRupees * 100),
      weightGrams: Math.round(s.weightKg * 1000),
      codPaise: s.cod ? Math.round(s.valueRupees * 100) : 0,
      requiresRefrigeration: false,
      fragile: false,
      itemCount: 1,
      items: [{ name: "Test item", sku: "TEST", units: 1, pricePaise: Math.round(s.valueRupees * 100), hsn: null }],
    },
    idempotencyKey: "gk:test",
    attempt: 1,
    shopId: "00000000-0000-0000-0000-000000000000",
    shopCode: "TEST0001",
    serviceId: "1",
    serviceName: "Test service",
  };
}

const MASK = "••••";
function masked(config: ConnectorConfig): Record<string, unknown> {
  return Object.fromEntries(config.credentialFields.map((f) => [f.key, MASK]));
}

function maskHeaders(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, /auth|key|token|secret|signature/i.test(k) ? MASK : v]));
}

/** Runs one test against the pending setup (if any) or the approved one. */
export async function testPartner(code: string, operation: TestOperation, sample: TestSample, ref?: string | null): Promise<TestResult> {
  const p = await load(code);
  const config = p.pendingConnector ?? p.connector;
  const setup: TestResult["setup"] = p.pendingConnector ? "pending" : "approved";
  const started = Date.now();
  const done = (r: Omit<TestResult, "durationMs" | "operation" | "setup">): TestResult => ({ ...r, operation, setup, durationMs: Date.now() - started });
  if (!config) return done({ ok: false, summary: "This partner has no API setup yet.", error: "No setup." });
  const req = sampleRequest(sample);

  if (operation === "book_preview" || operation === "cancel_preview") {
    // Shown, never sent: a test booking would be a real booking at most partners (Shiprocket has no sandbox).
    const fake = { ...masked(config) };
    const vars: Record<string, unknown> = {};
    const specs = operation === "book_preview" ? config.operations.book.steps : config.operations.cancel ? [config.operations.cancel] : [];
    if (specs.length === 0) return done({ ok: false, summary: "The setup has no cancel call.", error: "No cancel call." });
    const shown = specs.map((spec) => {
      for (const k of Object.keys(spec.extract ?? {})) vars[k] ??= `<${k} from the reply>`;
      const ctx = buildContext(config, fake, req, { vars, booking: { ref: ref || "<partner ref>" }, reason: "Test" });
      const b = buildRequest(config, spec, ctx);
      return { method: b.method, url: b.url, headers: maskHeaders(b.headers), body: b.body ? safeJson(b.body) : undefined };
    });
    return done({ ok: true, summary: `${shown.length} call(s) would be sent (not sent).`, request: shown });
  }

  let credentials: Record<string, unknown>;
  try {
    credentials = contextFor(p).credentials;
  } catch (error) {
    return done({ ok: false, summary: "Stored credentials cannot be read.", error: error instanceof Error ? error.message : "Unreadable." });
  }
  const rt: ConnectorRuntime = { code: `${p.code}:test`, version: Date.now(), config, credentials, timeoutMs: p.timeoutMs };
  try {
    if (operation === "signin") {
      if (config.auth.type !== "LOGIN") return done({ ok: true, summary: `This partner uses ${config.auth.type} (no sign-in call); the key is sent on every call.` });
      await connectorSignIn(rt);
      return done({ ok: true, summary: "Signed in: the partner gave a token." });
    }
    if (operation === "quote") {
      const r = await connectorQuote(rt, req);
      return done({ ok: r.serviceable, summary: r.serviceable ? `${r.services?.length ?? 1} option(s); cheapest ₹${((r.feePaise ?? 0) / 100).toFixed(2)}.` : `Not serviceable: ${r.reason ?? "no reason given"}.`, result: r });
    }
    if (operation === "track") {
      if (!ref) return done({ ok: false, summary: "Enter a partner reference (AWB / task id) to track.", error: "No reference." });
      const r = await connectorTrack(rt, ref, null);
      return done({ ok: true, summary: `Status: ${r.status}.`, result: r });
    }
  } catch (error) {
    const msg = error instanceof ProviderError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : "Failed.";
    return done({ ok: false, summary: "The call failed.", error: msg.slice(0, 500) });
  }
  return done({ ok: false, summary: "Unknown test.", error: "Unknown test." });
}

function safeJson(text: string): unknown {
  try {
    const v = JSON.parse(text);
    return maskDeep(v);
  } catch {
    return text.slice(0, 2000);
  }
}

function maskDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(maskDeep);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, /password|secret|token|api_?key/i.test(k) ? MASK : maskDeep(x)]));
  }
  return v;
}

export type { QuoteRequest };
