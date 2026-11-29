/**
 * Ready-made partner setups an admin can start from (Admin → Delivery → Partners → Add partner)
 * (docs/delivery-partner-hub-2026-11). Each is only a starting point: the admin reviews it, a second admin
 * approves it, and it can be changed later without code.
 *
 * Shiprocket: endpoints from apidocs.shiprocket.in (read 29-Nov-2026). Shiprocket has no sandbox — every call
 * with real credentials changes the real account — so the partner row is PRODUCTION-only and is never used
 * on test.gokesari.com. Status names: the four in Shiprocket's webhook sample (MANIFEST GENERATED, PICKED UP,
 * SHIPPED, IN TRANSIT) plus Shiprocket's usual shipment statuses; confirm the full list with Shiprocket and
 * add any missing one in the status table (an unknown status is reported, never applied).
 */
import type { z } from "zod";

import type { DeliveryProviderCoverage, DeliveryProviderKind } from "@/server/db/hdms-schema";

import type { connectorConfigSchema } from "./config";

export interface ConnectorPreset {
  key: string;
  name: string;
  /** Suggested partner code. */
  code: string;
  kind: DeliveryProviderKind;
  description: string;
  /** Pass to parseConnectorConfig before use. */
  config: z.input<typeof connectorConfigSchema>;
  coverage: DeliveryProviderCoverage;
  /** Shown next to the setup: what the admin still has to do at the partner's end. */
  partnerSideSteps: string[];
}

