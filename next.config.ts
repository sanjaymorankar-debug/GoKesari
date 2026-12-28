import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

import type { NextConfig } from "next";

/**
 * SEC-05 (docs/gokesari-audit/GOKESARI_AUDIT_FINDINGS.md): the app previously
 * sent no security headers at all. This follows Next.js's own documented
 * "Without Nonces" pattern (node_modules/next/dist/docs/01-app/02-guides/
 * content-security-policy.md) rather than the nonce-based one: a nonce
 * requires converting every page to dynamic rendering (Next's own docs:
 * "all pages must be dynamically rendered... Static optimization and ISR
 * are disabled"), which would be a much bigger, riskier change than "add
 * headers" for an app that currently mixes static and dynamic routes. The
 * trade-off, matching Next's own documented default, is 'unsafe-inline' for
 * scripts/styles rather than a maximally strict script-src.
 *
 * Origins allowed beyond 'self', and why (see src/lib/cashfree-checkout.ts,
 * src/lib/geo/provider.ts):
 *   - sdk.cashfree.com          — the Checkout widget script
 *   - *.cashfree.com            — the Checkout iframe and its API calls span
 *                                 several subdomains (sdk/api/sandbox/
 *                                 payments/payments-test) that Cashfree may
 *                                 add to over time; a gateway gets a
 *                                 wildcard rather than an enumerated list,
 *                                 so a missed subdomain doesn't show up as a
 *                                 dead checkout found by a customer
 *   - maps.googleapis.com       — the Maps JS + Places script, and its own
 *                                 XHR/fetch calls once loaded
 *   - maps.gstatic.com          — map tiles and UI icons Maps JS loads
 *
 * NOT verified in this environment: an actual browser-rendered Cashfree
 * checkout (sandbox or live) against this CSP — the test suite only proves
 * the server-side confirmation logic, never renders the widget. Smoke-test
 * a real top-up on staging before this reaches production, per the
 * deployment plan's own staging-then-smoke-test step.
 */
const isDev = process.env.NODE_ENV === "development";

const cspDirectives = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the document reader compile its WebAssembly in the
  // browser (docs/document-upload-2026-10, "Reading in the browser"). It allows
  // WebAssembly only — JavaScript eval() stays blocked.
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://sdk.cashfree.com https://maps.googleapis.com${isDev ? " 'unsafe-eval'" : ""}`,
  // Cashfree checkout (cashfree.js v3) may load its own styles and images from sdk.cashfree.com
  // (Cashfree's documented CSP; docs/payments-cashfree-audit-2026-11).
  "style-src 'self' 'unsafe-inline' https://sdk.cashfree.com",
  "img-src 'self' blob: data: https://maps.googleapis.com https://maps.gstatic.com https://sdk.cashfree.com",
  "font-src 'self'",
  "connect-src 'self' https://maps.googleapis.com https://*.cashfree.com",
  // Consultant appointments (docs/consult-booking-2026-11): a consultant's office pin as a keyless Google Maps embed.
  "frame-src https://*.cashfree.com https://maps.google.com https://www.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  // Cashfree's hosted checkout ("_self", used for order payments) may be opened by a form post to a
  // cashfree.com page, which form-action 'self' alone would block. Only Cashfree is added.
  "form-action 'self' https://*.cashfree.com",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
];

const securityHeaders = [
  { key: "Content-Security-Policy", value: cspDirectives.join("; ") },
  // Defense in depth alongside frame-ancestors 'none' above — older browsers
  // that don't act on CSP's frame-ancestors still respect this.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Only takes effect once the app is actually served over HTTPS (Hostinger)
  // — harmless on a plain HTTP dev server, which ignores it.
  // `preload` (PageSpeed "Use a strong HSTS policy", 24-Dec-2026) only states the site is fit for
  // browsers' built-in HTTPS-only list; nothing changes until someone submits gokesari.com at
  // hstspreload.org, which is the owner's call (hard to undo, covers every subdomain).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // PageSpeed "Ensure proper origin isolation with COOP" (24-Dec-2026). same-origin-allow-popups,
  // not same-origin: a popup the site opens (Cashfree checkout, Google sign-in) keeps its link back,
  // while a page that opens GoKesari from another site no longer gets a handle on our window.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  // The device features the site uses, for its own pages only: camera (barcode / QR scanning and
  // document photos), microphone (voice search), location (delivery location, riders). Frames from
  // other sites (Cashfree, Google Maps) get none of them, and the rest are switched off. `payment` is
  // left at the browser default so Cashfree's checkout frame keeps working.
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(self), usb=(), serial=(), hid=(), bluetooth=(), midi=(), browsing-topics=()",
  },
];

