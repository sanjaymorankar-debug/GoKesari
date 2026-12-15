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

/**
 * Shiprocket Quick — Shiprocket's hyperlocal (rider in minutes) service, from the "Shiprocket Quick API Technical
 * Document" Shiprocket shared with GoKesari (read 09-Dec-2026). Same Shiprocket account and API user as the courier
 * preset, but a rider collects at the shop and drops at the customer's map point (shipping_method "HL").
 *
 *  - Serviceability needs both map points and is_new_hyperlocal=1; the reply lists couriers with `rates` (₹).
 *  - Pickup locations are added with lat/long and is_hyperlocal=1; the address must be at least 10 characters.
 *  - Order create: every item needs `category_name` from a fixed list ({{order.category}}, from the shop type).
 *    COD only up to ₹2,000 order value (coverage.maxCodValuePaise).
 *  - Assignment: shipment_id only. A courier_id is refused for hyperlocal ("Try Assigning Courier via Shiprocket
 *    Quick"); the reply is only "We are processing your request", so the booking starts as SEARCHING and the
 *    rider, AWB and status arrive by webhook, keyed by shipment_id.
 *  - Cancel uses Shiprocket's order id (`ids`), kept from the create reply.
 *  - The document has no tracking call; tracking by shipment id is Shiprocket's general API, used only as a
 *    fallback poll. The webhook is the main source, and it carries the rider's name, phone and location.
 * Shiprocket has no sandbox: never book it on test.gokesari.com.
 */
