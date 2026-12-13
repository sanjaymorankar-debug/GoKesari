/**
 * The site's pages and API routes, read from the checkout (src/app) so a new
 * page or endpoint is covered by the access checks the day it is added. The
 * suite runs from the same commit that is deployed, so the list matches the
 * site under test.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const APP = join(process.cwd(), "src", "app");

function walk(dir: string, name: string, found: string[] = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, name, found);
    else if (entry === name) found.push(full);
  }
  return found;
}

/** "/shops/[slug]" style path of a page.tsx / route.ts (route groups dropped). */
function toPath(file: string) {
  const rel = relative(APP, file).split(sep).slice(0, -1).filter((s) => !/^\(.*\)$/.test(s));
  return "/" + rel.join("/");
}

/** Every page path, e.g. "/", "/admin/orders", "/shops/[slug]". */
export function pagePaths(): string[] {
  return walk(APP, "page.tsx").map(toPath).map((p) => (p === "/" ? "/" : p.replace(/\/$/, ""))).sort();
}

export const isDynamic = (path: string) => path.includes("[");

let pageList: string[] | undefined;

/**
 * The page a link opens ("/shops/anand-dairy?tab=x" → "/shops/[slug]"): a
 * static page first, else the dynamic page with the most fixed segments;
 * null when no page matches.
 */
export function pageRouteOf(link: string): string | null {
  pageList ??= pagePaths();
  const path = link.split(/[?#]/)[0].replace(/(.)\/$/, "$1") || "/";
  if (pageList.includes(path)) return path;
  const segs = path.split("/").filter(Boolean);
  const fixed = (p: string) => p.split("/").filter((s) => s && !s.startsWith("[")).length;
  for (const pattern of pageList.filter(isDynamic).sort((a, b) => fixed(b) - fixed(a))) {
    const parts = pattern.split("/").filter(Boolean);
    const rest = parts.findIndex((s) => s.startsWith("[..."));
    if (rest < 0 ? parts.length !== segs.length : segs.length <= rest) continue;
    if (parts.slice(0, rest < 0 ? parts.length : rest).every((s, i) => s.startsWith("[") || s === segs[i])) return pattern;
  }
  return null;
}

/** A syntactically valid id that exists nowhere, for dynamic segments. */
export const NO_SUCH_ID = "00000000-0000-4000-8000-000000000000";

export function fill(path: string, value = NO_SUCH_ID) {
  return path.replace(/\[\.\.\.[^\]]+\]/g, "x").replace(/\[[^\]]+\]/g, value);
}

/** Every audit action the app records (AUDIT_ACTIONS in src/server/services/audit.ts), read from the checkout. */
export function auditActions(): string[] {
  const src = readFileSync(join(process.cwd(), "src", "server", "services", "audit.ts"), "utf8");
  const block = src.slice(src.indexOf("export const AUDIT_ACTIONS"), src.indexOf("} as const", src.indexOf("export const AUDIT_ACTIONS")));
  return [...new Set([...block.matchAll(/:\s*"([a-z_]+(?:\.[a-z_]+)+)"/g)].map((m) => m[1]))];
}

export interface ApiRoute {
  path: string;
  methods: ("GET" | "POST" | "PUT" | "PATCH" | "DELETE")[];
  file: string;
}

