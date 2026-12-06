# Test site: no 2nd authentication, optional mobile, shared mobile (06-Dec-2026)

Owner, 06-Dec-2026: "for test.gokesari.com disable 2FA and make mobile number optional field, let one mobile
number be used for multiple shops — only for test, do not apply this on production." Shared mobile = several
separate accounts (each with its own e-mail) may save the same mobile number (owner's answer: option (a)).

## The switch

Rule **`testSiteAuthRelax`** (`{ enabled }`, default **off**), read only through `testAuthRelaxed()` in
`src/server/otp/test-auth-relax.ts`. It answers `false` on gokesari.com (`isProductionSite`) whatever the
database says, so production cannot be affected even by a wrong setting.

| Where | With the rule on (test site) |
|---|---|
| Order login sheet (`onboarding-v2/customer.ts` `mobileState`) | The mobile step counts as done: no mobile, no mobile code before an order. |
| Shop registration identity step (`onboarding-v2/shop-view.ts`) | Terms + e-mail are enough; the mobile is optional. |
| Shop created from the wizard (`v2ShopDetails`, `registerShop`) | An owner without a mobile gets a shop with an empty phone (`""`). |
| "Number already linked to another account" (`assertPhoneFree`, dual-auth `otherOwnerOfPhone`, profile phone link, account recovery's new mobile) | Skipped: the same mobile may be saved on several accounts. |
| Sign-in / account recovery **by mobile** (`findLiveUserByPhone`, recovery lookup) | Refused when the number is on more than one account: "use your e-mail instead". A number on one account works as before. |

2nd authentication: on test.gokesari.com the flag `dual_auth` is OFF and rule `otp.smsEnabled` is false, so
no SMS second factor and no checkout code (rule `checkoutOtp`) are asked; this rule removes the remaining
mobile step. Production keeps dual auth, SMS codes and the mobile requirement unchanged.

## Test database only

The unique index `users_phone_e164_unique` is replaced on **gokesari_test** only (not a migration):

```sql
DROP INDEX IF EXISTS users_phone_e164_unique;
CREATE INDEX IF NOT EXISTS users_phone_e164_idx ON users (phone_e164) WHERE phone_e164 IS NOT NULL AND deleted_at IS NULL;
```

To undo: switch the rule off, give every shared number to one account, then
`DROP INDEX users_phone_e164_idx; CREATE UNIQUE INDEX users_phone_e164_unique ON users (phone_e164) WHERE phone_e164 IS NOT NULL AND deleted_at IS NULL;`

Known limits on test while shared numbers exist: adding shop staff or a team member **by mobile**, WhatsApp
ordering and inbound SMS matching pick one of the accounts holding that number.