const SHIPROCKET_QUICK: ConnectorPreset = {
  key: "shiprocket-quick",
  name: "Shiprocket Quick (hyperlocal riders)",
  code: "SHIPROCKET_QUICK",
  kind: "HYPERLOCAL",
  description:
    "Shiprocket's rider-in-minutes service: a rider picks up at the shop and delivers straight to the customer's map point, with live rider location. Cash on delivery only up to ₹2,000.",
  coverage: { codAllowed: true, maxCodValuePaise: 200_000 },
  partnerSideSteps: [
    "In Shiprocket: Settings → API → Add New API User (an e-mail different from your main login). Enter that e-mail and its password under Credentials here. The same API user can serve the Shiprocket courier setup too.",
    "Ask Shiprocket to switch on Shiprocket Quick (hyperlocal) for the account.",
    "In Shiprocket: Settings → API → Webhooks → paste this partner's webhook URL, turn the toggle on, and set the security token to the webhook secret entered here (Shiprocket sends it as x-api-key).",
    "Recharge the Shiprocket wallet; rides are charged to it (a low wallet refuses the assignment).",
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
      // Tokens last 10 days; renewed a day early (and after any 401).
      ttlMinutes: 9 * 24 * 60,
      header: "Authorization",
      prefix: "Bearer ",
    },
    constants: { lengthCm: 20, breadthCm: 15, heightCm: 10, fallbackEmail: "orders@gokesari.com" },
    operations: {
      quote: {
        name: "hyperlocal serviceability",
        method: "GET",
        path: "/v1/external/courier/serviceability",
        query: {
          pickup_postcode: "{{pickup.pincode}}",
          delivery_postcode: "{{drop.pincode}}",
          is_new_hyperlocal: 1,
          lat_from: "{{pickup.lat}}",
          long_from: "{{pickup.lng}}",
          lat_to: "{{drop.lat}}",
          long_to: "{{drop.lng}}",
        },
        result: { listPath: "data", fee: "rates", feeUnit: "RUPEES", serviceName: "courier_name" },
      },
      registerPickup: {
        name: "add hyperlocal pickup location",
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
          lat: "{{pickup.lat}}",
          long: "{{pickup.lng}}",
          is_hyperlocal: 1,
        },
        idPath: "pickup_id",
        acceptErrorContaining: ["already exists", "already added"],
      },
      book: {
        retrySafe: false,
        steps: [
          {
            name: "create hyperlocal order",
            method: "POST",
            path: "/v1/external/orders/create/adhoc",
            body: {
              order_id: "{{order.reference}}",
              order_date: "{{order.date}}",
              pickup_location: "{{pickup.locationName}}",
              billing_customer_name: "{{drop.name}}",
              billing_last_name: "",
              billing_address: "{{drop.address}}",
              billing_city: "{{drop.city ?? pickup.city}}",
              billing_pincode: "{{drop.pincode}}",
              billing_state: "{{drop.state ?? pickup.state}}",
              billing_country: "India",
              billing_email: "{{drop.email ?? const.fallbackEmail}}",
              billing_phone: "{{drop.phone10}}",
              shipping_is_billing: true,
              order_items: {
                $each: "items",
                $item: { name: "{{item.name}}", category_name: "{{order.category}}", sku: "{{item.sku}}", units: "{{item.units}}", selling_price: "{{item.priceRupees}}", hsn: "{{item.hsn}}" },
              },
              payment_method: "{{order.paymentMethod}}",
              sub_total: "{{order.valueRupees}}",
              length: "{{const.lengthCm}}",
              breadth: "{{const.breadthCm}}",
              height: "{{const.heightCm}}",
              weight: "{{order.weightKg}}",
              shipping_method: "HL",
              latitude: "{{drop.lat}}",
              longitude: "{{drop.lng}}",
            },
            extract: { shipmentId: "shipment_id", partnerOrderId: "order_id" },
          },
          {
            // No courier_id: Shiprocket Quick picks the rider partner itself.
            name: "assign rider",
            method: "POST",
            path: "/v1/external/courier/assign/awb",
            body: { shipment_id: "{{vars.shipmentId}}" },
            okWhen: { path: "success", equals: true },
          },
        ],
        result: { externalRef: "{{vars.shipmentId}}", status: "SEARCHING" },
      },
      track: {
        name: "track by shipment",
        method: "GET",
        path: "/v1/external/courier/track/shipment/{{booking.ref}}",
        // courier_agent_details as seen on the first live delivery (15-Dec-2026); not in the document.
        result: {
          status: "tracking_data.shipment_track[0].current_status",
          riderName: "tracking_data.shipment_track[0].courier_agent_details.rider_name",
          riderPhone: "tracking_data.shipment_track[0].courier_agent_details.rider_contact",
          lat: "tracking_data.shipment_track[0].courier_agent_details.rider_lat",
          lng: "tracking_data.shipment_track[0].courier_agent_details.rider_long",
          eta: "tracking_data.etd",
          etaUnit: "DATETIME",
        },
      },
      cancel: {
        name: "cancel order",
        method: "POST",
        path: "/v1/external/orders/cancel",
        body: { ids: ["{{booking.partnerOrderId}}"], reason: "{{reason ?? 'Cancelled by seller'}}" },
      },
    },
    // The webhook status table in the document (current_status and shipment_status names).
    statusMap: [
      { value: "NEW", status: "SEARCHING" },
      { value: "SEARCHING FOR RIDER", status: "SEARCHING" },
      { value: "RIDER ASSIGNED", status: "ASSIGNED" },
      { value: "OUT FOR PICKUP", status: "ASSIGNED" },
      { value: "RIDER REACHED PICKUP", status: "AT_PICKUP" },
      { value: "RIDER REACHED AT PICKUP", status: "AT_PICKUP" },
      { value: "PICKED UP", status: "PICKED_UP" },
      { value: "OUT FOR DELIVERY", status: "IN_TRANSIT" },
      { value: "RIDER REACHED DROP", status: "IN_TRANSIT" },
      { value: "RIDER REACHED AT DROP", status: "IN_TRANSIT" },
      { value: "DELIVERED", status: "DELIVERED" },
      { value: "RTO OFD", status: "RETURNING" },
      { value: "RTO IN TRANSIT", status: "RETURNING" },
      { value: "RTO DELIVERED", status: "RETURNED" },
      { value: "CANCELED", status: "CANCELLED" },
      { value: "CANCELLED", status: "CANCELLED" },
    ],
    webhook: {
      auth: { type: "HEADER_TOKEN", header: "x-api-key" },
      ref: "shipment_id",
      status: "current_status ?? shipment_status",
      time: "current_timestamp",
      timeFormat: "DD MM YYYY HH:mm:ss",
      riderName: "rider_data.rider_name",
      riderPhone: "rider_data.rider_contact",
      lat: "rider_data.rider_lat",
      lng: "rider_data.rider_long",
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

/**
 * Shadowfax Hyperlocal, marketplace model (developer.shadowfax.in/docs/hyperlocal/marketplace, read 02-Dec-2026;
 * owner 02-Dec: "from shop pick up and deliver directly to customer, not to a hub"). A rider collects at the shop
 * and drops at the customer's door by map point — no AWB, no label, no hub. A separate Shadowfax product: its own
 * hosts and its own credentials (sent by Shadowfax by e-mail, not from the SFX 360 portal), plus the merchant
 * code `client_code`. Production also needs our server's address whitelisted at Shadowfax.
 *
 * Serviceability gives `delivery_cost` (incl. GST) and `pickup_eta` / `drop_eta` (minutes); `serviceable: false`
 * with a `reason` (e.g. no free rider) is "not serviceable". The order id is the integer `sfx_order_id`.
 * No documented idempotency window for a repeated `client_order_id`, so a booking is not repeated blindly.
 * Callbacks (POST, JSON) carry `sfx_order_id` + `order_status` and no signature: the webhook secret travels in
 * the URL (?token=…) or in a custom header x-gk-webhook-token that Shadowfax can be asked to send.
 * Shadowfax retries a failed callback every 5 minutes up to 7 times; a repeated status is answered 200.
 */
function shadowfaxHyperlocal(env: "staging" | "production", signIn: "token" | "oauth" = "token"): ConnectorPreset {
  const staging = env === "staging";
  const oauth = signIn === "oauth";
  return {
    key: `shadowfax-hyperlocal${oauth ? "-oauth" : ""}${staging ? "-staging" : ""}`,
    name: `Shadowfax Hyperlocal${oauth ? " – OAuth sign-in" : ""}${staging ? " (test server, for test.gokesari.com)" : ""}`,
    code: staging ? "SHADOWFAX_HL_TEST" : "SHADOWFAX_HL",
    kind: "HYPERLOCAL",
    description:
      "Shadowfax Hyperlocal (marketplace): a Shadowfax rider picks up at the shop and delivers straight to the customer, in minutes, with live rider tracking. No hub, no AWB." +
      (staging ? " Test server: no real rider; move an order with Shadowfax's sandbox calls." : ""),
    coverage: { codAllowed: true },
    partnerSideSteps: [
      oauth
        ? `Ask Shadowfax (account manager) to activate Hyperlocal – Marketplace and e-mail the ${staging ? "staging" : "production"} OAuth client ID, client secret and your client code; enter all three under Credentials here. GoKesari then signs in for a 24-hour token by itself. If Shadowfax gives a fixed API token instead, use the plain "Shadowfax Hyperlocal" setup.`
        : `Ask Shadowfax (account manager) to activate Hyperlocal – Marketplace and e-mail the ${staging ? "staging" : "production"} Hyperlocal API token and your client code; enter both under Credentials here. The SFX 360 courier token does not work here. If Shadowfax gives an OAuth client ID and secret instead, use the "OAuth sign-in" setup.`,
      ...(staging ? [] : ["Ask Shadowfax to whitelist GoKesari's server address 189.72.155.162 for production calls."]),
      "Give Shadowfax this partner's webhook URL followed by ?token=<the webhook secret entered here> as the order status callback (POST). If they can add a custom header instead, the header is x-gk-webhook-token with the same secret.",
      "Set Max distance (km) under Delivery providers & API to the radius you want Shadowfax to cover (e.g. 10).",
    ],
    config: {
      version: 1,
      baseUrl: staging ? "https://hlbackend.staging.shadowfax.in" : "https://api.shadowfax.in",
      credentialFields: [
        ...(oauth
          ? [
              { key: "clientId", label: "OAuth client ID (e-mailed by Shadowfax)", secret: false },
              { key: "clientSecret", label: "OAuth client secret (e-mailed by Shadowfax)", secret: true },
            ]
          : [{ key: "apiToken", label: "Hyperlocal API token (e-mailed by Shadowfax)", secret: true }]),
        { key: "clientCode", label: "Client code (merchant code from Shadowfax)", secret: false },
      ],
      // Quickstart: "Authorization: Token <api token>", or OAuth2 client credentials for a Bearer token valid
      // 24 h (POST /oauth/token/, form-encoded). The token is renewed an hour early, and at once after a 401.
      auth: oauth
        ? {
            type: "LOGIN",
            request: {
              name: "OAuth token",
              method: "POST",
              path: "/oauth/token/",
              bodyType: "FORM",
              body: { client_id: "{{credentials.clientId}}", client_secret: "{{credentials.clientSecret}}", grant_type: "client_credentials" },
            },
            tokenPath: "access_token",
            ttlMinutes: 23 * 60,
            header: "Authorization",
            prefix: "Bearer ",
          }
        : { type: "API_KEY", header: "Authorization", credential: "apiToken", prefix: "Token " },
      constants: {},
      operations: {
        quote: {
          name: "serviceability",
          method: "PUT",
          path: "/api/v1/order-serviceability/",
          body: {
            pickup_latitude: "{{pickup.lat}}",
            pickup_longitude: "{{pickup.lng}}",
            drop_latitude: "{{drop.lat}}",
            drop_longitude: "{{drop.lng}}",
            paid: "{{order.paidText}}",
            order_value: "{{order.valueRupees}}",
            COID: "{{order.reference}}",
            stage_of_check: "pre_order",
          },
          result: { serviceable: "serviceable", fee: "delivery_cost", feeUnit: "RUPEES", eta: "drop_eta", etaUnit: "MINUTES" },
        },
        book: {
          retrySafe: false,
          steps: [
            {
              name: "place order",
              method: "POST",
              path: "/api/v2/orders/",
              body: {
                client_code: "{{credentials.clientCode}}",
                order_details: {
                  client_order_id: "{{order.reference}}",
                  order_value: "{{order.valueRupees}}",
                  paid: "{{order.paidText}}",
                  lm_distance: "{{order.distanceKm}}",
                  // Return to the shop (RTS): the rider may mark the order undelivered and bring the goods
                  // (and any cash) back: CANCELLED_BY_CUSTOMER, then RETURNED_TO_SELLER.
                  allow_undelivered: true,
                  rts_required: true,
                },
                pickup_details: {
                  name: "{{pickup.name}}",
                  contact_number: "{{pickup.phone10}}",
                  address: "{{pickup.address255}}",
                  city: "{{pickup.city ?? drop.city}}",
                  latitude: "{{pickup.lat}}",
                  longitude: "{{pickup.lng}}",
                },
                drop_details: {
                  name: "{{drop.name}}",
                  contact_number: "{{drop.phone10}}",
                  address: "{{drop.address255}}",
                  city: "{{drop.city ?? pickup.city}}",
                  latitude: "{{drop.lat}}",
                  longitude: "{{drop.lng}}",
                },
                order_items: { $each: "items", $item: { id: "{{item.sku}}", name: "{{item.name}}", price: "{{item.priceRupees}}", quantity: "{{item.units}}" } },
              },
              extract: { sfxOrderId: "data.sfx_order_id", trackUrl: "data.track_url", fee: "data.delivery_cost" },
            },
          ],
          // ACCEPTED: Shadowfax is finding a rider; ALLOTTED follows by callback.
          result: { externalRef: "{{vars.sfxOrderId}}", trackingUrl: "{{vars.trackUrl}}", fee: "{{vars.fee}}", feeUnit: "RUPEES", status: "SEARCHING" },
        },
        track: {
          name: "order status",
          method: "GET",
          path: "/api/v2/orders/{{booking.ref}}/status/",
          result: {
            status: "data.status",
            riderName: "data.rider_details.rider_name",
            riderPhone: "data.rider_details.rider_phone",
            trackingUrl: "data.track_url",
          },
        },
        cancel: {
          name: "cancel order",
          method: "PUT",
          path: "/api/v2/orders/{{booking.ref}}/cancel/",
          body: { reason: "{{reason ?? 'Cancelled by seller'}}", user: "Seller" },
        },
      },
      // Shadowfax Hyperlocal order_status (9 values) → GoKesari. ARRIVED, ARRIVED_CUSTOMER_DOORSTEP and
      // RETURNED_TO_SELLER come by callback only.
      statusMap: [
        { value: "ACCEPTED", status: "SEARCHING" },
        { value: "ALLOTTED", status: "ASSIGNED" },
        { value: "ARRIVED", status: "AT_PICKUP" },
        { value: "DISPATCHED", status: "PICKED_UP" },
        { value: "ARRIVED_CUSTOMER_DOORSTEP", status: "IN_TRANSIT" },
        { value: "DELIVERED", status: "DELIVERED" },
        { value: "CANCELLED", status: "CANCELLED" },
        // Refused at the door after pickup: the rider brings the goods (and any cash) back to the shop.
        { value: "CANCELLED_BY_CUSTOMER", status: "RETURNING" },
        { value: "RETURNED_TO_SELLER", status: "RETURNED" },
      ],
      webhook: {
        auth: { type: "HEADER_TOKEN", header: "x-gk-webhook-token" },
        ref: "sfx_order_id",
        status: "order_status",
        riderName: "rider_name",
        riderPhone: "rider_contact",
        lat: "rider_latitude",
        lng: "rider_longitude",
        eta: "drop_eta",
        etaUnit: "MINUTES",
        // CANCELLED sends cancel_reason_text; CANCELLED_BY_CUSTOMER (refused at the door) sends reason_text.
        reason: "cancel_reason_text ?? reason_text",
      },
    },
  };
}

/**
 * Borzo (WeFast India) Business API 1.8 — rider-in-minutes, prepaid ("non-cash") business account
 * (docs/borzo-2026-12/README.md). Checked against Borzo's API 1.8 documentation (borzodelivery.com/in/business-api/doc,
 * read 14-Dec-2026): phones as "91XXXXXXXXXX", money and coordinates as JSON strings, total_weight_kg an integer,
 * `matter` required, cancel-order takes the integer order_id. Run once on Borzo's test server before going live.
 *
 *  - Auth: the API token from the Borzo business account (API section), sent as X-DV-Auth-Token.
 *  - Price: calculate-order with both points; `order.payment_amount` is the total in ₹ (surge included).
 *  - Order: create-order, 2-wheeler (vehicle_type_id 8); point 1 = shop, point 2 = customer. Cash on delivery
 *    is the drop point's `taking_amount`; our order number is the drop point's `client_order_id`.
 *  - Callbacks: `order_changed` / `delivery_changed`, HMAC-SHA256 (hex) of the raw body with the callback key,
 *    in X-DV-Signature. Delivery statuses are finer, so they are read first.
 *  - Cancel: cancel-order with Borzo's order id (₹40 penalty once a rider is assigned).
 */
function borzo(env: "test" | "production"): ConnectorPreset {
  const test = env === "test";
  return {
    key: test ? "borzo-test" : "borzo",
    name: test ? "Borzo (test server, for test.gokesari.com)" : "Borzo (WeFast) riders",
    code: test ? "BORZO_TEST" : "BORZO_API",
    kind: "HYPERLOCAL",
    description:
      "Borzo (WeFast) 2-wheeler riders: picked up at the shop and delivered to the customer's map point, paid from the prepaid Borzo business balance. Pune: ₹54 for the first 2 km, then ₹10 per km, plus surge and 18% GST." +
      (test ? " Test server: no real rider is sent." : ""),
    coverage: { codAllowed: true },
    partnerSideSteps: [
      test
        ? "Register a test client at apitest.borzodelivery.com (Borzo's separate test site), open its API settings and copy the test API token; enter it under Credentials here."
        : "After the test server works, e-mail api.in@borzodelivery.com to have the production Business API switched on; then copy the live API token from the Borzo business account's API settings and enter it under Credentials here.",
      "In the same API section set the callback URL to this partner's webhook URL, and copy Borzo's callback secret key into the webhook secret here.",
      "Top up the prepaid Borzo balance by NEFT; deliveries are charged to it (an empty balance refuses orders).",
      "In the same API section switch on the delivery callback as well as the order callback, so rider steps (at the shop, picked up, delivered) arrive here.",
    ],
    config: {
      version: 1,
      baseUrl: test ? "https://robotapitest-in.borzodelivery.com/api/business/1.8" : "https://robot-in.borzodelivery.com/api/business/1.8",
      credentialFields: [{ key: "apiToken", label: "API token (Borzo business account → API)", secret: true }],
      auth: { type: "API_KEY", header: "X-DV-Auth-Token", credential: "apiToken", prefix: "" },
      constants: { vehicleTypeId: 8 },
      operations: {
        quote: {
          name: "calculate order",
          method: "POST",
          path: "/calculate-order",
          body: {
            matter: "{{order.category}}",
            vehicle_type_id: "{{const.vehicleTypeId}}",
            total_weight_kg: "{{order.weightKgWhole}}",
            points: [
              { address: "{{pickup.address}}", latitude: "{{pickup.latText}}", longitude: "{{pickup.lngText}}", contact_person: { phone: "{{pickup.phone91}}" } },
              {
                address: "{{drop.address}}",
                latitude: "{{drop.latText}}",
                longitude: "{{drop.lngText}}",
                contact_person: { phone: "{{drop.phone91}}" },
                taking_amount: "{{order.codRupeesText}}",
              },
            ],
          },
          result: { fee: "order.payment_amount", feeUnit: "RUPEES", serviceable: "is_successful" },
        },
        book: {
          retrySafe: false,
          steps: [
            {
              name: "create order",
              method: "POST",
              path: "/create-order",
              body: {
                matter: "{{order.category}}",
                vehicle_type_id: "{{const.vehicleTypeId}}",
                total_weight_kg: "{{order.weightKgWhole}}",
                is_client_notification_enabled: false,
                points: [
                  {
                    address: "{{pickup.address}}",
                    latitude: "{{pickup.latText}}",
                    longitude: "{{pickup.lngText}}",
                    contact_person: { name: "{{pickup.name}}", phone: "{{pickup.phone91}}" },
                    note: "GoKesari order {{order.reference}}",
                  },
                  {
                    address: "{{drop.address}}",
                    latitude: "{{drop.latText}}",
                    longitude: "{{drop.lngText}}",
                    contact_person: { name: "{{drop.name}}", phone: "{{drop.phone91}}" },
                    client_order_id: "{{order.reference}}",
                    taking_amount: "{{order.codRupeesText}}",
                  },
                ],
              },
              okWhen: { path: "is_successful", equals: true },
              extract: { orderId: "order.order_id", trackUrl: "order.points[1].tracking_url" },
            },
          ],
          result: { externalRef: "{{vars.orderId}}", trackingUrl: "{{vars.trackUrl}}", status: "SEARCHING" },
        },
        track: {
          name: "order status",
          method: "GET",
          path: "/orders",
          query: { order_id: "{{booking.ref}}" },
          result: {
            status: "orders[0].status",
            riderName: "orders[0].courier.name",
            riderPhone: "orders[0].courier.phone",
            lat: "orders[0].courier.latitude",
            lng: "orders[0].courier.longitude",
          },
        },
        cancel: { name: "cancel order", method: "POST", path: "/cancel-order", body: { order_id: "{{booking.refNumber}}" } },
      },
      // Borzo API 1.8 "Status model": order statuses (new, available, active, completed, reactivated, canceled…)
      // and delivery statuses (planned, courier_assigned, courier_at_pickup, parcel_picked_up, finished, return_…).
      // "delayed", "draft", "invalid", "deleted" and "reattempt_…" are left out on purpose: reported, never applied.
      statusMap: [
        { value: "new", status: "SEARCHING" },
        { value: "available", status: "SEARCHING" },
        { value: "reactivated", status: "SEARCHING" },
        { value: "planned", status: "SEARCHING" },
        { value: "courier_assigned", status: "ASSIGNED" },
        { value: "active", status: "ASSIGNED" },
        { value: "courier_departed", status: "ASSIGNED" },
        { value: "courier_at_pickup", status: "AT_PICKUP" },
        { value: "parcel_picked_up", status: "PICKED_UP" },
        { value: "courier_arrived", status: "IN_TRANSIT" },
        { value: "finished", status: "DELIVERED" },
        { value: "completed", status: "DELIVERED" },
        { value: "return_planned", status: "RETURNING" },
        { value: "return_courier_assigned", status: "RETURNING" },
        { value: "return_courier_departed", status: "RETURNING" },
        { value: "return_courier_picked_up", status: "RETURNING" },
        { value: "return_finished", status: "RETURNED" },
        { value: "canceled", status: "CANCELLED" },
        { value: "cancelled", status: "CANCELLED" },
      ],
      webhook: {
        auth: { type: "HMAC_SHA256", header: "X-DV-Signature", encoding: "hex", prefix: "" },
        ref: "order.order_id ?? delivery.order_id",
        status: "delivery.status ?? order.status",
        time: "event_datetime",
        timeFormat: "ISO",
        riderName: "order.courier.name",
        riderPhone: "order.courier.phone",
        lat: "order.courier.latitude",
        lng: "order.courier.longitude",
      },
    },
  };
}

export const CONNECTOR_PRESETS: readonly ConnectorPreset[] = [
  SHIPROCKET,
  SHIPROCKET_QUICK,
  shadowfax("production"),
  shadowfax("staging"),
  shadowfaxHyperlocal("production"),
  shadowfaxHyperlocal("staging"),
  shadowfaxHyperlocal("production", "oauth"),
  shadowfaxHyperlocal("staging", "oauth"),
  borzo("production"),
  borzo("test"),
  HYPERLOCAL_TEMPLATE,
];

export function presetByKey(key: string): ConnectorPreset | null {
  return CONNECTOR_PRESETS.find((p) => p.key === key) ?? null;
}
