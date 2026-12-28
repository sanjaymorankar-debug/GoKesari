# Home from anywhere, PageSpeed Best Practices, security headers (24-Dec-2026)

Owner's request: "from any place I should be able to go to home screen", fix the
PageSpeed (mobile) Best Practices issues on gokesari.com, and look into the
site's security.

## 1. Home screen from every page

Audit of every layout in `src/app` (root, admin / operator / staff, shop,
delivery-partner, legal, 404, error) and the frames that hide the site header
(Tile Boards, the discovery home, Seller Central):

| Where | Before | Now |
|---|---|---|
| Site header (every page in the shopping frame, incl. checkout, account, sign-in, legal, rider pages, admin / operator / staff pages) | Logo leads home, but nothing says so | Labelled **Home** button (house icon; "Home" text on wide screens) on every page but `/`. Phones and tablets on shopping pages already have Home in the bottom bar, so there it is hidden |
| Seller Central (`/shop/…`) | Logo leads to Seller Central's own home; the GoKesari home page only inside the account menu, and **not at all when signed out** (e.g. `/shop/register`) | House button "Shop on GoKesari" in the top bar, signed in or not |
| 404 page | Only "Back to board" (for staff, sellers and riders that is their board, not home) | "Back to board" + **Home** |
| Root layout failure | Next.js's own bare error page, no link | `src/app/global-error.tsx`: try again + **Home** |
| Tile Boards / admin console | Board header logo → `/` | unchanged (already fine) |
| Sign-in sheet | Close button | unchanged |
| `/r/<code>` | Redirects to a page with the header | unchanged |

## 2. PageSpeed mobile "Best Practices" (gokesari.com, report of 24-Dec-2026 01:31)

Scores before: Performance 99, Accessibility 100, **Best Practices 96**, SEO 100.

| Audit | Kind | Fix |
|---|---|---|
| Requests the geolocation permission on page load | **scored (the only failure)** | `AutoLocate` (header, discovery pages) still detects quietly when location is already allowed, and still asks once per session, but in a browser where the question is open it now waits for the visitor's first tap / key instead of asking while the page loads. The GoKesari app's WebView (where the browser cannot say) behaves as before. |
| Use a strong HSTS policy (no `preload`) | unscored | `preload` added to HSTS. **Owner decision:** submitting gokesari.com at hstspreload.org (hard to undo; covers every subdomain). |
| Ensure proper origin isolation with COOP | unscored | `Cross-Origin-Opener-Policy: same-origin-allow-popups` (keeps Cashfree / Google sign-in popups working). |
| Ensure CSP is effective against XSS (`'unsafe-inline'`, host allowlists) | unscored | Not changed. Moving to nonces makes every page dynamic (Next's docs) — a bigger change; listed for the owner below. |
| Mitigate DOM-based XSS with Trusted Types | unscored | Not changed (needs a Report-Only trial with a report endpoint first). |

## 3. Security review (read-only against the live site)

Live headers (gokesari.com and test.gokesari.com, before): CSP, HSTS (2 years,
includeSubDomains), X-Frame-Options DENY, nosniff, Referrer-Policy; no
`X-Powered-By`. Missing: COOP, Permissions-Policy → both added, plus:

- `Permissions-Policy: camera=(self), microphone=(self), geolocation=(self), usb=(), serial=(), hid=(), bluetooth=(), midi=(), browsing-topics=()` —
  the site's own pages keep camera (scanning, document photos), microphone
  (voice search) and location; other sites' frames get none. `payment` left at
  the browser default for Cashfree's checkout frame.

Checked, no change needed:
- Cookies: Auth.js cookies are `__Host-` / `__Secure-`, HttpOnly, Secure,
  SameSite=Lax. App cookies are Secure in production and SameSite=Lax;
  HttpOnly except the language and return-to-path cookies, which the page
  reads on purpose.
- No source maps served (`*.js.map` 404, no `sourceMappingURL`), `/.env` 404.
- `/admin` → 307 to `/signin` when signed out; `/api/admin/*` not listed.
- `robots.txt` disallows `/api/`.

`npm audit`:
- Production dependencies: 2 high — `exceljs` → `unzipper` (Zip Slip when
  extracting to disk). No fixed version is published. The app only reads zip
  entries in memory (`src/server/pmd/sources/xlsx.ts`, `unzipper.Open.custom`)
  and never extracts to disk, so it is not exploitable here. 4 moderate
  (`next` → `sharp` → `semver` ReDoS; `images.unoptimized` is on, so sharp
  does not run on requests).
- The 16 criticals are development tools only (eslint plugins, vite;
  Windows-only command-injection issues), not shipped.

## Left for the owner to decide

1. Submit gokesari.com to the HSTS preload list (hstspreload.org).
2. A nonce-based CSP (drops `'unsafe-inline'`; every page becomes dynamic).
3. A Trusted Types trial (Report-Only, with a report endpoint).
