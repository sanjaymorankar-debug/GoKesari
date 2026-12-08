/**
 * Universal delivery-partner connector — the setup an admin enters for a partner
 * (docs/delivery-partner-hub-2026-11). One connector (./engine.ts) runs every partner from this data, so a
 * new partner is added in Admin → Delivery → Partners without a code change.
 *
 * Templates: any string may hold {{path}} placeholders read from the call's context (order, pickup, drop,
 * items, service, booking, vars, const, credentials). A string that is exactly one placeholder keeps the
 * value's own type (number, list). `{{a ?? b}}` falls back to b (a path or a 'quoted text') when a is empty.
 * `{"$each": "items", "$item": {...}}` repeats the inner template for every item ({{item.name}} …).
 * Paths into a partner's reply use dots and [index]: "data.list[0].rate".
 * Webhook field paths may list fallbacks with "??": "cancel_reason_text ?? reason_text" (first one present).
 */
import { z } from "zod";

// hdms-schema imports only the ConnectorConfig *type* from here, so this value import makes no cycle.
import { BOOKING_STATUSES } from "@/server/db/hdms-schema";

const path = z.string().trim().min(1).max(300);
const template = z.string().max(2000);

export const requestSpecSchema = z.object({
  /** Shown in logs and the test console. */
  name: z.string().trim().max(60).optional(),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  /** Relative to the base URL, may hold placeholders: "/v1/track/{{booking.ref}}". */
  path: z.string().trim().min(1).max(500),
  query: z.record(z.string().min(1).max(80), z.unknown()).optional(),
  headers: z.record(z.string().min(1).max(80), template).optional(),
  /** JSON body template. */
  body: z.unknown().optional(),
  bodyType: z.enum(["JSON", "FORM"]).default("JSON"),
  /** Values to keep from the reply: name → path. Later steps read them as {{vars.name}}. */
  extract: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), path).default({}),
  /** A 2xx reply is still a refusal unless this field has this value (e.g. status = "success"). */
  okWhen: z.object({ path, equals: z.union([z.string(), z.number(), z.boolean()]) }).optional(),
  /** An error reply containing one of these texts counts as success (e.g. "already exists"). */
  acceptErrorContaining: z.array(z.string().min(1).max(120)).max(10).optional(),
});
export type RequestSpec = z.infer<typeof requestSpecSchema>;

const tokenAuth = z.object({
  type: z.literal("LOGIN"),
  /** The sign-in call; its reply must give the token. */
  request: requestSpecSchema,
  /** Path of the token in the sign-in reply. */
  tokenPath: path,
  /** How long a token is kept before signing in again (it is also renewed after a 401). */
  ttlMinutes: z.number().int().min(1).max(60 * 24 * 60),
  header: z.string().min(1).max(80).default("Authorization"),
  prefix: z.string().max(40).default("Bearer "),
});

export const authSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("NONE") }),
  /** A key sent in a header on every call, e.g. x-api-key: <credentials.apiKey>. */
  z.object({ type: z.literal("API_KEY"), header: z.string().min(1).max(80), credential: z.string().min(1).max(40), prefix: z.string().max(40).default("") }),
  /** Authorization: Bearer <credentials.token>. */
  z.object({ type: z.literal("BEARER"), credential: z.string().min(1).max(40) }),
  z.object({ type: z.literal("BASIC"), userCredential: z.string().min(1).max(40), passwordCredential: z.string().min(1).max(40) }),
  tokenAuth,
]);
export type ConnectorAuth = z.infer<typeof authSchema>;

const unitFee = z.enum(["RUPEES", "PAISE"]);
const unitEta = z.enum(["MINUTES", "HOURS", "DAYS", "DATETIME"]);

export const quoteSchema = requestSpecSchema.extend({
  result: z.object({
    /** When the reply lists several services (e.g. one per courier company), the path of that list. */
    listPath: path.optional(),
    /** Inside each list entry (or the reply): */
    fee: path,
    /** Optional second amount added to the fee (e.g. GST that the partner quotes separately), same unit. */
    feeExtra: path.optional(),
    feeUnit: unitFee.default("RUPEES"),
    eta: path.optional(),
    etaUnit: unitEta.default("MINUTES"),
    serviceId: path.optional(),
    serviceName: path.optional(),
    /** Optional yes/no field; false = not serviceable. */
    serviceable: path.optional(),
  }),
});

export const bookSchema = z.object({
  /** Calls made in order; each step's extracted values are {{vars.*}} for the next steps. */
  steps: z.array(requestSpecSchema).min(1).max(6),
  /** Safe to repeat the whole booking after a timeout (the partner ignores a repeated order id). */
  retrySafe: z.boolean().default(false),
  result: z.object({
    /** The partner's reference for the booking (AWB / task id), a template over vars: "{{vars.awb}}". */
    externalRef: template.min(1),
    trackingUrl: template.optional(),
    labelUrl: template.optional(),
    fee: template.optional(),
    feeUnit: unitFee.default("RUPEES"),
    /** The status right after booking. */
    status: z.enum(BOOKING_STATUSES).default("ASSIGNED"),
  }),
});

export const trackSchema = requestSpecSchema.extend({
  result: z.object({
    status: path,
    riderName: path.optional(),
    riderPhone: path.optional(),
    lat: path.optional(),
    lng: path.optional(),
    eta: path.optional(),
    etaUnit: unitEta.default("MINUTES"),
    reason: path.optional(),
    trackingUrl: path.optional(),
  }),
});

