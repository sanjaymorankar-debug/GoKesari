/**
 * Petpooja POS connector (docs/petpooja-2026-12; drizzle/0250_petpooja_connector.sql).
 *
 * A restaurant on Petpooja connects like any shop software (shop_integrations, provider PETPOOJA): the menu
 * comes in through the item sync (integration_item_links). These tables hold what is Petpooja's own:
 *  - petpooja_stores          one row per connection: the restaurant's Petpooja id (restID), the last menu
 *                             Petpooja pushed or we fetched (for order lines: variation ids, tax ids), items
 *                             Petpooja switched off, and a pending "store back on" time;
 *  - petpooja_order_relays    one row per GoKesari order sent to Petpooja: Petpooja's own order id, the last
 *                             status the restaurant gave, rider details for self-delivery;
 *  - petpooja_outbox          calls to make to Petpooja (save order, cancel, rider status), one per dedupe key,
 *                             sent after commit and retried by the every-minute cron;
 *  - petpooja_webhook_events  every call Petpooja made to us (body as received; no card or bank data is ever in it).
 * Shops and orders are referenced without foreign keys, as in the other partner tables: the services check.
 */
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const petpoojaStores = pgTable(
  "petpooja_stores",
  {
    integrationId: uuid("integration_id").primaryKey(),
    shopId: uuid("shop_id").notNull(),
    /** Petpooja's restaurant mapping id (restID / menusharingcode). */
    restId: text("rest_id").notNull(),
    /** The last full menu (Push Menu or Fetch Menu reply), as Petpooja sent it. */
    menu: jsonb("menu").$type<Record<string, unknown>>(),
    menuReceivedAt: ts("menu_received_at"),
    menuSource: text("menu_source").$type<"PUSH" | "FETCH">(),
    /** Item / variation ids Petpooja switched off (Item Off), until switched on again. */
    offItemIds: jsonb("off_item_ids").$type<string[]>().notNull().default([]),
    offAddonIds: jsonb("off_addon_ids").$type<string[]>().notNull().default([]),
    /** Item Off with autoTurnOnTime custom: item id → when it comes back on (restaurant's local time, IST). */
    itemResumeAt: jsonb("item_resume_at").$type<Record<string, string>>().notNull().default({}),
    /** Set when Petpooja turned the store off with a turn_on_time: the every-minute job turns it back on. */
    resumeAt: ts("resume_at"),
    offReason: text("off_reason"),
    /** True while the store is off because Petpooja said so (shops.orders_paused is the switch itself). */
    pausedByPetpooja: boolean("paused_by_petpooja").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("petpooja_stores_rest_idx").on(t.restId), index("petpooja_stores_shop_idx").on(t.shopId)],
);
export type PetpoojaStore = typeof petpoojaStores.$inferSelect;

export const PETPOOJA_RELAY_STATES = ["QUEUED", "SAVED", "FAILED", "CANCELLED"] as const;
export type PetpoojaRelayState = (typeof PETPOOJA_RELAY_STATES)[number];

export const petpoojaOrderRelays = pgTable(
  "petpooja_order_relays",
  {
    orderId: uuid("order_id").primaryKey(),
    shopId: uuid("shop_id").notNull(),
    integrationId: uuid("integration_id").notNull(),
    restId: text("rest_id").notNull(),
    /** Our order number: Petpooja's clientOrderID / orderID in callbacks. */
    clientOrderId: text("client_order_id").notNull(),
    state: text("state").$type<PetpoojaRelayState>().notNull().default("QUEUED"),
    /** Petpooja's own order id from the Save Order reply. */
    petpoojaOrderId: text("petpooja_order_id"),
    /** H (delivery) or P (parcel / pickup). */
    orderType: text("order_type").notNull().default("H"),
    /** 1 = the restaurant delivers itself; 0 = a GoKesari rider. */
    selfDelivery: boolean("self_delivery").notNull().default(false),
    /** Last status from Petpooja's callback (-1, 1, 2, 3, 4, 5, 10). */
    posStatus: text("pos_status"),
    posStatusAt: ts("pos_status_at"),
    cancelReason: text("cancel_reason"),
    minPrepMinutes: integer("min_prep_minutes"),
    riderName: text("rider_name"),
    riderPhone: text("rider_phone"),
    isModified: boolean("is_modified").notNull().default(false),
    lastError: text("last_error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("petpooja_order_relays_client_unique").on(t.restId, t.clientOrderId), index("petpooja_order_relays_shop_idx").on(t.shopId, t.createdAt)],
);
export type PetpoojaOrderRelay = typeof petpoojaOrderRelays.$inferSelect;

export const PETPOOJA_OUTBOX_KINDS = ["SAVE_ORDER", "CANCEL_ORDER", "RIDER_STATUS"] as const;
export type PetpoojaOutboxKind = (typeof PETPOOJA_OUTBOX_KINDS)[number];

export const petpoojaOutbox = pgTable(
  "petpooja_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull(),
    shopId: uuid("shop_id").notNull(),
    kind: text("kind").$type<PetpoojaOutboxKind>().notNull(),
    /** RIDER_STATUS: rider-assigned / rider-arrived / pickedup / delivered; CANCEL_ORDER: the reason. */
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status").$type<"PENDING" | "SENDING" | "SENT" | "FAILED" | "DEAD" | "SKIPPED">().notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
    leaseUntil: ts("lease_until"),
    /** What we sent and what Petpooja answered (keys removed). */
    request: jsonb("request").$type<Record<string, unknown>>(),
    response: jsonb("response").$type<Record<string, unknown>>(),
    lastError: text("last_error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    sentAt: ts("sent_at"),
  },
  (t) => [
    uniqueIndex("petpooja_outbox_dedupe_unique").on(t.dedupeKey),
    index("petpooja_outbox_due_idx").on(t.status, t.nextAttemptAt),
    index("petpooja_outbox_order_idx").on(t.orderId, t.createdAt),
  ],
);
export type PetpoojaOutboxRow = typeof petpoojaOutbox.$inferSelect;

export const petpoojaWebhookEvents = pgTable(
  "petpooja_webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** pushmenu / callback / item_stock / get_store_status / update_store_status */
    action: text("action").notNull(),
    restId: text("rest_id"),
    shopId: uuid("shop_id"),
    orderId: uuid("order_id"),
    body: jsonb("body").$type<Record<string, unknown>>(),
    httpStatus: integer("http_status").notNull(),
    outcome: text("outcome"),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [index("petpooja_webhook_events_rest_idx").on(t.restId, t.receivedAt), index("petpooja_webhook_events_order_idx").on(t.orderId)],
);
export type PetpoojaWebhookEvent = typeof petpoojaWebhookEvents.$inferSelect;
