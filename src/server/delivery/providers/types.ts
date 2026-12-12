/**
 * Common contract every external delivery partner adapter implements (docs/hdms-2026-11).
 * Core order code never sees a provider's own fields: adapters translate to and from these shapes.
 */
import type { BookingStatus, DeliveryProviderCode } from "@/server/db/hdms-schema";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface DeliveryParty {
  name: string;
  phone: string;
  address: string;
  pincode: string | null;
  point: GeoPoint;
  /* delivery-partner-hub-2026-11: courier partners need these too. */
  city?: string | null;
  state?: string | null;
  email?: string | null;
}

/** One item of the parcel (courier partners list them on the shipment). */
export interface ShipmentItem {
  name: string;
  sku: string | null;
  units: number;
  pricePaise: number;
  hsn: string | null;
  /** Return pickups (docs/shadowfax-2026-12): why the customer returns this item. */
  reason?: string | null;
}

export interface ShipmentSpec {
  orderNumber: string;
  orderValuePaise: number;
  weightGrams: number;
  /** Cash to collect from the customer (COD), 0 when prepaid. */
  codPaise: number;
  requiresRefrigeration: boolean;
  fragile: boolean;
  itemCount: number;
  items?: ShipmentItem[];
  /** What the parcel holds, in partners' words (./parcel-category.ts); empty = "Others". */
  parcelCategory?: string | null;
}

export interface QuoteRequest {
  pickup: DeliveryParty;
  drop: DeliveryParty;
  shipment: ShipmentSpec;
  distanceM: number;
}

export interface QuoteResult {
  serviceable: boolean;
  feePaise?: number;
  /** Minutes until the parcel reaches the customer, including pickup. */
  etaMinutes?: number;
  reason?: string;
  /** Several services from one partner (e.g. each courier company Shiprocket offers); each is compared on its own. */
  services?: ServiceQuote[];
}

export interface ServiceQuote {
  serviceId: string;
  serviceName: string;
  feePaise: number;
  etaMinutes: number | null;
}

export interface BookRequest extends QuoteRequest {
  /** Sent to the provider so a retried call never books twice. */
  idempotencyKey: string;
  /** The customer's delivery code, if the provider can check it at the door. */
  deliveryOtp?: string | null;
  /* delivery-partner-hub-2026-11 */
  /** The partner's service chosen from the quote (a courier company). */
  serviceId?: string | null;
  serviceName?: string | null;
  /** 1 for the first booking of this order with this partner, 2 after a cancel… (a fresh partner order id). */
  attempt?: number;
  shopId?: string;
  shopCode?: string;
  /** The name the partner knows the shop's pickup point by (registered once). */
  pickupLocationName?: string | null;
}

export interface BookResult {
  externalRef: string;
  status: BookingStatus;
  feePaise?: number;
  etaMinutes?: number;
  trackingUrl?: string | null;
  /* delivery-partner-hub-2026-11 */
  /** Values later calls need (shipment id, AWB…), kept on the booking. */
  externalData?: Record<string, unknown> | null;
  labelUrl?: string | null;
}

export interface TrackResult {
  status: BookingStatus;
  riderName?: string | null;
  riderPhone?: string | null;
  riderLocation?: GeoPoint | null;
  etaMinutes?: number | null;
  failureReason?: string | null;
  finalFeePaise?: number | null;
}

/** One normalised event from a provider webhook. */
export interface ProviderEvent {
  eventId: string;
  externalRef: string;
  status: BookingStatus;
  occurredAt: Date;
  riderName?: string | null;
  riderPhone?: string | null;
  riderLocation?: GeoPoint | null;
  etaMinutes?: number | null;
  reason?: string | null;
  finalFeePaise?: number | null;
}

export interface ProviderContext {
  code: DeliveryProviderCode;
  environment: "SANDBOX" | "PRODUCTION";
  baseUrl: string | null;
  credentials: Record<string, unknown>;
  timeoutMs: number;
  /* delivery-partner-hub-2026-11: the approved API setup (universal connector partners). */
  connector?: import("@/server/delivery/connector/config").ConnectorConfig | null;
  connectorVersion?: number;
  /** Set by callProvider: collects the redacted HTTP exchanges of this attempt into delivery_api_logs.trace. */
  trace?: (entry: import("./trace").TraceEntry) => void;
}

export interface DeliveryProviderAdapter {
  code: DeliveryProviderCode;
  /** False until the provider's official API documentation and sandbox are implemented. */
  integrated: boolean;
  quote(ctx: ProviderContext, req: QuoteRequest): Promise<QuoteResult>;
  book(ctx: ProviderContext, req: BookRequest): Promise<BookResult>;
  /** `data`: what the booking kept from the partner (BookResult.externalData). */
  track(ctx: ProviderContext, externalRef: string, data?: Record<string, unknown> | null): Promise<TrackResult>;
  cancel(ctx: ProviderContext, externalRef: string, reason: string, data?: Record<string, unknown> | null): Promise<{ cancelled: boolean; feePaise?: number }>;
  /** False: a booking must not be repeated after a timeout (multi-step partner APIs). Absent = safe. */
  bookRetrySafe?: boolean;
  /** Checks the webhook signature over the exact raw body. */
  verifyWebhook(rawBody: string, headers: Headers, secret: string | null): boolean;
  parseWebhook(rawBody: string): ProviderEvent[];
  /** delivery-partner-hub-2026-11: registers the shop as a pickup point once (courier partners). */
  registerPickup?(ctx: ProviderContext, req: BookRequest): Promise<{ externalName: string; externalId: string | null }>;
  /**
   * docs/shadowfax-2026-12: return pickups (reverse logistics) — the partner collects goods from the customer
   * (req.pickup) and brings them to the shop (req.drop). Present only when the partner's setup has a reverse
   * section; statuses use the reverse status table.
   */
  reverse?: {
    quote(ctx: ProviderContext, req: QuoteRequest): Promise<QuoteResult>;
    book(ctx: ProviderContext, req: BookRequest): Promise<BookResult>;
    track(ctx: ProviderContext, externalRef: string, data?: Record<string, unknown> | null): Promise<TrackResult>;
    cancel(ctx: ProviderContext, externalRef: string, reason: string, data?: Record<string, unknown> | null): Promise<{ cancelled: boolean }>;
    parseWebhook(rawBody: string): ProviderEvent[];
  };
}

/** Thrown for a call that must not be retried (bad request, refused, not integrated). */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly code: "NOT_INTEGRATED" | "NOT_CONFIGURED" | "TIMEOUT" | "UNAVAILABLE" | "REJECTED" | "CIRCUIT_OPEN" | "BAD_RESPONSE",
    readonly retryable: boolean,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