const SHIPROCKET: ConnectorPreset = {
  key: "shiprocket",
  name: "Shiprocket",
  code: "SHIPROCKET",
  kind: "COURIER",
  description:
    "Courier aggregator (Delhivery, Blue Dart, Xpressbees, Ekart…). PIN code to PIN code, delivered in days. Each courier Shiprocket offers is compared on its own price.",
  coverage: { codAllowed: true },
  partnerSideSteps: [
    "In Shiprocket: Settings → API → Add New API User (an e-mail different from your main login). Enter that e-mail and its password under Credentials here.",
    "In Shiprocket: Settings → API → Webhooks → paste this partner's webhook URL, turn it on, and set the security token to the webhook secret entered here (sent as x-api-key).",
    "Recharge the Shiprocket wallet; bookings are charged to it.",
  ],
  config: {
    version: 1,
    baseUrl: "https://apiv2.shiprocket.in",
    credentialFields: [
      { key: "email", label: "API user e-mail", secret: false },
      { key: "password", label: "API user password", secret: true },
    ],
    auth: {
      type: "LOGIN",
      request: { name: "sign in", method: "POST", path: "/v1/external/auth/login", body: { email: "{{credentials.email}}", password: "{{credentials.password}}" } },
      tokenPath: "token",
      // Shiprocket tokens last 10 days; renewed a day early (and after any 401).
      ttlMinutes: 9 * 24 * 60,
      header: "Authorization",
      prefix: "Bearer ",
    },
    constants: { lengthCm: 20, breadthCm: 15, heightCm: 10, fallbackEmail: "orders@gokesari.com" },
    operations: {
      quote: {
        name: "courier serviceability",
        method: "GET",
        path: "/v1/external/courier/serviceability/",
        query: {
          pickup_postcode: "{{pickup.pincode}}",
          delivery_postcode: "{{drop.pincode}}",
          cod: "{{order.cod}}",
          weight: "{{order.weightKg}}",
          declared_value: "{{order.valueRupees}}",
        },
        result: {
          listPath: "data.available_courier_companies",
          fee: "rate",
          feeUnit: "RUPEES",
          eta: "estimated_delivery_days",
          etaUnit: "DAYS",
          serviceId: "courier_company_id",
          serviceName: "courier_name",
        },
      },
      registerPickup: {
        name: "add pickup location",
        method: "POST",
        path: "/v1/external/settings/company/addpickup",
        nameTemplate: "GK-{{pickup.shopCode}}",
        body: {
          pickup_location: "{{pickup.locationName}}",
          name: "{{pickup.name}}",
          email: "{{pickup.email ?? const.fallbackEmail}}",
          phone: "{{pickup.phone10}}",
          address: "{{pickup.address}}",
          city: "{{pickup.city}}",
          state: "{{pickup.state}}",
          country: "India",
          pin_code: "{{pickup.pincode}}",
        },
        acceptErrorContaining: ["already exists", "already added"],
      },
      book: {
        retrySafe: false,
        steps: [
          {
            name: "create order",
            method: "POST",
            path: "/v1/external/orders/create/adhoc",
            body: {
              order_id: "{{order.reference}}",
              order_date: "{{order.date}}",
              pickup_location: "{{pickup.locationName}}",
              billing_customer_name: "{{drop.name}}",
              billing_last_name: "",
              billing_address: "{{drop.address}}",
              billing_city: "{{drop.city}}",
              billing_pincode: "{{drop.pincode}}",
              billing_state: "{{drop.state}}",
              billing_country: "India",
              billing_email: "{{drop.email ?? const.fallbackEmail}}",
              billing_phone: "{{drop.phone10}}",
              shipping_is_billing: true,
              order_items: { $each: "items", $item: { name: "{{item.name}}", sku: "{{item.sku}}", units: "{{item.units}}", selling_price: "{{item.priceRupees}}", hsn: "{{item.hsn}}" } },
              payment_method: "{{order.paymentMethod}}",
              sub_total: "{{order.valueRupees}}",
              length: "{{const.lengthCm}}",
              breadth: "{{const.breadthCm}}",
              height: "{{const.heightCm}}",
              weight: "{{order.weightKg}}",
            },
            extract: { shipmentId: "shipment_id", partnerOrderId: "order_id" },
          },
          {
            name: "assign AWB",
            method: "POST",
            path: "/v1/external/courier/assign/awb",
            body: { shipment_id: "{{vars.shipmentId}}", courier_id: "{{service.id}}" },
            extract: { awb: "response.data.awb_code", courierName: "response.data.courier_name" },
          },
          {
            name: "request pickup",
            method: "POST",
            path: "/v1/external/courier/generate/pickup",
            body: { shipment_id: ["{{vars.shipmentId}}"] },
            extract: { pickupDate: "response.pickup_scheduled_date" },
          },
          {
            name: "generate label",
            method: "POST",
            path: "/v1/external/courier/generate/label",
            body: { shipment_id: ["{{vars.shipmentId}}"] },
            extract: { labelUrl: "label_url" },
          },
        ],
        result: {
          externalRef: "{{vars.awb}}",
          labelUrl: "{{vars.labelUrl}}",
          trackingUrl: "https://shiprocket.co/tracking/{{vars.awb}}",
          status: "ASSIGNED",
        },
      },
      track: {
        name: "track by AWB",
        method: "GET",
        path: "/v1/external/courier/track/awb/{{booking.ref}}",
        result: { status: "tracking_data.shipment_track[0].current_status", eta: "tracking_data.etd", etaUnit: "DATETIME" },
      },
      cancel: {
        name: "cancel shipment",
        method: "POST",
        path: "/v1/external/orders/cancel/shipment/awbs",
        body: { awbs: ["{{booking.ref}}"] },
      },
    },
    statusMap: [
      { value: "NEW", status: "ASSIGNED" },
      { value: "AWB ASSIGNED", status: "ASSIGNED" },
      { value: "PICKUP SCHEDULED", status: "ASSIGNED" },
      { value: "PICKUP GENERATED", status: "ASSIGNED" },
      { value: "PICKUP QUEUED", status: "ASSIGNED" },
      { value: "MANIFEST GENERATED", status: "ASSIGNED" },
      { value: "OUT FOR PICKUP", status: "AT_PICKUP" },
      { value: "PICKED UP", status: "PICKED_UP" },
      { value: "SHIPPED", status: "IN_TRANSIT" },
      { value: "IN TRANSIT", status: "IN_TRANSIT" },
      { value: "REACHED AT DESTINATION HUB", status: "IN_TRANSIT" },
      { value: "OUT FOR DELIVERY", status: "IN_TRANSIT" },
      { value: "UNDELIVERED", status: "IN_TRANSIT" },
      { value: "DELAYED", status: "IN_TRANSIT" },
      { value: "DELIVERED", status: "DELIVERED" },
      { value: "CANCELED", status: "CANCELLED" },
      { value: "CANCELLED", status: "CANCELLED" },
      { value: "RTO INITIATED", status: "RETURNING" },
      { value: "RTO IN TRANSIT", status: "RETURNING" },
      { value: "RTO DELIVERED", status: "RETURNED" },
      { value: "LOST", status: "FAILED" },
      { value: "DAMAGED", status: "FAILED" },
      { value: "DESTROYED", status: "FAILED" },
    ],
    webhook: {
      auth: { type: "HEADER_TOKEN", header: "x-api-key" },
      ref: "awb",
      status: "current_status",
      time: "current_timestamp",
      timeFormat: "DD MM YYYY HH:mm:ss",
      eta: "etd",
      etaUnit: "DATETIME",
    },
  },
};