/**
 * www.gokesari.com and www.test.gokesari.com served the whole site instead of
 * sending visitors to the address without www, which is the one sign-in is
 * tied to (AUTH_URL). Google sign-in started on www kept its PKCE cookie on
 * www, Google then returned to the address without www, where that cookie does
 * not exist, so the sign-in could not finish; and a session made on one name
 * did not show on the other (checked on www.test.gokesari.com, 21 Oct 2026).
 * Every page on www now moves, permanently, to the same path without www.
 *
 * Left on www: /api, so a webhook or integration given a www address keeps
 * working (most senders do not follow redirects), and /.well-known, which
 * Apple and Android read without following redirects.
 *
 * The destinations are fixed, never read from the request: Hostinger passes a
 * client's own x-forwarded-host through to the app (test.gokesari.com, 21 Oct
 * 2026), so a host taken from it would make an open redirect. The public name
 * is in x-forwarded-host behind Hostinger's proxy (as requestHost in
 * src/lib/deep-links.ts reads it), and in Host when nothing forwards it.
 */
const WWW_REDIRECTS = [
  { from: "www.gokesari.com", to: "https://gokesari.com" },
  { from: "www.test.gokesari.com", to: "https://test.gokesari.com" },
];
const WWW_SOURCE = "/:path((?!api(?:/|$)|\\.well-known(?:/|$)).*)";

/** Files the document reader opens at run time (docs/document-upload-2026-10). */
const OCR_RUNTIME_FILES = [
  "./node_modules/tesseract.js-core/*lstm.wasm",
  "./node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
];

/** Files the browser reads documents with, served by /api/ocr-assets (same model as the server reader). */
const BROWSER_OCR_FILES = [
  "./node_modules/tesseract.js/dist/worker.min.js",
  "./node_modules/tesseract.js-core/*lstm.wasm.js",
  "./node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
];

/** The checked-out commit (first 12 characters), or null outside a git checkout. */
function gitCommit(): string | null {
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 12) : null;
  } catch {
    return null;
  }
}

