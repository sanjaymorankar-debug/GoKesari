import { createHmac } from "node:crypto";
/**
 * Environment configuration, validated once at process start.
 *
 * Secrets are read here and nowhere else. Nothing in this file may be imported
 * from a Client Component — the values are server-only.
 */
import { z } from "zod";

/** Test-site inbox lists (SMS_MOCK_EMAIL_TO, EMAIL_CODE_COPY_TO): empty, or e-mails separated by commas or spaces. */
const emailListSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || v.split(/[\s,;]+/).filter(Boolean).every((a) => z.string().email().safeParse(a).success), "Use e-mail addresses separated by commas.")
  .optional();

/** "a@x.com, b@y.com" → ["a@x.com", "b@y.com"] (lower-case, no repeats). */
export function emailListFrom(raw: string | undefined | null): string[] {
  return [...new Set((raw ?? "").split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  /**
   * Connection pool ceiling. The database server caps concurrent connections
   * per role (on our own server, gokesari_app at 60 and gokesari_test_app at
   * 40), and exceeding it produces confusing intermittent failures rather
   * than a clean error.
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  /**
   * Seconds an unused pooled connection stays open (0 = until the server
   * drops it). On a quiet site most visitors arrive after the pool has
   * emptied and pay for fresh TLS connections before the first query; on
   * test.gokesari.com that put the home page's origin time at 3-5 s cold
   * against ~0.5 s warm. Raising it keeps connections ready between visits,
   * at the cost of holding them open against the role's connection limit.
   * Default 60 s (database activity report 14-Nov-2026, item 7): at 20 s
   * connections churned and every new one repeats postgres.js's array-type
   * lookup. Since 17-Nov-2026 each site connects to a database on the same
   * server over the local Unix socket, so a fresh connection is cheap and an
   * idle one costs nothing; 60 s is fine, and a longer value is optional.
   */
  DATABASE_IDLE_TIMEOUT_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),

  /**
   * Prepared statements for Drizzle's queries. Drizzle sends every query
   * unprepared, which postgres-js runs as two round trips (describe, then
   * execute); "on" lets each pooled connection prepare a statement once and
   * run it in one round trip afterwards. With a distant database (as before
   * 17-Nov-2026) that halves a page's database wait; on the local socket the
   * gain is small. Keep "off" behind a pooler that does not support prepared
   * statements in transaction mode.
   */
  DATABASE_PREPARED_STATEMENTS: z.enum(["on", "off"]).default("off"),


  // Auth.js
  AUTH_SECRET: z.string().min(1, "AUTH_SECRET is required"),
  AUTH_URL: z.string().url().optional(),
  AUTH_GOOGLE_ID: z.string().optional(),
  AUTH_GOOGLE_SECRET: z.string().optional(),
  /** Email magic-link sign-in (GS-001). Sender address, e.g. "Gokesari <no-reply@gokesari.com>". */
  AUTH_EMAIL_FROM: z.string().optional(),
  /** SMTP connection string, e.g. smtps://user:pass@smtp.host:465. Without it, links go to the console (non-production only). */
  AUTH_EMAIL_SERVER: z.string().optional(),
  /**
   * Test site only (owner, 20 Nov 2026): every outgoing e-mail except sign-in
   * codes goes to this one inbox (testing@gokesari.com on test.gokesari.com),
   * the intended recipient named in the subject. Ignored on gokesari.com.
   * Empty = off.
   */
  EMAIL_REDIRECT_TO: z.union([z.literal(""), z.string().trim().email()]).optional(),
  /**
   * Test site only (owner, 28 Nov 2026): with SMS_PROVIDER=mock, every SMS written to the test outbox
   * (one-time codes included) is also e-mailed to these inboxes (comma-separated), the code in the
   * subject. Since 02 Dec 2026 a mock SMS also goes to the e-mail of the account that owns the number.
   * Ignored on gokesari.com. Empty = off.
   */
  SMS_MOCK_EMAIL_TO: emailListSchema,
  /**
   * Test site only (owner, 02 Dec 2026): a copy of every e-mailed one-time code (sign-in, e-mail check)
   * also goes to these inboxes (comma-separated), the code's own address named in the subject. The original still goes to
   * its own address. Ignored on gokesari.com. Empty = off.
   */
  EMAIL_CODE_COPY_TO: emailListSchema,
  /**
   * Mailbox rotation (owner, 21 Nov 2026; src/server/email/mailbox-pool.ts).
   * Since 30 Nov 2026 (owner) only one-time codes use these mailboxes; every
   * other e-mail goes from AUTH_EMAIL_SERVER (the no-reply address).
   * Hostinger lets each mailbox send about 100 e-mails in any 24 hours, so
   * mail goes out from these mailboxes in turn: each sends up to
   * EMAIL_POOL_DAILY_CAP in a rolling 24 hours, then the next one takes over.
   * The AUTH_EMAIL_SERVER mailbox is the last one tried. Separate entries
   * with spaces or commas. An entry is either a mailbox address, e.g.
   * "code1@gokesari.com code2@gokesari.com", which signs in with
   * EMAIL_POOL_PASSWORD on AUTH_EMAIL_SERVER's host and port, or a full SMTP
   * URL with its own (URL-encoded) password. Empty = no rotation: every
   * e-mail goes through AUTH_EMAIL_SERVER, as before.
   */
  EMAIL_POOL: z.string().optional(),
  /** Password of the EMAIL_POOL mailboxes given as plain addresses. */
  EMAIL_POOL_PASSWORD: z.string().optional(),
  /** E-mails each pool mailbox sends in a rolling 24 hours before the next one is used (Hostinger's limit is 100). */
  EMAIL_POOL_DAILY_CAP: z.coerce.number().int().min(1).max(10_000).default(90),
  /** Reply-To of every e-mail (owner, 30 Nov 2026: mail comes from the no-reply address). Empty = none. */
  EMAIL_REPLY_TO: z.union([z.literal(""), z.string().trim().email()]).optional(),

  // Cashfree. Absent in dev/test, in which case payments run in MOCK mode.
  CASHFREE_APP_ID: z.string().optional(),
  CASHFREE_SECRET_KEY: z.string().optional(),
  CASHFREE_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  /** Cashfree PG refund_speed for refunds GoKesari sends (docs/payments-cashfree-audit-2026-11). Unset = Cashfree's default (STANDARD). */
  CASHFREE_REFUND_SPEED: z.enum(["STANDARD", "INSTANT"]).optional(),
  /**
   * Cashfree Verification Suite (Secure ID) — bank account check (docs/four-features-2026-10, O-7).
   * Its own client id / secret, not the payment keys. The *_APP_ID / *_SECRET_KEY spellings are
   * accepted too, matching the payment keys' names. Optional: without them the ₹1 check is used.
   */
  CASHFREE_VERIFICATION_CLIENT_ID: z.string().optional(),
  CASHFREE_VERIFICATION_CLIENT_SECRET: z.string().optional(),
  CASHFREE_VERIFICATION_APP_ID: z.string().optional(),
  CASHFREE_VERIFICATION_SECRET_KEY: z.string().optional(),
  /** Secure ID public key (PEM) for 2FA by signature; without it Cashfree must have this server's IP whitelisted. */
  CASHFREE_VERIFICATION_PUBLIC_KEY: z.string().optional(),
  /** Defaults to CASHFREE_ENV. */
  CASHFREE_VERIFICATION_ENV: z.enum(["sandbox", "production"]).optional(),

  /**
   * Google Maps Platform — server-side Geocoding API key, used exactly once
   * per shop/address "Confirm location" action (see geocoding.ts). Deliberately
   * a SEPARATE key from NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (the browser-restricted
   * one the map picker loads client-side for Autocomplete/map display) — this
   * one should be IP-restricted, not domain-restricted, since it's never sent
   * to a browser. Absent in dev/test, in which case location capture falls
   * back to manual entry (no map, no verification) rather than failing.
   */
  GOOGLE_MAPS_SERVER_API_KEY: z.string().optional(),

  /**
   * The free OpenStreetMap (Nominatim) server that turns a shopper's detected
   * position into an approximate street address for "Deliver to" and the
   * Nearby screen (24 Oct 2026). Unset: the public nominatim.openstreetmap.org
   * (one request a second, answers cached — its usage policy). Another
   * Nominatim-compatible URL to move off it, or "off" to show only GoKesari's
   * own area names.
   */
  NOMINATIM_URL: z.union([z.literal("off"), z.string().url()]).optional(),

  /**
   * GST/PAN verification providers (marketplace GST-readiness follow-up).
   * No provider is chosen yet — absent in every environment today, so
   * verification runs in self-declared mode (see gst-pan-verification.ts):
   * the shop owner's submission is stored as PENDING_VERIFICATION for an
   * admin to confirm by hand, never silently marked verified. Filling
   * these in later is a config change, not a code change.
   */
  GST_PROVIDER_API_KEY: z.string().optional(),
  PAN_PROVIDER_API_KEY: z.string().optional(),

  /**
   * Seller document verification (PAN, GSTIN, Udyam, FSSAI, Shop Act) — see
   * src/server/kyc/. `mock` makes no network call and is the default for
   * local development and CI. test.gokesari.com runs the vendor's sandbox,
   * gokesari.com its live keys; kycConfigProblem() below refuses any other
   * pairing, so a live key on test or a sandbox key on production fails
   * loudly instead of quietly mis-verifying sellers.
   */
  KYC_PROVIDER: z.enum(["mock", "gridlines", "sandboxco", "idfy"]).default("mock"),
  KYC_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  /** The one host allowed to use KYC_ENV=production (compared with AUTH_URL's host). */
  KYC_PRODUCTION_HOST: z.string().default("gokesari.com"),
  KYC_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(8000),
  GRIDLINES_API_KEY: z.string().optional(),
  /** Only to point at a sandbox host if Gridlines gives one; defaults to the live API host. */
  GRIDLINES_BASE_URL: z.string().url().optional(),
  /**
   * Sandbox.co.in (KYC_PROVIDER=sandboxco): PAN and GSTIN only. Test keys
   * (key_test_…) go with KYC_ENV=sandbox, live keys (key_live_…) with
   * KYC_ENV=production; the host follows KYC_ENV unless SANDBOX_CO_BASE_URL is set.
   */
  SANDBOX_CO_API_KEY: z.string().optional(),
  SANDBOX_CO_API_SECRET: z.string().optional(),
  SANDBOX_CO_BASE_URL: z.string().url().optional(),
  /**
   * Gig worker flow: the secret set on the DigiLocker session webhook in the
   * Sandbox Console (events in.co.sandbox.kyc.digilocker.session.succeeded /
   * .failed, URL <AUTH_URL>/api/webhooks/sandbox-co/digilocker). Without it
   * the webhook is refused and the rider's check is settled by polling alone.
   */
  SANDBOX_CO_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** IDfy, the backup vendor. Its adapter is added if Gridlines is replaced or needs a fallback. */
  IDFY_ACCOUNT_ID: z.string().optional(),
  IDFY_API_KEY: z.string().optional(),

  /**
   * Base64-encoded 32-byte AES-256-GCM key for encrypting PAN numbers at
   * rest. Required before any PAN can be submitted — there is deliberately
   * no fallback to plaintext storage.
   */
  PAN_ENCRYPTION_KEY: z.string().optional(),

  /**
   * Module 1: absolute path of a folder OUTSIDE the web root where product
   * photos are written (random file names, served only through
   * /api/images/{id}). Unset: photos are kept in the database, as before.
   * On Hostinger use a folder in the account's home that a redeploy does not
   * replace, and back it up with the database.
   */
  MEDIA_DIR: z.string().optional(),

  /**
   * Module 2: base64 of a 32-byte AES-256-GCM key for shops' accounting
   * software secrets (Odoo API keys, Zoho refresh tokens). Without it no
   * secret can be saved (never stored in plain text). Separate from
   * PAN_ENCRYPTION_KEY. Back it up: losing it means every shop reconnects.
   */
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
  /**
   * Pico Xpress, the gokesari.com delivery partner (docs/pico-xpress-2026-11). Each site has its own set:
   * test.gokesari.com → https://dev-api.picoxpress.com (Pico staging), gokesari.com → https://api.picoxpress.com.
   * PICO_CLIENT_KEY goes in the clientKey query parameter, PICO_API_KEY (the client secret) in the Authorization
   * header, PICO_WEBHOOK_TOKEN is the secret Pico sends to our webhooks. Never logged; without them Pico is off.
   */
  PICO_BASE_URL: z.string().url().optional(),
  PICO_CLIENT_KEY: z.string().optional(),
  PICO_API_KEY: z.string().optional(),
  PICO_WEBHOOK_TOKEN: z.string().optional(),
  /**
   * Petpooja POS (docs/petpooja-2026-12). The aggregator keys Petpooja issues to GoKesari (one set per site; a
   * restaurant's connection may carry its own), the secret Petpooja sends in our webhook URLs (?token=), and the
   * production API addresses Petpooja gives with the live keys (sandbox connections use the DEV addresses from
   * Petpooja's document). Never logged.
   */
  PETPOOJA_APP_KEY: z.string().optional(),
  PETPOOJA_APP_SECRET: z.string().optional(),
  PETPOOJA_ACCESS_TOKEN: z.string().optional(),
  PETPOOJA_WEBHOOK_SECRET: z.string().optional(),
  PETPOOJA_SAVE_ORDER_URL: z.string().url().optional(),
  PETPOOJA_FETCH_MENU_URL: z.string().url().optional(),
  PETPOOJA_UPDATE_ORDER_STATUS_URL: z.string().url().optional(),
  PETPOOJA_RIDER_STATUS_URL: z.string().url().optional(),
  /** "off" stops running sync jobs straight after commit (tests run the dispatcher themselves). */
  INTEGRATION_AUTODISPATCH: z.enum(["on", "off"]).default("on"),
  /** Module 2: GoKesari's Zoho API client (api-console.zoho.in, server-based), redirect URI <AUTH_URL>/api/integrations/zoho/callback. */
  ZOHO_CLIENT_ID: z.string().optional(),
  ZOHO_CLIENT_SECRET: z.string().optional(),
  /**
   * Module 2: the GST Suvidha Provider for GSTIN look-up, e-invoice (IRN)
   * and e-way bills. `mock` (sandbox-shaped, no network) until a licensed GSP
   * is chosen; gspConfigProblem() applies the same production/sandbox pairing
   * as KYC.
   */
  GSP_PROVIDER: z.enum(["mock"]).default("mock"),
  /**
   * Module 3: SMS and WhatsApp. `none` (default) = not sent. `mock` = written
   * to outbound_test_messages for testers to read at /admin/test-messages
   * (test site only; refused on the production site). Real providers (MSG91
   * DLT for SMS, Meta Cloud API for WhatsApp) are added when chosen.
   *
   * `msg91` (docs/sms-2fa-2026-11): one-time codes only (sign-in second factor,
   * checkout step-up, codes for mobile-only shops), sent through MSG91's flow
   * API with the DLT-approved OTP template below. Other texts (notifications,
   * registration links) have no DLT template, so in this mode they are not
   * sent. Needs MSG91_AUTH_KEY, MSG91_SENDER_ID and MSG91_OTP_TEMPLATE_ID;
   * with any missing, SMS codes report themselves unavailable (msg91ConfigProblem).
   */
  SMS_PROVIDER: z.enum(["none", "mock", "msg91", "smsfortius"]).default("none"),
  /**
   * `smsfortius` (owner, 26-Nov-2026): the owner's DLT-registered SMS vendor, same scope as `msg91` (one-time
   * codes only, with the DLT-approved OTP template). Needs SMSFORTIUS_API_KEY, SMSFORTIUS_SENDER_ID and
   * SMSFORTIUS_OTP_TEMPLATE_ID; with any missing, SMS codes report themselves unavailable.
   */
  /** SMSFortius API key. Server environment only, never in code. */
  SMSFORTIUS_API_KEY: z.string().optional(),
  /** The DLT-registered 6-letter sender header, e.g. GOKSRI. */
  SMSFORTIUS_SENDER_ID: z.string().optional(),
  /** The DLT content-template id of the OTP text (docs/sms-2fa-2026-11/DLT_SETUP.md). */
  SMSFORTIUS_OTP_TEMPLATE_ID: z.string().optional(),
  /** SMSFortius V2 send URL (overridable for tests). */
  SMSFORTIUS_API_URL: z.string().default("https://smsfortius.org/V2/apikey.php"),
  /** MSG91 → API → Auth key. Server environment only, never in code. */
  MSG91_AUTH_KEY: z.string().optional(),
  /** The DLT-registered 6-letter sender header, e.g. GOKSRI. */
  MSG91_SENDER_ID: z.string().optional(),
  /** MSG91 template (flow) id of the DLT-approved OTP text; its variables are ##otp## and ##minutes##. */
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  /** Optional: the DLT content-template id, sent as DLT_TE_ID when the MSG91 template does not carry it. */
  MSG91_DLT_TE_ID: z.string().optional(),
  /** MSG91 flow API URL (overridable for tests). */
  MSG91_API_URL: z.string().default("https://control.msg91.com/api/v5/flow"),
  /**
   * `meta` (docs/smart-shopping-2026-11/FEATURE3_WHATSAPP_ORDERS.md): the
   * Meta WhatsApp Business Cloud API, used by the shop-order alerts (flag
   * whatsapp_shop_orders_enabled). It needs the META_WA_* keys below; with any
   * missing, the feature stays dormant and says why (whatsappMetaConfigProblem).
   * General notifications do not go out on WhatsApp in this mode (they would
   * need their own approved templates): their WhatsApp copies are skipped.
   */
  WHATSAPP_PROVIDER: z.enum(["none", "mock", "meta"]).default("none"),
  /** Meta → WhatsApp → API setup: a permanent System User access token (never a 24-hour test token in production). */
  META_WA_ACCESS_TOKEN: z.string().optional(),
  /** The sending number's Phone number ID (not the phone number itself). */
  META_WA_PHONE_NUMBER_ID: z.string().optional(),
  /** The Meta app's App secret: webhook bodies are signed with it (X-Hub-Signature-256). */
  META_WA_APP_SECRET: z.string().optional(),
  /** Any string we choose; Meta sends it back when the webhook URL is registered (GET hub.verify_token). */
  META_WA_VERIFY_TOKEN: z.string().optional(),
  /** Graph API version, e.g. v23.0. */
  META_WA_API_VERSION: z.string().default("v23.0"),
  /**
   * Test site only (owner, 22 Nov 2026): every WhatsApp message goes to this
   * one number instead (test.gokesari.com: +919175193009), the intended
   * number named in the log. gokesari.com refuses to send WhatsApp at all
   * while it is set (whatsappMetaConfigProblem). Empty = off.
   */
  WHATSAPP_TEST_RECIPIENT: z.string().trim().optional(),
  GSP_ENV: z.enum(["sandbox", "production"]).default("sandbox"),

  // Shared bearer token guarding the daily-order cron endpoint.
  CRON_SECRET: z.string().min(1, "CRON_SECRET is required"),

  // Comma-separated emails bootstrapped to ADMIN on first sign-in.
  BOOTSTRAP_ADMIN_EMAILS: z.string().optional(),

  /**
   * Comma-separated emails re-promoted to ADMIN on every session refresh,
   * not just first sign-in (see permanentBootstrapAdminEmails() below) — for
   * the small number of accounts that must never be lockable-out even by an
   * accidental or malicious role change. SEC-03
   * (docs/gokesari-audit/GOKESARI_AUDIT_FINDINGS.md): this used to be a
   * hard-coded list of personal emails baked into source, which meant
   * revoking one needed editing and redeploying code rather than an
   * operational change. Optional and empty by default — set it on a host to
   * get the stronger guarantee there.
   */
  PERMANENT_ADMIN_EMAILS: z.string().optional(),

  /**
   * docs/rbac §3.1: the Super Admin. While fewer than two admins are active, this account alone may
   * approve a four-eye request; each such approval is marked "single-admin" and e-mailed here.
   */
  SUPER_ADMIN_EMAIL: z.string().trim().toLowerCase().default("ceo@gokesari.com"),

  // Deliveries generated after this local time roll to the next day.
  SUBSCRIPTION_CUTOFF_HOUR: z.coerce.number().int().min(0).max(23).default(20),

  APP_TIMEZONE: z.string().default("Asia/Kolkata"),

  /**
   * Links to this site opening in the installed Android/iOS app (mobile/
   * README.md, "Deep links"). Unset, /.well-known/assetlinks.json and
   * /.well-known/apple-app-site-association answer 404 and links simply open
   * in the browser — nothing else depends on them. test.gokesari.com lists
   * the preview build (com.gokesari.app.preview), gokesari.com the store one.
   */
  MOBILE_ANDROID_PACKAGE: z.string().default("com.gokesari.app"),
  /** Comma-separated SHA-256 signing-certificate fingerprints (Play Console → Test and release → App integrity). */
  MOBILE_ANDROID_CERT_SHA256: z.string().optional(),
  /** Comma-separated `<Apple Team ID>.<bundle id>`, e.g. `ABCDE12345.com.gokesari.app`. */
  MOBILE_IOS_APP_IDS: z.string().optional(),
  /** Signs the pickup QR (rule pickupQr). Required in production; elsewhere AUTH_SECRET is used when unset. */
  PICKUP_QR_SECRET: z.string().min(16).optional(), // batch-2026-10 WS-B
  /** batch-2026-10 WS-E payouts: RazorpayX (key id/secret, the RazorpayX current account number, webhook secret). */
  RAZORPAYX_KEY_ID: z.string().optional(), // batch-2026-10 WS-E
  RAZORPAYX_KEY_SECRET: z.string().optional(), // batch-2026-10 WS-E
  RAZORPAYX_ACCOUNT_NUMBER: z.string().optional(), // batch-2026-10 WS-E
  RAZORPAYX_WEBHOOK_SECRET: z.string().optional(), // batch-2026-10 WS-E
  /** batch-2026-10 WS-E payouts: Cashfree Payouts (separate from the PG keys); webhooks are signed with the client secret. */
  CASHFREE_PAYOUT_CLIENT_ID: z.string().optional(), // batch-2026-10 WS-E
  CASHFREE_PAYOUT_CLIENT_SECRET: z.string().optional(), // batch-2026-10 WS-E
  CASHFREE_PAYOUT_ENV: z.enum(["sandbox", "production"]).default("sandbox"), // batch-2026-10 WS-E
  /**
   * Cashfree Payouts two-factor key (PEM public key from the Payouts dashboard), used instead of IP allow-listing:
   * each request then carries X-Cf-Signature. Unset = no signature header (the server's IP must be allow-listed).
   * A PEM pasted on one line with "\n" for its line breaks is accepted.
   */
  CASHFREE_PAYOUT_PUBLIC_KEY: z.string().optional(),
  /**
   * "true" once the Cashfree Payouts contract tests have passed against Cashfree (sandbox workflow and the ₹1 live
   * test). Until then no rule (payouts, riderPayouts, dealerAutoPayout) may send money through CASHFREE.
   */
  CASHFREE_PAYOUTS_CONTRACT_VERIFIED: z.enum(["true", "false"]).optional(),
  /** batch-2026-10 WS-E: signing secret of the simulated payout webhooks (defaults to one derived from AUTH_SECRET). */
  PAYOUT_SANDBOX_WEBHOOK_SECRET: z.string().optional(), // batch-2026-10 WS-E
  /** GS1 India DataKart API (F9.1.2): base URL and key from the agreement; unset = mock (never in production). */
  GS1_DATAKART_BASE_URL: z.string().url().optional(), // batch-2026-10 WS-D
  GS1_DATAKART_API_KEY: z.string().optional(), // batch-2026-10 WS-D
  /** S3-compatible object store for imported product images (F9.1.4); used only with rule objectStore.s3Enabled. */
  OBJECT_STORE_ENDPOINT: z.string().url().optional(), // batch-2026-10 WS-D
  OBJECT_STORE_BUCKET: z.string().optional(), // batch-2026-10 WS-D
  OBJECT_STORE_REGION: z.string().optional(), // batch-2026-10 WS-D
  OBJECT_STORE_ACCESS_KEY_ID: z.string().optional(), // batch-2026-10 WS-D
  OBJECT_STORE_SECRET_ACCESS_KEY: z.string().optional(), // batch-2026-10 WS-D
  /** Expo access token for the push service (rule push.provider = expo); only needed with Expo's enhanced push security. */
  EXPO_ACCESS_TOKEN: z.string().optional(), // batch-2026-10 WS-F

  // batch-2026-10 WS-A — direct online payment (docs/payments-gateway-2026-10.md).
  /** Which gateway takes online payments for orders. SANDBOX (default) is in-process: tests and staging only. */
  PAYMENT_GATEWAY: z.enum(["SANDBOX", "CASHFREE", "RAZORPAY", "PHONEPE", "HDFC"]).default("SANDBOX"), // batch-2026-10 WS-A
  /** Sandbox webhook HMAC secret. Unset: a fixed test secret (refused in production). */
  PAYMENT_WEBHOOK_SECRET_SANDBOX: z.string().optional(), // batch-2026-10 WS-A
  /** Cashfree PG webhook secret. Unset: CASHFREE_SECRET_KEY (Cashfree signs webhooks with the API secret). */
  PAYMENT_WEBHOOK_SECRET_CASHFREE: z.string().optional(), // batch-2026-10 WS-A
  RAZORPAY_KEY_ID: z.string().optional(), // batch-2026-10 WS-A
  RAZORPAY_KEY_SECRET: z.string().optional(), // batch-2026-10 WS-A
  /** Razorpay dashboard → Webhooks → secret. */
  PAYMENT_WEBHOOK_SECRET_RAZORPAY: z.string().optional(), // batch-2026-10 WS-A
  PHONEPE_MERCHANT_ID: z.string().optional(), // batch-2026-10 WS-A
  PHONEPE_SALT_KEY: z.string().optional(), // batch-2026-10 WS-A
  PHONEPE_SALT_INDEX: z.string().optional(), // batch-2026-10 WS-A
  PHONEPE_ENV: z.enum(["sandbox", "production"]).default("sandbox"), // batch-2026-10 WS-A
  // HDFC Bank SmartGateway (src/server/payments/gateway/hdfc.ts). Values from the HDFC dashboard / onboarding kit.
  /** UAT https://smartgateway.hdfcuat.bank.in, or the production URL HDFC gives at go-live. A UAT URL is refused on gokesari.com. */
  HDFC_BASE_URL: z.string().url().optional(),
  /** GoKesari Health Prime call tracking: HMAC secret of the telephony provider's webhook (docs/health). */
  HEALTH_TELEPHONY_WEBHOOK_SECRET: z.string().min(16).optional(),
  HDFC_MERCHANT_ID: z.string().optional(),
  HDFC_API_KEY: z.string().optional(),
  /** The payment page client id (kit: PAYMENT_PAGE_CLIENT_ID). */
  HDFC_PAYMENT_PAGE_CLIENT_ID: z.string().optional(),
  /** Signs the customer's return (kit: RESPONSE_KEY). Only checked and logged; the state comes from the order API. */
  HDFC_RESPONSE_KEY: z.string().optional(),
  /** HDFC dashboard → Webhooks → Basic auth username / password. */
  HDFC_WEBHOOK_USERNAME: z.string().optional(),
  HDFC_WEBHOOK_PASSWORD: z.string().optional(),
  /** Public origin used in gateway return / webhook URLs, e.g. https://test.gokesari.com. Falls back to AUTH_URL. */
  PAYMENT_PUBLIC_BASE_URL: z.string().url().optional(), // batch-2026-10 WS-A
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (cached) return cached;

  // Treat an empty variable (`FOO=` in a .env file) as unset. Otherwise an
  // optional secret becomes "" rather than undefined, and `??` fallbacks
  // silently fail to trigger.
  const raw: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    raw[key] = value === "" ? undefined : value;
  }

  const parsed = serverEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/**
 * Cashfree Verification Suite keys stored under a name other than the
 * CASHFREE_VERIFICATION_* ones above (the host's settings are the owner's
 * choice): CASHFREE_CLIENT_ID / CASHFREE_CLIENT_SECRET (Cashfree's own labels
 * for these keys), else the first pair of names like
 * CASHFREE…VERIF…_ID / CASHFREE…VERIF…_SECRET (also VRS, SECURE_ID, BAV, KYC;
 * CF_ for CASHFREE). Returns the names it used, never logged with the values.
 */
export function findCashfreeVerificationKeys(
  source: Record<string, string | undefined> = process.env,
): { idName: string; secretName: string; clientId: string; clientSecret: string } | null {
  const set = (name: string) => (source[name] ? name : null);
  if (set("CASHFREE_CLIENT_ID") && set("CASHFREE_CLIENT_SECRET")) {
    return { idName: "CASHFREE_CLIENT_ID", secretName: "CASHFREE_CLIENT_SECRET", clientId: source.CASHFREE_CLIENT_ID!, clientSecret: source.CASHFREE_CLIENT_SECRET! };
  }
  const names = Object.keys(source).filter((k) => source[k]).sort();
  const looksLike = /^(CASHFREE|CF)_?\w*(VERIF|VRS|SECURE_?ID|BAV|KYC)\w*$/i;
  const idName = names.find((k) => looksLike.test(k) && /_(CLIENT_?ID|APP_?ID|ID)$/i.test(k));
  const secretName = names.find((k) => looksLike.test(k) && /_(CLIENT_?SECRET|SECRET_?KEY|SECRET)$/i.test(k));
  return idName && secretName ? { idName, secretName, clientId: source[idName]!, clientSecret: source[secretName]! } : null;
}

/** True when real Cashfree credentials are configured. */
export function isPaymentGatewayLive(): boolean {
  const env = getEnv();
  return Boolean(env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY);
}

/** Cashfree's API base URL for the configured environment. */
export function cashfreeApiBase(): string {
  return getEnv().CASHFREE_ENV === "production"
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
}

/**
 * Which kind of site this server is (docs/payments-cashfree-audit-2026-11):
 * "production" = gokesari.com, "test" = any other deployed production build
 * (test.gokesari.com), "local" = development and the test suite.
 */
export function deployedSiteKind(env: ServerEnv = getEnv()): "production" | "test" | "local" {
  if (isProductionSite(env)) return "production";
  return env.NODE_ENV === "production" ? "test" : "local";
}

/** What Cashfree PG keys look like: sandbox app ids start with TEST, secrets carry _test_ / _prod_. */
export function cashfreeKeyKind(appId: string | undefined, secret: string | undefined): "sandbox" | "production" | "unknown" {
  if (/^TEST/i.test(appId ?? "") || /^cfsk_ma_test_/i.test(secret ?? "")) return "sandbox";
  if (/^cfsk_ma_prod_/i.test(secret ?? "")) return "production";
  return "unknown";
}

/**
 * A Cashfree set-up that would move pretend money on gokesari.com, or real
 * money on test.gokesari.com: the sandbox (environment or keys) on the
 * production site, or production on the test site. Null when it is safe.
 * Local development and the test suite are never refused.
 */
export function cashfreeEnvProblem(product: "pg" | "payouts" | "verification", env: ServerEnv = getEnv()): string | null {
  const site = deployedSiteKind(env);
  if (site === "local") return null;
  const mode =
    product === "pg" ? env.CASHFREE_ENV : product === "payouts" ? env.CASHFREE_PAYOUT_ENV : (env.CASHFREE_VERIFICATION_ENV ?? env.CASHFREE_ENV);
  const label = product === "pg" ? "CASHFREE_ENV" : product === "payouts" ? "CASHFREE_PAYOUT_ENV" : "CASHFREE_VERIFICATION_ENV";
  const keys = product === "pg" ? cashfreeKeyKind(env.CASHFREE_APP_ID, env.CASHFREE_SECRET_KEY) : "unknown";
  if (site === "production") {
    if (mode !== "production") return `${label} is "${mode}" on the production site; it must be "production".`;
    if (keys === "sandbox") return "Sandbox (TEST) Cashfree keys are set on the production site.";
    return null;
  }
  if (mode === "production") return `${label} is "production" on the test site; it must be "sandbox" so no real money moves.`;
  if (keys === "production") return "Production Cashfree keys are set on the test site.";
  return null;
}

/** Optional refund speed sent with Cashfree PG refunds (INSTANT must be switched on by Cashfree first). Unset: Cashfree's default, STANDARD. */
export function cashfreeRefundSpeed(): "STANDARD" | "INSTANT" | null {
  return getEnv().CASHFREE_REFUND_SPEED ?? null;
}

/** True when the server-side Geocoding key is configured. */
export function isGeocodingConfigured(): boolean {
  return Boolean(getEnv().GOOGLE_MAPS_SERVER_API_KEY);
}

export function isGstProviderConfigured(): boolean {
  return Boolean(getEnv().GST_PROVIDER_API_KEY);
}

export function isPanProviderConfigured(): boolean {
  return Boolean(getEnv().PAN_PROVIDER_API_KEY);
}

/**
 * Why seller-document verification must not run with the current settings,
 * or null when it may. Checked on every verification call rather than at
 * boot, so a KYC misconfiguration stops verification (documents wait in
 * PENDING) without taking the whole site down.
 */
export function kycConfigProblem(env: ServerEnv = getEnv()): string | null {
  let host = "";
  try {
    host = env.AUTH_URL ? new URL(env.AUTH_URL).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const prodHost = env.KYC_PRODUCTION_HOST.toLowerCase();
  const isProductionHost = host === prodHost || host === `www.${prodHost}`;

  if (isProductionHost && env.KYC_PROVIDER === "mock") {
    return "KYC_PROVIDER=mock is not allowed on the production site.";
  }
  if (isProductionHost && env.KYC_ENV !== "production") {
    return "The production site must use KYC_ENV=production (live vendor keys).";
  }
  if (!isProductionHost && env.KYC_ENV === "production") {
    return `KYC_ENV=production is only allowed on ${prodHost}; this host (${host || "no AUTH_URL"}) must use sandbox keys.`;
  }
  if (env.KYC_PROVIDER === "gridlines" && !env.GRIDLINES_API_KEY) {
    return "KYC_PROVIDER=gridlines needs GRIDLINES_API_KEY.";
  }
  if (env.KYC_PROVIDER === "sandboxco") {
    if (!(env.SANDBOX_CO_API_KEY && env.SANDBOX_CO_API_SECRET)) {
      return "KYC_PROVIDER=sandboxco needs SANDBOX_CO_API_KEY and SANDBOX_CO_API_SECRET.";
    }
    const wanted = env.KYC_ENV === "production" ? "key_live_" : "key_test_";
    if (!env.SANDBOX_CO_API_KEY.startsWith(wanted)) {
      return `KYC_ENV=${env.KYC_ENV} needs a Sandbox.co.in key starting ${wanted}.`;
    }
  }
  if (env.KYC_PROVIDER === "idfy" && !(env.IDFY_ACCOUNT_ID && env.IDFY_API_KEY)) {
    return "KYC_PROVIDER=idfy needs IDFY_ACCOUNT_ID and IDFY_API_KEY.";
  }
  return null;
}

/** Why GST calls through the GSP must not run with these settings, or null. Same host pairing as KYC. */
export function gspConfigProblem(env: ServerEnv = getEnv()): string | null {
  let host = "";
  try {
    host = env.AUTH_URL ? new URL(env.AUTH_URL).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const prodHost = env.KYC_PRODUCTION_HOST.toLowerCase();
  const isProductionHost = host === prodHost || host === `www.${prodHost}`;
  if (isProductionHost && env.GSP_PROVIDER === "mock") return "GSP_PROVIDER=mock is not allowed on the production site.";
  if (isProductionHost && env.GSP_ENV !== "production") return "The production site must use GSP_ENV=production.";
  if (!isProductionHost && env.GSP_ENV === "production") {
    return `GSP_ENV=production is only allowed on ${prodHost}; this host (${host || "no AUTH_URL"}) must use the GSP sandbox.`;
  }
  return null;
}

/** Why SMS / WhatsApp must not send with these settings, or null. The mock never runs on the production site. */
export function messagingConfigProblem(env: ServerEnv = getEnv()): string | null {
  let host = "";
  try {
    host = env.AUTH_URL ? new URL(env.AUTH_URL).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const prodHost = env.KYC_PRODUCTION_HOST.toLowerCase();
  const isProductionHost = host === prodHost || host === `www.${prodHost}`;
  if (isProductionHost && (env.SMS_PROVIDER === "mock" || env.WHATSAPP_PROVIDER === "mock")) {
    return "SMS_PROVIDER / WHATSAPP_PROVIDER=mock is not allowed on the production site.";
  }
  return null;
}

/** Why SMSFortius must not send one-time codes with these settings, or null. Keys come from the environment only. */
export function smsFortiusConfigProblem(env: ServerEnv = getEnv()): string | null {
  if (env.SMS_PROVIDER !== "smsfortius") return `SMS_PROVIDER is "${env.SMS_PROVIDER}", not "smsfortius".`;
  const missing = (["SMSFORTIUS_API_KEY", "SMSFORTIUS_SENDER_ID", "SMSFORTIUS_OTP_TEMPLATE_ID"] as const).filter((key) => !env[key]?.trim());
  if (missing.length > 0) return `Missing ${missing.join(", ")}.`;
  if (!/^[A-Za-z]{6}$/.test(env.SMSFORTIUS_SENDER_ID!.trim())) return "SMSFORTIUS_SENDER_ID must be the 6-letter DLT sender header, e.g. GOKSRI.";
  if (!/^\d{12,25}$/.test(env.SMSFORTIUS_OTP_TEMPLATE_ID!.trim())) return "SMSFORTIUS_OTP_TEMPLATE_ID must be the DLT content template id (digits).";
  return null;
}

/**
 * Why MSG91 must not send one-time codes with these settings, or null
 * (docs/sms-2fa-2026-11). Keys come from the environment only.
 */
export function msg91ConfigProblem(env: ServerEnv = getEnv()): string | null {
  if (env.SMS_PROVIDER !== "msg91") return `SMS_PROVIDER is "${env.SMS_PROVIDER}", not "msg91".`;
  const missing = (["MSG91_AUTH_KEY", "MSG91_SENDER_ID", "MSG91_OTP_TEMPLATE_ID"] as const).filter((key) => !env[key]?.trim());
  if (missing.length > 0) return `Missing ${missing.join(", ")}.`;
  if (!/^[A-Za-z]{6}$/.test(env.MSG91_SENDER_ID!.trim())) return "MSG91_SENDER_ID must be the 6-letter DLT sender header, e.g. GOKSRI.";
  return null;
}

/**
 * Why the Meta WhatsApp provider must not send with these settings, or null
 * (docs/smart-shopping-2026-11/FEATURE3_WHATSAPP_ORDERS.md). Keys come from
 * the environment only. The production site refuses to send while a test
 * recipient is set, so a staging setting copied to gokesari.com can never
 * send every shop's orders to one test phone.
 */
export function whatsappMetaConfigProblem(env: ServerEnv = getEnv()): string | null {
  if (env.WHATSAPP_PROVIDER !== "meta") return `WHATSAPP_PROVIDER is "${env.WHATSAPP_PROVIDER}", not "meta".`;
  const missing = (["META_WA_ACCESS_TOKEN", "META_WA_PHONE_NUMBER_ID", "META_WA_APP_SECRET"] as const).filter((key) => !env[key]?.trim());
  if (missing.length > 0) return `Missing ${missing.join(", ")}.`;
  // Checked here rather than in the schema, so a mistyped value switches WhatsApp off instead of stopping the site.
  if (!/^\d{5,30}$/.test(env.META_WA_PHONE_NUMBER_ID!.trim())) return "META_WA_PHONE_NUMBER_ID must be the numeric Phone number ID from Meta → WhatsApp → API setup.";
  if (!/^v\d+\.\d+$/.test(env.META_WA_API_VERSION.trim())) return `META_WA_API_VERSION "${env.META_WA_API_VERSION}" should look like v23.0.`;
  const testRecipient = env.WHATSAPP_TEST_RECIPIENT?.trim();
  if (testRecipient && !/^\+?[1-9]\d{9,14}$/.test(testRecipient.replace(/[\s-]/g, ""))) {
    return "WHATSAPP_TEST_RECIPIENT must be a full number with country code, e.g. +919175193009.";
  }
  if (testRecipient && isProductionSite(env)) {
    return "WHATSAPP_TEST_RECIPIENT is set on the production site: WhatsApp is refused until it is removed.";
  }
  return null;
}

export function isPanEncryptionConfigured(): boolean {
  return Boolean(getEnv().PAN_ENCRYPTION_KEY);
}

function parseEmailList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Emails re-promoted to ADMIN on every session refresh — see
 * PERMANENT_ADMIN_EMAILS above. Empty unless that variable is set; no
 * hard-coded fallback (SEC-03).
 */
export function permanentBootstrapAdminEmails(): readonly string[] {
  return parseEmailList(getEnv().PERMANENT_ADMIN_EMAILS);
}

/** Emails granted ADMIN on first sign-in — the union of both env-configured lists. */
export function bootstrapAdminEmails(): string[] {
  return Array.from(
    new Set([
      ...permanentBootstrapAdminEmails(),
      ...parseEmailList(getEnv().BOOTSTRAP_ADMIN_EMAILS),
    ]),
  );
}

function parseList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
}

/** The installed apps allowed to open this site's links (see MOBILE_* above). */
export function mobileAppLinkConfig(): {
  androidPackage: string;
  androidCertFingerprints: string[];
  iosAppIds: string[];
} {
  const env = getEnv();
  return {
    androidPackage: env.MOBILE_ANDROID_PACKAGE,
    androidCertFingerprints: parseList(env.MOBILE_ANDROID_CERT_SHA256).map((f) => f.toUpperCase()),
    iosAppIds: parseList(env.MOBILE_IOS_APP_IDS),
  };
}

/**
 * batch-2026-10: gokesari.com (or www.) — the one site where sandboxes, mocks
 * and simulators must never run. Decided by AUTH_URL's host, like bank-account
 * verification and push (test.gokesari.com runs a production build too).
 * Fails safe: a production build with no usable AUTH_URL counts as the
 * production site.
 */
export function isProductionSite(env: ServerEnv = getEnv()): boolean {
  if (env.NODE_ENV !== "production") return false;
  let host = "";
  try {
    host = env.AUTH_URL ? new URL(env.AUTH_URL).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  if (!host) return true;
  const prod = env.KYC_PRODUCTION_HOST.toLowerCase();
  return host === prod || host === `www.${prod}`;
}

/** A per-deployment secret for a non-production simulator, derived from AUTH_SECRET and a purpose label. */
export function derivedTestSecret(purpose: string, env: ServerEnv = getEnv()): string {
  return createHmac("sha256", env.AUTH_SECRET).update(`gokesari-test-secret:${purpose}`).digest("hex");
}
