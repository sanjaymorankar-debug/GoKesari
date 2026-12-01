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

/**
 * Shadowfax forward logistics (developer.shadowfax.in, read 01-Dec-2026; calls tried on Shadowfax's staging
 * server the same day). Static token ("Authorization: Token <token>"), one token per environment. A failure
 * comes back as HTTP 200 with message "Failure", hence okWhen. Repeating a client_order_id returns the same
 * AWB under "AWB", so a repeated booking is safe. Shadowfax callbacks carry no signature: the webhook secret
 * travels in the URL (?token=…). The rate calculator quotes any PIN pair; a PIN code Shadowfax does not serve
 * is refused at booking ("Invalid Pickup Pincode …") and the next option is tried — set coverage to avoid it.
 */
function shadowfax(env: "staging" | "production"): ConnectorPreset {
  const staging = env === "staging";
  return {
    key: staging ? "shadowfax-staging" : "shadowfax",
    name: staging ? "Shadowfax (test server, for test.gokesari.com)" : "Shadowfax",
    code: staging ? "SHADOWFAX_TEST" : "SHADOWFAX_FWD",
    kind: "COURIER",
    description:
      "Shadowfax courier (forward logistics, marketplace orders): a Shadowfax rider collects the parcel from the shop; delivered PIN code to PIN code with an AWB and a label." +
      (staging ? " Test server: no real pickup or delivery happens." : ""),
    coverage: { codAllowed: true },
    partnerSideSteps: [
      `In the SFX 360 partner portal (shadowfax360.in) copy the ${staging ? "staging" : "production"} API token and enter it under Credentials here.`,
      "Ask Shadowfax (account manager / partner portal) to set the forward callback URL to this partner's webhook URL followed by ?token=<the webhook secret entered here>, sending at least awb_number, status_id, remarks, rider_name and rider_contact.",
      "Set coverage (PIN code prefixes) to the areas Shadowfax serves for seller pickup; an unserved pickup PIN code is refused at booking.",
    ],
    config: {
      version: 1,
      baseUrl: staging ? "https://dale.staging.shadowfax.in/api" : "https://dale.shadowfax.in/api",
      credentialFields: [{ key: "apiToken", label: "API token (SFX 360 portal)", secret: true }],
      auth: { type: "API_KEY", header: "Authorization", credential: "apiToken", prefix: "Token " },
      constants: {},
      operations: {
        quote: {
          name: "rate calculator",
          method: "POST",
          path: "/v1/clients/rate_calculator/",
          body: { origin_pincode: "{{pickup.pincode}}", destination_pincode: "{{drop.pincode}}", service: "forward", weight: "{{order.weightKg}}" },
          okWhen: { path: "message", equals: "Success" },
          result: { fee: "shipping_rate", feeExtra: "gst", feeUnit: "RUPEES" },
        },
        book: {
          // Shadowfax answers a repeated client_order_id with the AWB it already gave.
          retrySafe: true,
          steps: [
            {
              name: "create order",
              method: "POST",
              path: "/v3/clients/orders/",
              body: {
                order_type: "marketplace",
                customer_details: {
                  name: "{{drop.name}}",
                  contact: "{{drop.phone10}}",
                  address_line_1: "{{drop.address}}",
                  city: "{{drop.city}}",
                  state: "{{drop.state}}",
                  pincode: "{{drop.pincode}}",
                },
                order_details: {
                  client_order_id: "{{order.reference}}",
                  product_value: "{{order.valueRupees}}",
                  payment_mode: "{{order.paymentMode}}",
                  cod_amount: "{{order.codRupees}}",
                  order_service: "Regular",
                  actual_weight: "{{order.weightKg}}",
                },
                pickup_details: {
                  pickup_type: "seller",
                  name: "{{pickup.name}}",
                  contact: "{{pickup.phone10}}",
                  address_line_1: "{{pickup.address}}",
                  city: "{{pickup.city}}",
                  pincode: "{{pickup.pincode}}",
                },
                return_details: {
                  return_type: "seller",
                  name: "{{pickup.name}}",
                  contact: "{{pickup.phone10}}",
                  address_line_1: "{{pickup.address}}",
                  city: "{{pickup.city}}",
                  pincode: "{{pickup.pincode}}",
                },
                product_details: { $each: "items", $item: { sku_name: "{{item.name}}", sku_id: "{{item.sku}}", price: "{{item.priceRupees}}", hsn_code: "{{item.hsn}}" } },
              },
              okWhen: { path: "message", equals: "Success" },
              acceptErrorContaining: ["is already created with AWB"],
              extract: { awb: "data.awb_number", awbExisting: "AWB" },
            },
            {
              name: "shipping label",
              method: "POST",
              path: "/client/generate_label/",
              body: { awb_number: "{{vars.awb ?? vars.awbExisting}}", file_type: "pdf" },
              okWhen: { path: "message", equals: "Success" },
              extract: { labelUrl: "data.label_url" },
            },
          ],
          result: { externalRef: "{{vars.awb ?? vars.awbExisting}}", labelUrl: "{{vars.labelUrl}}", status: "ASSIGNED" },
        },
        track: {
          name: "track by AWB",
          method: "GET",
          path: "/v4/clients/orders/{{booking.ref}}/track/",
          result: { status: "order_details.status", riderName: "order_details.rider_name", riderPhone: "order_details.rider_contact" },
        },
        cancel: {
          name: "cancel by AWB",
          method: "POST",
          path: "/v3/clients/orders/cancel/",
          body: { request_id: "{{booking.ref}}", cancel_remarks: "{{reason}}" },
        },
      },
      // Shadowfax status_id (forward OrderDetails.status, 35 values) → GoKesari.
      statusMap: [
        ...["new", "assigned_for_pickup", "assigned_for_seller_pickup", "seller_initiated_delay", "seller_not_contactable", "pickup_not_attempted", "pickup_on_hold"].map((value) => ({
          value,
          status: "ASSIGNED" as const,
        })),
        { value: "ofp", status: "AT_PICKUP" },
        { value: "picked", status: "PICKED_UP" },
        { value: "received_from_client_warehouse", status: "PICKED_UP" },
        ...["recd_at_rev_hub", "recd_at_fwd_hub", "recd_at_fwd_dc", "pending_inscan", "pincode_updated", "assigned_for_delivery", "ofd", "cid", "nc", "na", "on_hold", "ewb_on_hold", "reopen_ndr"].map(
          (value) => ({ value, status: "IN_TRANSIT" as const }),
        ),
        { value: "delivered", status: "DELIVERED" },
        { value: "partially_delivered", status: "DELIVERED" },
        { value: "cancelled", status: "CANCELLED" },
        { value: "cancelled_by_customer", status: "CANCELLED" },
        // Not in the documented list; Shadowfax staging gives it after our cancel call (01-Dec-2026).
        { value: "cancelled_by_seller", status: "CANCELLED" },
        ...["rts", "rts_in_process", "rts_nd", "rto", "rto_nd"].map((value) => ({ value, status: "RETURNING" as const })),
        { value: "rts_d", status: "RETURNED" },
        { value: "rto_d", status: "RETURNED" },
        { value: "qc_failed", status: "FAILED" },
        { value: "lost", status: "FAILED" },
      ],
      webhook: {
        auth: { type: "HEADER_TOKEN", header: "x-gk-webhook-token" },
        ref: "awb_number",
        status: "status_id",
        riderName: "rider_name",
        riderPhone: "rider_contact",
        reason: "remarks",
      },
      // Return pickups (Shadowfax reverse logistics): customer → shop ("return to seller"). Tried on Shadowfax
      // staging 01-Dec-2026: create, repeat (same AWB), track. Quality check at the door is off (the shop inspects).
      reverse: {
        quote: {
          name: "return rate calculator",
          method: "POST",
          path: "/v1/clients/rate_calculator/",
          body: { origin_pincode: "{{pickup.pincode}}", destination_pincode: "{{drop.pincode}}", service: "reverse", weight: "{{order.weightKg}}" },
          okWhen: { path: "message", equals: "Success" },
          result: { fee: "shipping_rate", feeExtra: "gst", feeUnit: "RUPEES" },
        },
        book: {
          // A repeated client_order_id returns the same AWB (tried on staging).
          retrySafe: true,
          steps: [
            {
              name: "place return pickup",
              method: "POST",
              path: "/v1/clients/pickup/orders/",
              body: {
                customer_details: {
                  name: "{{pickup.name}}",
                  contact: "{{pickup.phone10}}",
                  address: "{{pickup.address}}",
                  city: "{{pickup.city}}",
                  state: "{{pickup.state}}",
                  pincode: "{{pickup.pincode}}",
                },
                return_details: {
                  return_type: "seller",
                  name: "{{drop.name}}",
                  contact: "{{drop.phone10}}",
                  address: "{{drop.address}}",
                  city: "{{drop.city}}",
                  pincode: "{{drop.pincode}}",
                },
                order_details: {
                  client_order_id: "{{order.reference}}",
                  price: "{{order.valueRupees}}",
                  total_amount: "{{order.valueRupees}}",
                  actual_weight: "{{order.weightKg}}",
                },
                sku_details: {
                  $each: "items",
                  $item: { sku_name: "{{item.name}}", sku_id: "{{item.sku}}", price: "{{item.priceRupees}}", hsn_code: "{{item.hsn}}", return_reason: "{{item.reason}}", qc_required: false },
                },
              },
              okWhen: { path: "message", equals: "Success" },
              extract: { awb: "data.awb_number", awbExisting: "client_request_id" },
            },
          ],
          result: { externalRef: "{{vars.awb ?? vars.awbExisting}}", status: "ASSIGNED" },
        },
        track: {
          name: "track return pickup",
          method: "GET",
          path: "/v4/clients/requests/{{booking.ref}}",
          // Reverse tracking gives display names ("Out For Pickup"); callbacks give status ids ("ofp").
          result: { status: "status" },
        },
        cancel: {
          name: "cancel return pickup",
          method: "POST",
          path: "/v2/clients/requests/mark_cancel",
          body: { request_id: "{{booking.ref}}", cancel_remarks: "{{reason}}" },
        },
        statusMap: [
          // Waiting for the pickup (failed attempts are retried by Shadowfax).
          ...["new", "assigned_for_pickup", "Assigned", "cid", "nc", "Not Contactable", "na", "Not Attempted", "on_hold", "On Hold", "reopen"].map((value) => ({
            value,
            status: "ASSIGNED" as const,
          })),
          { value: "ofp", status: "AT_PICKUP" },
          { value: "Out For Pickup", status: "AT_PICKUP" },
          { value: "picked", status: "PICKED_UP" },
          // On the way back to the shop.
          ...[
            "recd_at_rev_hub",
            "Received",
            "recd_at_dc",
            "Received at Return DC",
            "Pending Inscan",
            "pending_inscan",
            "Item added to Bag",
            "Bag In Transit",
            "Bag Received",
            "Bag Received at Via",
            "Bag in transit for return",
            "rts_in_process",
            "In Transit for RTS",
            "In Transit for RTO",
            "Received at RTS destination hub",
            "Return Shipment Out for Delivery",
            "Return to Seller initiated",
            "rts_nd",
            "rto_nd",
            "Undelivered",
          ].map((value) => ({ value, status: "IN_TRANSIT" as const })),
          { value: "rts_d", status: "DELIVERED" },
          { value: "rto_d", status: "DELIVERED" },
          { value: "Returned To Client", status: "DELIVERED" },
          ...["cancelled", "Cancelled", "cancelled_by_customer", "cancelled_by_seller"].map((value) => ({ value, status: "CANCELLED" as const })),
          ...["qc_failed", "QC Failed", "lost", "Lost"].map((value) => ({ value, status: "FAILED" as const })),
        ],
      },
    },
  };
}

export const CONNECTOR_PRESETS: readonly ConnectorPreset[] = [SHIPROCKET, shadowfax("production"), shadowfax("staging"), HYPERLOCAL_TEMPLATE];

export function presetByKey(key: string): ConnectorPreset | null {
  return CONNECTOR_PRESETS.find((p) => p.key === key) ?? null;
}
