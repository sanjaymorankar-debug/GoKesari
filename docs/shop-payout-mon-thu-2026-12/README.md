# Shop payouts on Monday and Thursday (owner, 29-Dec-2026)

The payout is built switched off; delivery fee returns go to the wallet from deployment. No database migration.

## What it does

| Part | Behaviour |
|---|---|
| Payout days | Rule `payouts.payoutDays` (1 = Monday … 7 = Sunday). `[1,4]` closes a cycle every Monday and Thursday. Empty: the old every-`cycleDays` cycle. |
| Money received | With `matchReceived`, an order whose money (wallet, cash collected, online) differs from what it now comes to is left out, with a warning on the cycle. It is taken by a later cycle once it matches. |
| Charges | Commission (2% of items) as set under Admin → Commission; TCS / TDS as the statutory rules say. |
| Two administrators | A batch drafted by the job needs one administrator to **check** it and another to approve it. A dealer payment file cannot be made by the administrator who approved the payout (`dealerBankRun.secondApprover`). |
| SBI | `payouts.fileLayout = SBI` writes the bank file in the columns set under `dealerBankRun`. SBI's result file is uploaded on the batch: shown first, then recorded (paid with UTR, or failed). |
| Shop statement | `/shop/finance`: each payment lists its orders: paid by, received, delivery fee, goods, charges, delivery refunded, other, your amount. |
| Delivery fee returns | Admin → Payouts → Delivery refunds: each return by order, shop and customer, with totals by shop and by customer. |

## Delivery fee returned by a shop

The customer is refunded and the fee comes off the shop's next payout (unchanged). Cash orders and wallet orders
are credited to the customer's wallet (unchanged). **Online-paid** orders are credited to the wallet too
(owner, 29-Dec-2026; rule `deliveryFees.returnToWallet`, on by default, so it applies as soon as this is deployed).
This covers both the shop's button and the automatic refund at delivery. Off: back the way it was paid.

## Switching on (owner's OK needed; try on test.gokesari.com first)

1. SBI: YONO Business with maker and authoriser logins, the bulk-upload template and a sample result file.
2. Set the SBI columns under `dealerBankRun` from that template, and the debit account number.
3. `payouts`: `enabled` true, `payoutDays` [1,4], `holdDays` 2, `matchReceived` true, `makerChecker` true,
   `provider` BANK_FILE, `fileLayout` SBI.
4. Pay one ₹1 test file before the first real one.

Switching `payouts` on stops the weekly settlement, so each shop is paid once. `separateSbiFile` is not applied
to shop files. CA to confirm TCS / TDS and GST on the 2%.
