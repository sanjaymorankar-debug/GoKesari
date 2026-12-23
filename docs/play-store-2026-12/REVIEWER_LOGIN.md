# App store reviewer sign-in (23-Dec-2026)

Google Play's (and Apple's) reviewers must get past GoKesari's sign-in, but the
sign-in code is e-mailed and they cannot read that inbox. Rule
**`storeReviewLogin`** (Admin → Settings) gives one address a fixed code.

| Field | Meaning | Default |
|---|---|---|
| `enabled` | Switch. Off = nothing changes for anyone | `false` |
| `email` | The only address the fixed code works for | `playreview@gokesari.com` |
| `code` | The fixed code, digits, same length as `otp.length` (6) | empty (required to switch on) |
| `until` | Last day it works (YYYY-MM-DD, IST, inclusive); empty = no end date | empty |

## How it works

- The reviewer types the e-mail on the sign-in page, ticks "I agree", taps
  **Get code**: no e-mail is sent; the fixed code is stored in `login_otps`
  like any code (hashed, 5-minute expiry, 5 attempts, cooldown and limits).
- The reviewer enters the fixed code. The account is an **ordinary customer**
  (created on first sign-in). No admin, operator or shop rights.
- No second factor (SMS / dual auth) is asked for that account while the rule
  is on.
- Each code request is audited (`auth.otp_requested` with `storeReview: true`).
- Every other address signs in exactly as before.

## Owner steps

1. After this PR is live on gokesari.com: Admin → Settings → `storeReviewLogin`
   → `enabled` on, `code` = a 6-digit code you choose (not shared anywhere
   else), `until` = about 30 days ahead.
2. Play Console → App content → App access → "All or some functionality is
   restricted" → add the instructions:
   > E-mail: playreview@gokesari.com — Code: <your code>. Open the app → Sign in →
   > enter the e-mail → tick "I agree" → Get code → enter the code. Browsing,
   > search and the cart also work without signing in.
3. When the app is approved: switch `enabled` off (or let `until` pass). For
   each later app update Google may review again: switch it on for that review.

The mailbox password is never needed and should not be shared.

Files: `src/server/otp/store-review.ts`, `src/server/otp/service.ts`
(issueCode), `src/server/otp/second-factor.ts` (secondFactorKind),
`src/server/config/rules.ts`; tests `tests/unit/store-review-login.test.ts`,
`tests/integration/store-review-login.test.ts`.
