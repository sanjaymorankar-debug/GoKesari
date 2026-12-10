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
| Order login sheet (`onboarding-v2/customer.ts` `mobileState`) | Mobile optional: save a number (no code) or Skip. |
| Shop registration identity step (`onboarding-v2/shop-view.ts`) | Terms + e-mail, then a number (no code) or Skip. |
| Shop created from the wizard (`v2ShopDetails`, `registerShop`) | An owner without a mobile gets a shop with an empty phone (`""`). |
| "Number already linked to another account" (`assertPhoneFree`, dual-auth `otherOwnerOfPhone`, profile phone link, account recovery's new mobile) | Skipped: the same mobile may be saved on several accounts. |
| Sign-in / account recovery **by mobile** (`findLiveUserByPhone`, recovery lookup) | Refused when the number is on more than one account: "use your e-mail instead". A number on one account works as before. |

**Skip button** (owner, 06-Dec-2026): the mobile field stays on screen, marked "(optional)", with a **Skip** button
— in the order login sheet (`{ action: "skip" }` on `/api/onboarding-v2/customer/mobile`) and on the shop
registration identity step (`{ action: "mobile-skip" }` on `/api/shops/registration-draft/v2/identity`). The step is
done once a number is saved (no code needed on test) or Skip is pressed. A Skip is remembered as an audit row
`auth.mobile_skipped` (customer) and `v2MobileSkipped` in the draft (registration). Both actions answer 400 when the
rule is off, so production can never skip.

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


## Orders without a mobile (07-Dec-2026)

Found in the staging test of #803: Skip finished the order sheet, but placing the order was still refused ("Add your mobile number in My Profile before placing an order"). With the rule on, `placeOrder` (src/server/services/orders.ts) and the cart page no longer require a mobile on the test site. On gokesari.com the check is unchanged. A delivery partner or courier has no number to call for such an order; that is accepted on the test site.