/** Every API route with the HTTP methods its route.ts exports. */
export function apiRoutes(): ApiRoute[] {
  return walk(join(APP, "api"), "route.ts")
    .map((file) => {
      const src = readFileSync(file, "utf8");
      const methods = new Set<string>();
      for (const m of src.matchAll(/export\s+(?:async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) methods.add(m[1]);
      for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
        for (const part of m[1].split(",")) {
          const name = part.trim().split(/\s+as\s+/).pop() ?? "";
          if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(name)) methods.add(name);
        }
      }
      return { path: toPath(file), methods: [...methods] as ApiRoute["methods"], file: relative(process.cwd(), file) };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Pages anyone may open without signing in (the storefront, legal pages, the
 * forms that start a sign-up). Every other page must send a guest to /signin.
 */
export const PUBLIC_PAGES = new Set([
  "/",
  "/account/verify/email", // the e-mailed verification link's landing page (login & auth item 4, 27-Nov-2026): opening it changes nothing; Confirm uses the one-time token; for signed-out people too
  "/account/recover", // account recovery when the mobile and/or e-mail is lost (docs/flows-v3, flags flow_f17 / flow_f18): for signed-out people by design; 404 while the flags are off
  "/favourites", // guests see the hearts kept in their browser (docs/search-brand-barcode-favourites-2026-11); 404 while the flag is off
  "/staff-invite", // an invitation e-mail's landing page: a signed-out visitor signs in here (docs/shop-staff-roles-2026-11)
  "/track", // find an order without signing in (docs/guest-checkout-2026-11); 404 while the guest flags are off
  "/track/[token]", // an order's tracking link: unguessable signed token; a bad one shows "not valid" and nothing else
  "/wa/cart", // a WhatsApp checkout link: anyone with the link sees the lines (docs/customer-whatsapp-2026-11); 404 while the flag is off
  "/about",
  "/bakery", // redirects to /category/BAKERY
  "/dairy", // redirects to /category/DAIRY
  "/categories",
  "/category/[type]",
  "/grocery", // grocery & supermarket sections (docs/grocery-supermarket-2026-12), a public storefront
  "/contact",
  "/delivery-partner/apply", // the rider application starts here; submitting needs sign-in
  "/delivery/[token]", // a customer's delivery link, by unguessable token
  "/grievance",
  "/invite/[code]", // a referral link's closed / expired code: says why (docs/referral-sharing-2026-11)
  "/legal/cookie-policy",
  "/legal/grievance-redressal",
  "/legal/privacy-policy",
  "/legal/refund-policy",
  "/legal/seller-terms",
  "/legal/shipping-policy",
  // Published 06-Nov-2026 (PR 354): a public legal page like the others.
  "/legal/social-welfare-policy",
  "/legal/subscription-terms",
  "/legal/terms",
  "/legal/voucher-terms",
  "/legal/wallet-terms",
  "/mobile-auth/finish",
  "/operator", // redirects to /admin, which needs sign-in
  "/products/[id]",
  "/search",
  "/search/compare",
  "/sell",
  "/shop/join", // staff invitation landing; the invitation itself needs sign-in
  "/shop/join/[token]",
  "/shops",
  "/shops/[slug]",
  "/shops/[slug]/contact",
  "/shops/nearby",
  "/signin",
  // docs/sms-2fa-2026-11: the SMS step after Google / the emailed link (challenge in an httpOnly cookie);
  // without one it says the sign-in expired.
  "/signin/second-factor",
  "/orders/pay/sandbox/[ref]", // sandbox payment page (test site only; 404 on production)
  "/mobile-auth/digilocker-mock", // DigiLocker's screens stood in for on test sites (#312; 404 on production) — QA E-15
  // docs/consult-booking-2026-11: Find a Consultant ("coming soon" while rule consultBooking is off) and a
  // consultant's public page (404 while off or not published). Booking itself needs sign-in.
  "/consult",
  "/consult/[slug]",
  // docs/health: the prescription QR check is public (it shows patient details only to authorised viewers).
  "/rx/verify/[token]",
  // docs/health: Find a doctor, home care and medical equipment are browsed signed out, like /consult ("coming
  // soon" while rule health is off; detail pages 404 for an unknown id). Booking, ordering and renting need sign-in.
  "/health/doctors",
  "/health/doctors/[memberId]",
  "/health/care",
  "/health/care/providers/[slug]",
  "/health/equipment",
  "/health/equipment/[listingId]",
  // A householder checks a home-care visitor's ID card number at the door; "Not a GoKesari ID" for an unknown one.
  "/health/care/id/[card]",
  // docs/puja-samagri-2026-11: the Puja Samagri storefront (home tile → /puja) is open to guests like /shops;
  // the owner's /shop/puja and staff's /admin/puja stay signed-in pages.
  "/puja",
  // docs/franchise (21-Nov-2026): the Pune franchise offer and the area list are open to guests; reserving,
  // paying, /franchise/my and /admin/franchise need sign-in.
  "/franchise",
  "/franchise/book",
  // Final franchise brief (21-Nov-2026 08.06 IST): each zone's page and the commission chart are public too.
  "/franchise/zones/[zoneId]",
  "/dealer/commission-chart",
  // Owner, 21-Nov-2026 09.20 IST: the app is installed from the website until the stores are ready.
  "/app",
  // docs/guest-cart-2026-11 (owner, 23-Nov-2026): with guest_cart_enabled on, a guest's cart (kept in the browser)
  // opens here and sign-in is asked only at "Place order"; off, the page sends a guest to sign-in as before.
  "/cart",
  // docs/seller-agreements-2026-11: an owner's signing link (staff / a dealer registered the shop). The unguessable
  // token only shows that owner's agreements; signing needs the SMS code sent to the owner's registered mobile.
  "/agreements/sign/[token]",
  // A signed agreement's public verification page (code + hashes, no personal data beyond the shop name).
  "/agreements/verify/[code]",
]);

/**
 * Write endpoints that a signed-out caller may legitimately reach — each is
 * protected by something other than a session (a signature, a cron secret,
 * an API key, a one-time token) or is a public form. For these the access
 * check only asserts that the empty call is refused without a server error.
 */
export const PUBLIC_WRITES: Record<string, string> = {
  "/api/location": "the shopper's delivery location (a cookie), for guests too",
  "/api/cart/preview": "prices a guest's browser cart (docs/guest-cart-2026-11): reads only, nothing saved; 404 while guest_cart_enabled is off",
  "/api/otp/request": "asks for a sign-in code",
  "/api/shops/registration-draft/v2/guest-referral": "a guest's referral code check before sign-in (#697, shop registration v3): validates only, nothing saved; rate-limited per IP",
  "/api/grievances": "the public grievance form (Consumer Protection rules)",
  "/api/account/recover": "account recovery request (docs/flows-v3, flow_f17): for signed-out people, rate-limited; 404 while the flag is off",
  "/api/account/recover/factor": "recovery after losing one factor (docs/flows-v3/wave5.md, flow_f18): for signed-out people, rate-limited; 404 while the flag is off",
  "/api/shop-registrations/[token]": "a self-registration by its unguessable token",
  "/api/shop-registrations/[token]/pay": "pays a self-registration by its unguessable token",
  "/api/shop-registrations/[token]/check-payment": "asks Cashfree whether a self-registration's fee was paid, by its unguessable token",
  "/api/referral-requests": "the public 'refer a shop' form",
  "/api/delivery-link/[token]": "a delivery action by unguessable token",
  "/api/webhooks/cashfree": "payment gateway webhook: signature checked",
  "/api/webhooks/payments/[gateway]": "payment webhook: signature checked",
  "/api/payments/hdfc/return": "the bank's form POST back from the payment page: only forwards (303) to our own page; nothing is decided there",
  "/api/webhooks/payouts/[provider]": "payout webhook: signature checked",
  "/api/webhooks/delivery/[provider]": "delivery partner webhook (docs/hdms-2026-11): signature checked over the raw body; an unknown provider is 404",
  "/api/webhooks/petpooja/[action]": "Petpooja POS webhook (docs/petpooja-2026-12, #833): guarded by ?token=<PETPOOJA_WEBHOOK_SECRET>, not a session; an unknown action is 404",
  "/api/webhooks/whatsapp": "Meta WhatsApp webhook (docs/smart-shopping-2026-11): X-Hub-Signature-256 checked; 503 until META_WA_APP_SECRET is set",
  "/api/dev/settle-registration": "development only: 404 in a production build",
  "/api/agreements/link/[token]": "owner signing link (docs/seller-agreements-2026-11): unguessable token, and signing needs the SMS code to the owner's registered mobile; a bad token is 404",
  "/api/agreements/verify/[code]": "public check of a signed agreement's SHA-256 (docs/seller-agreements-2026-11): compares a hash, saves nothing",
  "/api/dev/settle-topup": "development only: 404 in a production build",
  "/api/kyc-mock/digilocker": "DigiLocker stand-in on test sites (#312): 404 on production (QA E-15)",
  "/api/cart/recommendation": "'best shop for this cart' for a guest's browser lines too (docs/guest-checkout-2026-11): reads only; 404 while the guest flags are off",
  "/api/guest-checkout/start": "guest checkout step 1 (docs/guest-checkout-2026-11): sends the contact codes, creates nothing; rate-limited per IP",
  "/api/track/lookup": "find an order without signing in (docs/guest-checkout-2026-11): same reply for every miss, rate-limited per IP and reference; 404 while the guest flags are off",
  "/api/onboarding-v2/customer/consent": "the checkout sign-in sheet's Terms tick (docs/onboarding-v2-2026-11): a guest's tick is kept in a short-lived signed cookie until the account exists; saves nothing else; 404 while onboarding_v2 is off",
  "/api/health/telephony/webhook": "call-tracking provider webhook (docs/health): HMAC signature checked; mock provider only off production",
};

/** Route prefixes protected by a secret or key instead of a session. */
export const SECRET_PREFIXES: Record<string, string> = {
  "/api/cron/": "cron secret",
  "/api/v1/": "API key",
  "/api/connector/": "connector key",
  "/api/public/v1/": "OAuth2 bearer token (billing v2 public API, DECISIONS D29; 404 while billing_v2 is off) — QA E-15",
  "/api/inbound/": "inbound mail secret",
  "/api/auth/": "Auth.js",
};
