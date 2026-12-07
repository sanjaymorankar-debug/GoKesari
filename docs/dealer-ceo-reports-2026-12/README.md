# Dealer reports for the CEO (owner, 06-Dec-2026)

Owner: "check if there is any email sent to each dealer and also same weekly and monthly email is sent to
ceo@gokesari.com" — "switch to CEO at gokesari.com".

## What changes

| | Before | Now |
|---|---|---|
| Dealer's weekly statement (Mondays 05:00 IST) | to the dealer only | also copied to rule `dealerReports.ceoEmails` (default **ceo@gokesari.com**), same e-mail with a "CEO copy" line on top |
| Dealer's monthly statement (1st, 05:00 IST) | to the dealer only | also copied to the CEO list |
| CEO summary of all dealers | none (admins got a plain weekly list) | **new**: weekly (Mondays) and monthly (1st) summary in the statement's GoKesari layout — totals; per dealer: shops live / started, commission, unpaid balance, missing PAN / bank, and whether his statement was e-mailed (a dealer without a sign-in gets none) |
| Admins' weekly / daily summary count | counted only TIERED-network registrations, so 30-Nov said "0 shops registered" while three shops went live that week | counts each dealer's shops the way his statement does (shop_attributions: live / started) and his commission after reversals |

The statement design itself (report-email.ts, owner 01-Dec-2026) is unchanged. The paid-franchise PDF statement
(4th, 10:00 IST, src/server/franchise/statements.ts) already copied ceo@gokesari.com (franchise config `expiryCc`).

## Settings — Admin → Business rules → `dealerReports`

- `ceoEmails` — who gets the copies and the summary (default `["ceo@gokesari.com"]`, max 10).
- `copyEachStatement` — copy each dealer's weekly and monthly statement (default on).
- `ceoSummary` — the weekly and monthly summary (default on).

## How it runs

- Copies: inside the existing sends (`sendTeamReports("WEEK")`, `sendMonthlyReports()`), right after the dealer's e-mail.
- Summary: new daily jobs `dealer-ceo-report-weekly` (Mondays) and `dealer-ceo-report-monthly` (no-op except the 1st).
- Each send is claimed once per period and address in `scheduled_notices` (kind `DEALER_CEO_REPORT`, written already
  sent so the due-notice sweep never picks it up). A failed send releases its claim; the next run retries.
- A copy failing never stops the dealer's own report.

## Files

- `src/server/dealers/ceo-report.ts` — copy, summary data, renderer, cron entry.
- `src/server/dealers/team-report.ts`, `src/server/dealers/report-extras.ts` — hooks; admin count fix.
- `src/server/config/rules.ts` — rule `dealerReports`.
- `src/server/cron/schedule.ts`, `docs/cron-schedule.md`, `tests/integration/cron-schedule.test.ts`.
- `tests/unit/dealer-ceo-report-email.test.ts`.

## Mobile apps

E-mail only; no screen changed, so the Android and iOS apps need no update.
