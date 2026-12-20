# Dealer commission from GoKesari's own SBI account (20-Dec-2026)

Owner's request: the commission report on the 1st; the payment details go to SBI; someone from GoKesari authorises
them at the bank; dealers have the money on the 5th. Rule `dealerBankRun` (Admin → Settings), **off by default**.

## The month

| When | What | Who |
|---|---|---|
| 1st, 05:00 IST | Last month is closed: one payout per PAN, TDS worked out, dealers get their statements. The report is e-mailed with two Excel files (to pay / not paid and why) | automatic |
| 1st–3rd | Admin → Dealers → Commission → **Pay through SBI**: Approve all, then Make payment file | admin |
| 1st–3rd | Add the beneficiaries marked "new" at SBI (own Excel list); upload the payment file | SBI maker |
| by the 5th | Authorise the file at SBI; the money moves | SBI authoriser |
| 5th | Upload SBI's result file, or type each UTR: payouts become paid and the dealers are told | admin |
| 3rd–10th | A daily reminder e-mail while any payout is unfinished, naming the next step | automatic |

GoKesari never moves the money and holds no SBI password. A dealer without a PAN, verified bank account or (TIERED)
agreement is held and carried to the next month, as before.

## Safety

- **One file per payout.** Making a file moves its payouts to PROCESSING; a unique index keeps a payout out of a second open
  file. It leaves only when the bank's answer is recorded, or an admin cancels the file after checking at SBI that it was not paid.
- The line sent to the bank is stored encrypted: a second download is the same file even if the dealer changed his account.
- The result file is shown before anything is recorded, and nothing is guessed: a different amount, "paid" without a
  bank reference, "in process", an unknown status or a payout listed twice is reported, not recorded.
- Refused or later returned by the bank → the payout is approved again and goes into the next file, to the account verified by then.
- Not together with `dealerAutoPayout` (refused): one payout, one way to the bank. The older repeatable CSV is refused while the rule is on.
- Downloads show full account numbers: admins only, audited. E-mails never contain an account number.

## SBI's side

- SBI's file upload is for **Vyapaar and Vistaar** corporate internet banking, for "inter and intra bank fund transfers" and for
  adding beneficiaries ([SBI, File Upload Facility](https://corp.onlinesbi.sbi/corporate/sbi/corp_fileupload.html)). The single-user
  Saral variant is not named there.
- SBI does not publish the file's columns. The layout is therefore a setting: `fileFormat` (XLSX / CSV / TXT), `delimiter`, `headerRow`,
  `columns` (field + heading, in order), `sameBankType` / `otherBankType`, `separateSbiFile`, `debitAccountNumber`. The default
  is a readable general layout, **not** SBI's: set it from SBI's template and have SBI accept a ₹1 test file before the first real one.
- A direct connection (host-to-host) is possible per SBI ("automation of file uploads from customer ERP"), on request. Not built:
  it needs SBI's agreement, specification and test environment. The payment file and result reader are what it would carry.

## Code

`src/server/dealers/bank-file.ts` (file and result, pure), `bank-run.ts` (service, e-mails), `/api/admin/dealer-bank-runs`,
`/admin/dealers/commission/bank-run`, migration 0258 (`dealer_bank_runs`, `dealer_bank_run_items`). With the rule on, the F22
commission hold counts to the payout day, so entries of the month's last days are still in the close on the 1st.

Tests: `tests/unit/dealer-bank-file.test.ts`, `tests/integration/dealer-bank-run.test.ts`.