/** A starting point for an on-demand rider partner: replace the paths and fields with the partner's own. */
const HYPERLOCAL_TEMPLATE: ConnectorPreset = {
  key: "hyperlocal-template",
  name: "On-demand rider partner (template)",
  code: "PARTNER_X",
  kind: "HYPERLOCAL",
  description: "Blank template for a rider-in-minutes partner using an API key. Replace every path and field name with the partner's own API document.",
  coverage: { codAllowed: true },
  partnerSideSteps: ["Get the API key, sandbox URL and webhook signing details from the partner.", "Fill in each call from the partner's API document and test it in the test console."],
  config: {
    version: 1,
    baseUrl: "https://api.partner.example",
    credentialFields: [{ key: "apiKey", label: "API key", secret: true }],
    auth: { type: "API_KEY", header: "x-api-key", credential: "apiKey", prefix: "" },
    constants: {},
    operations: {
      quote: {
        method: "POST",
        path: "/v1/quote",
        body: {
          pickup: { lat: "{{pickup.lat}}", lng: "{{pickup.lng}}" },
          drop: { lat: "{{drop.lat}}", lng: "{{drop.lng}}" },
          weight_kg: "{{order.weightKg}}",
        },
        result: { fee: "data.price", feeUnit: "RUPEES", eta: "data.eta_minutes", etaUnit: "MINUTES" },
      },
      book: {
        retrySafe: true,
        steps: [
          {
            method: "POST",
            path: "/v1/orders",
            body: {
              client_order_id: "{{order.reference}}",
              pickup: { name: "{{pickup.name}}", phone: "{{pickup.phone10}}", address: "{{pickup.address}}", lat: "{{pickup.lat}}", lng: "{{pickup.lng}}" },
              drop: { name: "{{drop.name}}", phone: "{{drop.phone10}}", address: "{{drop.address}}", lat: "{{drop.lat}}", lng: "{{drop.lng}}" },
              cod_amount: "{{order.codRupees}}",
            },
            extract: { taskId: "data.id", trackUrl: "data.tracking_url" },
          },
        ],
        result: { externalRef: "{{vars.taskId}}", trackingUrl: "{{vars.trackUrl}}", status: "SEARCHING" },
      },
      track: {
        method: "GET",
        path: "/v1/orders/{{booking.ref}}",
        result: { status: "data.status", riderName: "data.rider.name", riderPhone: "data.rider.phone", lat: "data.rider.lat", lng: "data.rider.lng", eta: "data.eta_minutes" },
      },
      cancel: { method: "POST", path: "/v1/orders/{{booking.ref}}/cancel", body: { reason: "{{reason}}" } },
    },
    statusMap: [
      { value: "searching", status: "SEARCHING" },
      { value: "assigned", status: "ASSIGNED" },
      { value: "at_pickup", status: "AT_PICKUP" },
      { value: "picked_up", status: "PICKED_UP" },
      { value: "delivered", status: "DELIVERED" },
      { value: "cancelled", status: "CANCELLED" },
      { value: "failed", status: "FAILED" },
    ],
    webhook: {
      auth: { type: "HMAC_SHA256", header: "x-signature", encoding: "hex", prefix: "" },
      ref: "order_id",
      status: "status",
      time: "timestamp",
      timeFormat: "ISO",
      eventId: "event_id",
      riderName: "rider.name",
      riderPhone: "rider.phone",
      lat: "rider.lat",
      lng: "rider.lng",
    },
  },
};

export const CONNECTOR_PRESETS: readonly ConnectorPreset[] = [SHIPROCKET, HYPERLOCAL_TEMPLATE];

export function presetByKey(key: string): ConnectorPreset | null {
  return CONNECTOR_PRESETS.find((p) => p.key === key) ?? null;
}