export const cancelSchema = requestSpecSchema.extend({
  /** Optional: a field that says whether the partner cancelled (absent = a 2xx reply means cancelled). */
  result: z.object({ cancelled: path.optional(), cancelledEquals: z.union([z.string(), z.number(), z.boolean()]).optional() }).default({}),
});

export const registerPickupSchema = requestSpecSchema.extend({
  /** The name the partner knows the shop by; {{pickup.locationName}} in other calls. */
  nameTemplate: template.min(1).default("GK-{{pickup.shopCode}}"),
  /** Optional path of the partner's id for the pickup point. */
  idPath: path.optional(),
});

const webhookAuth = z.discriminatedUnion("type", [
  /** No webhook security: every webhook is refused and the partner is tracked by polling only. */
  z.object({ type: z.literal("NONE") }),
  /** The partner sends the webhook secret as-is in a header (e.g. x-api-key). */
  z.object({ type: z.literal("HEADER_TOKEN"), header: z.string().min(1).max(80) }),
  /** HMAC-SHA256 of the raw body with the webhook secret. */
  z.object({ type: z.literal("HMAC_SHA256"), header: z.string().min(1).max(80), encoding: z.enum(["hex", "base64"]).default("hex"), prefix: z.string().max(20).default("") }),
]);

export const webhookSchema = z.object({
  auth: webhookAuth,
  /** When one call carries several events, the path of their list. */
  eventsPath: path.optional(),
  ref: path,
  status: path,
  time: path.optional(),
  timeFormat: z.enum(["ISO", "EPOCH_MS", "EPOCH_S", "DD MM YYYY HH:mm:ss"]).default("ISO"),
  eventId: path.optional(),
  riderName: path.optional(),
  riderPhone: path.optional(),
  lat: path.optional(),
  lng: path.optional(),
  eta: path.optional(),
  etaUnit: unitEta.default("MINUTES"),
  reason: path.optional(),
});

export const statusMapSchema = z
  .array(z.object({ value: z.string().trim().min(1).max(80), status: z.enum(BOOKING_STATUSES) }))
  .max(200);

export const credentialFieldSchema = z.object({
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/),
  label: z.string().trim().min(1).max(80),
  secret: z.boolean().default(true),
});

export const connectorConfigSchema = z.object({
  version: z.literal(1).default(1),
  /** https only; the host must be public. */
  baseUrl: z.string().trim().url().max(300),
  auth: authSchema,
  /** What an admin must enter under Credentials (values are stored encrypted, never shown again). */
  credentialFields: z.array(credentialFieldSchema).max(10).default([]),
  /** Fixed values for templates ({{const.lengthCm}}). */
  constants: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), z.union([z.string().max(300), z.number(), z.boolean()])).default({}),
  operations: z.object({
    quote: quoteSchema,
    book: bookSchema,
    track: trackSchema,
    cancel: cancelSchema.optional(),
    registerPickup: registerPickupSchema.optional(),
  }),
  /** Partner status text → GoKesari status (case-insensitive). Unknown statuses are logged, never applied. */
  statusMap: statusMapSchema.min(1),
  webhook: webhookSchema.optional(),
  /**
   * docs/shadowfax-2026-12: return pickups (reverse logistics), optional. The partner collects from the customer
   * ({{pickup.*}}) and delivers to the shop ({{drop.*}}); {{order.reference}} is the return number and
   * {{item.reason}} each item's return reason. Its own status table: "delivered to the shop" is DELIVERED here.
   * Webhooks use the main webhook section (same fields) with this status table.
   */
  reverse: z
    .object({
      quote: quoteSchema.optional(),
      book: bookSchema,
      track: trackSchema,
      cancel: cancelSchema.optional(),
      statusMap: statusMapSchema.min(1),
    })
    .optional(),
});
export type ConnectorConfig = z.infer<typeof connectorConfigSchema>;

/** Parses an admin's setup; the error lists every problem with its place. */
export function parseConnectorConfig(raw: unknown): { ok: true; config: ConnectorConfig } | { ok: false; errors: string[] } {
  const r = connectorConfigSchema.safeParse(raw);
  if (r.success) {
    const config = r.data;
    const errors: string[] = [];
    let url: URL | null = null;
    try {
      url = new URL(config.baseUrl);
    } catch {
      errors.push("baseUrl: not a valid URL.");
    }
    if (url && url.protocol !== "https:") errors.push("baseUrl: must start with https://.");
    if (config.auth.type === "API_KEY" || config.auth.type === "BEARER") {
      const key = config.auth.credential;
      if (!config.credentialFields.some((f) => f.key === key)) errors.push(`auth: credential "${key}" is not in credentialFields.`);
    }
    if (config.auth.type === "BASIC") {
      for (const key of [config.auth.userCredential, config.auth.passwordCredential]) {
        if (!config.credentialFields.some((f) => f.key === key)) errors.push(`auth: credential "${key}" is not in credentialFields.`);
      }
    }
    return errors.length ? { ok: false, errors } : { ok: true, config };
  }
  return { ok: false, errors: r.error.issues.map((i) => `${i.path.join(".") || "(setup)"}: ${i.message}`) };
}
