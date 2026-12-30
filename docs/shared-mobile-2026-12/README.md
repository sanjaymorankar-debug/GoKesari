# Listed shared mobile numbers (30-Dec-2026)

Owner request: one mobile number may hold several shops and several accounts.

**Rule `mobileExceptions`** (`{ "mobiles": ["<10 digits>"] }`, default empty), set in Admin → Business rules.
The repository is public: numbers go in the database only.

For a listed number:

- Further accounts may carry it. A trigger (migration 0267) marks them `users.phone_shared`, which keeps them out
  of the one-account-per-mobile unique index.
- The account that had the number first still opens on a mobile sign-in and receives account recovery.
  The others sign in with their e-mail.
- Its accounts may start another shop registration while one still waits for its fee or approval.
- Admin "release mobile number" takes it off one account at a time.

Unchanged: every other number; a GSTIN or PAN on another account's shop is still refused.

Removing a number from the list stops new sharing and restores one-registration-at-a-time. Accounts already
sharing it keep it.

To add a second account: sign up with a new e-mail, then add the mobile in that account.