const nextConfig: NextConfig = {
  // No "X-Powered-By: Next.js": responses do not advertise the framework (TC-SEC-010).
  poweredByHeader: false,
  // docs/app-install-2026-10: one value per build, fixed into the bundle. The service worker
  // (src/app/sw.js/route.ts) carries it, so each deploy is a new worker the installed app picks up.
  env: {
    // docs/silent-update-2026-11: always the commit, never a time — a rebuild of the same commit is not a new version.
    GK_BUILD_VERSION: process.env.GK_BUILD_VERSION ?? process.env.GITHUB_SHA?.slice(0, 12) ?? gitCommit() ?? "dev",
  },
  experimental: {
    // `next build` starts one worker per CPU minus one, and every worker loads
    // Next's SWC binary, which starts one thread per CPU of its own. Hostinger's
    // build host reported 64 CPUs (staging build of 9b29c03, 19 Oct 2026):
    // 63 workers × 64 threads ran into the host's thread limit, and the build
    // died in "Collecting page data" with "OS can't spawn worker thread ... (os
    // error 11)". Earlier builds there used 7 workers. Up to 8 CPUs this is
    // Next's own default, so laptops and CI build exactly as before.
    cpus: Math.min(7, Math.max(1, os.cpus().length - 1)),
  },
  // docs/document-upload-2026-10: the OCR engine starts a worker thread and
  // loads its WebAssembly and language model from node_modules at run time,
  // so it must not be bundled; the PDF reader likewise.
  // docs/seller-agreements-2026-11: the agreement PDFs are printed by a bundled Chromium (unpacked from its
  // package at run time) driven by puppeteer-core; neither may be bundled.
  serverExternalPackages: ["tesseract.js", "tesseract.js-core", "unpdf", "@sparticuz/chromium", "puppeteer-core", "pdf-lib"],
  // The OCR engine reads its WebAssembly and the English model from disk at
  // run time, which the file tracer cannot see. Hostinger deploys only traced
  // files, so without this the reader found no model and its worker hung
  // (test.gokesari.com, 13 Oct 2026: GET /api/admin/document-reader).
  outputFileTracingIncludes: {
    "/api/shops/*/documents/read": OCR_RUNTIME_FILES,
    "/api/admin/document-reader": OCR_RUNTIME_FILES,
    "/api/ocr-assets/*": BROWSER_OCR_FILES,
    // docs/inventory-accounting-2026-10: supplier bills are read (OCR) right after upload and by the cron.
    "/api/shops/*/accounts/**": OCR_RUNTIME_FILES,
    "/api/cron/bill-captures": OCR_RUNTIME_FILES,
    "/api/inbound/bill-email": OCR_RUNTIME_FILES,
    "/shop/accounts/share": OCR_RUNTIME_FILES,
    // docs/shop-welcome-kit-2026-11: the banner templates and font are read from disk at run time
    // (the e-mail is sent from the approval routes and the every-minute cron).
    "/api/**": [
      "./src/server/shop-banner/assets/**",
      // docs/seller-agreements-2026-11: agreement fonts, letterhead images and the bundled v1.0 templates.
      "./src/server/legal-agreements/assets/**",
      "./src/server/legal-agreements/templates/**",
      "./node_modules/@sparticuz/chromium/bin/**",
    ],
  },
  // next/image optimisation would occupy Node processes on Hostinger; serve images as-is.
  images: { unoptimized: true },
  // Our server's build agent (scripts/vps-app/bin/gk-deploy) is the only build that sets
  // GK_BUILD_VERSION, and it builds only commits whose CI already ran `npm run typecheck`
  // (staging queue, release PRs). Next's own type check there is the same check a second time,
  // and it is what crossed the 7 GB build limit: staging build of dc732c3 killed by the
  // out-of-memory guard in "Running TypeScript", 23-Nov-2026 14.51 IST (the checker alone
  // ~3.9 GB beside next build's ~3 GB). Local and CI builds still type-check.
  typescript: { ignoreBuildErrors: Boolean(process.env.GK_BUILD_VERSION) },
  // Hostinger installs production dependencies only, so `typescript` is absent
  // when the build starts and Next never reads the "@/*" paths in tsconfig.json.
  // Declaring the alias here keeps webpack resolving "@/..." either way.
  //
  // This hook is why BOTH scripts pass `--webpack` (Next 16 defaults to
  // Turbopack, which ignores it). Keep the flag on `dev` as well as `build`:
  // without it `next dev` prints "Ready", then exits 1 on an unconfigured
  // webpack config — so the dev server looks like it came up and is gone a
  // second later. Bundling dev differently from the build is also how you ship
  // a difference you never saw. Moving to Turbopack means replacing this with
  // `turbopack.resolveAlias` and dropping the flag from both, together.
  webpack(config) {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@": path.join(process.cwd(), "src"),
    };
    return config;
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return WWW_REDIRECTS.flatMap(({ from, to }) => {
      const name = from.replace(/\./g, "\\.");
      return [
        {
          source: WWW_SOURCE,
          has: [{ type: "header" as const, key: "x-forwarded-host", value: `${name}(?::\\d+)?(?:\\s*,.*)?` }],
          destination: `${to}/:path`,
          permanent: true,
        },
        {
          source: WWW_SOURCE,
          has: [{ type: "host" as const, value: name }],
          missing: [{ type: "header" as const, key: "x-forwarded-host" }],
          destination: `${to}/:path`,
          permanent: true,
        },
      ];
    });
  },
};

export default nextConfig;
