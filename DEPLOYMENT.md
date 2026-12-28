# Deployment

Since 17-Nov-2026, gokesari.com and test.gokesari.com run on GoKesari's own
server, `gk-db-1` (Hostinger KVM 4, Mumbai): PostgreSQL 18 and the Next.js app
on the same machine, with Caddy in front. The server's kits are
[scripts/vps-db/](scripts/vps-db/) (databases, backups, alerts; runbook:
[docs/neon-to-vps-2026-11/RUNBOOK.md](docs/neon-to-vps-2026-11/RUNBOOK.md)) and
[scripts/vps-app/](scripts/vps-app/README.md) (website slots, deploy agent,
cron timers). Before that, the sites ran on Hostinger Node.js Web App Hosting
with Neon databases; the sections below still apply to any Node 20+ host with
PostgreSQL.

## 1. Provision PostgreSQL

On our server this is done by the kit (`scripts/vps-db/`): one instance per
site (production on port 5432, database `gokesari`; staging on 5433,
`gokesari_test`), each with an app role, a read-only role and monitoring roles.
The app connects over the local Unix socket (`gk-site env db`), so its
`DATABASE_URL` has no host or TLS part. For any other host:

Create the production database and a dedicated application user. Do **not** use
a superuser for the app.

```sql
CREATE DATABASE dairy_bakery;
CREATE USER dairy_app WITH PASSWORD '<strong-password>';
GRANT ALL PRIVILEGES ON DATABASE dairy_bakery TO dairy_app;
```

Require TLS in transit:

```
DATABASE_URL=postgresql://dairy_app:<password>@<host>:5432/dairy_bakery?sslmode=require
```

## 2. Configure environment variables

Set these in the host's environment — never commit them. On our server each
site's settings are in `/etc/sites/<site>.env` (root only, mode 600), changed
with `sudo gk-site env set <site> <KEY>` (hidden prompt) or `sudo gk-site env
paste <site>`; `gk-site env keys <site>` lists the names only. Then run
`sudo gk-deploy restart <site>`, or `sudo gk-deploy now <site>` for a
`NEXT_PUBLIC_*` value, which is fixed at build time.

```bash
NODE_ENV=production
DATABASE_URL=postgresql://dairy_app:...@host:5432/dairy_bakery?sslmode=require
# Optional: seconds an idle DB connection stays open (default 20). Longer keeps
# the pool warm between visits on a quiet site — see src/lib/env.ts first.
# DATABASE_IDLE_TIMEOUT_SECONDS=300

AUTH_SECRET=<openssl rand -base64 32>
AUTH_URL=https://your-domain.com

AUTH_GOOGLE_ID=<google oauth client id>
AUTH_GOOGLE_SECRET=<google oauth client secret>

CASHFREE_APP_ID=<live app id>
CASHFREE_SECRET_KEY=<live secret key>
CASHFREE_ENV=production
# Gateway for online order payments. gokesari.com: CASHFREE (set 19-Nov-2026;
# the default SANDBOX is refused in production, so unset means no online
# payment). test.gokesari.com: SANDBOX (the app's built-in test payment page;
# owner, 24-Nov-2026) — never live keys there.
PAYMENT_GATEWAY=CASHFREE

CRON_SECRET=<openssl rand -hex 32>
BOOTSTRAP_ADMIN_EMAILS=you@your-domain.com
PERMANENT_ADMIN_EMAILS=you@your-domain.com

# Encrypts shop PANs and delivery-partner KYC/bank details at rest
PAN_ENCRYPTION_KEY=<openssl rand -base64 32>

APP_TIMEZONE=Asia/Kolkata
SUBSCRIPTION_CUTOFF_HOUR=20

# Seller document verification — see docs/seller-verification/README.md.
# Sandbox keys on staging, live keys on production only; the app refuses
# any other pairing. Owner's choice (09-Nov-2026): Sandbox.co.in for PAN and
# GSTIN (Udyam / FSSAI / Shop Act then go to manual review). Production:
# key_live_… keys. Staging: KYC_ENV=sandbox with key_test_… keys
# (test-api.sandbox.co.in answers only its saved examples).
KYC_PROVIDER=sandboxco
KYC_ENV=production
SANDBOX_CO_API_KEY=<key_live_…>
SANDBOX_CO_API_SECRET=<secret_live_…>
# Gridlines (first plan; adapter kept): KYC_PROVIDER=gridlines, GRIDLINES_API_KEY=<live key>

# Shop document upload with auto-read — docs/document-upload-2026-10/README.md.
# Default: read on this server (tesseract), nothing needed. "claude" sends the
# document to Anthropic: only after deciding that is acceptable for KYC data.
# DOCUMENT_OCR_PROVIDER=tesseract
# DOCUMENT_OCR_BROWSER=on   (photos are read in the owner's browser; "off" = server only)
# ANTHROPIC_API_KEY=<only with DOCUMENT_OCR_PROVIDER=claude>

```

Generate secrets properly:

```bash
openssl rand -base64 32   # AUTH_SECRET
openssl rand -hex 32      # CRON_SECRET
openssl rand -base64 32   # PAN_ENCRYPTION_KEY (must decode to exactly 32 bytes)
```

`PAN_ENCRYPTION_KEY` needs the same care as a database password. Keep a copy in
your password manager, **separate from the database backups**: losing or
changing it makes every value encrypted with it unrecoverable, and the
ciphertext carries no key id, so rotating it means re-encrypting everything.

`BOOTSTRAP_ADMIN_EMAILS` grants ADMIN on **first sign-in only**. Sign in once
with that address, verify you can reach `/admin`, then remove the variable.

`PERMANENT_ADMIN_EMAILS` is different and meant to **stay set**: it
re-promotes the listed accounts to ADMIN on every session refresh, not just
the first one, so they can never be locked out by an accidental or
malicious role change. Earlier releases hard-coded two personal emails
here directly in source — that's gone (see the audit's finding SEC-03);
set this variable yourself on every host where you want the guarantee.

`EMAIL_REDIRECT_TO` is for **test.gokesari.com only** (owner, 20 Nov 2026):
`EMAIL_REDIRECT_TO=testing@gokesari.com` sends every e-mail the test site
writes (orders, refunds, tickets, admin alerts, statements) to that one inbox
instead of the test accounts' addresses. The subject starts with
`[for <intended recipient>]`. Sign-in codes and sign-in links are **not**
redirected: they still go to the account's own address, where the staging QA
sign-in reads them. The app ignores the variable on gokesari.com, so never set
it on production. On the server: `echo testing@gokesari.com | sudo gk-site env
set gokesari-staging EMAIL_REDIRECT_TO`; the site picks it up at its next
deploy, or at once with `sudo gk-deploy restart gokesari-staging`. To stop it:
`sudo gk-site env unset gokesari-staging EMAIL_REDIRECT_TO`, then restart.

**Mailbox rotation** (owner, 21 Nov 2026): Hostinger lets each mailbox send
about 100 e-mails in any 24 hours. `EMAIL_POOL` lists extra mailboxes that
send in turn: each sends up to `EMAIL_POOL_DAILY_CAP` (default 90) in a
rolling 24 hours, then the next one takes over; the `AUTH_EMAIL_SERVER`
mailbox is tried last. A mailbox the mail server refuses (its limit, or a
wrong password) is paused for an hour and the next one is used at once.
Sends are counted per mailbox in the `email_mailbox_sends` table (no
recipients stored). One combined pool (owner, 21 Nov 2026): both sites list
the same ten mailboxes, `code1` → `code10@gokesari.com`, in the same order,
and no mailbox belongs to one site. Each site counts only its own sends (its
own database), but Hostinger counts both: when their combined total reaches
Hostinger's limit, the refusal pauses that mailbox for an hour and the next
one is used at once. On the server (the same for `gokesari-staging`):

```bash
echo "code1@gokesari.com code2@gokesari.com code3@gokesari.com code4@gokesari.com code5@gokesari.com code6@gokesari.com code7@gokesari.com code8@gokesari.com code9@gokesari.com code10@gokesari.com" | sudo gk-site env set gokesari-prod EMAIL_POOL
sudo gk-site env set gokesari-prod EMAIL_POOL_PASSWORD   # hidden prompt: the mailboxes' password
sudo gk-deploy restart gokesari-prod
```

An entry may also be a full SMTP URL with its own URL-encoded password
(`smtps://code1%40gokesari.com:<password>@smtp.hostinger.com:465`). Without
`EMAIL_POOL` every e-mail goes through `AUTH_EMAIL_SERVER`, as before. A
warning in the site's log names any entry that cannot be used; "All N
mailboxes have sent …" means it is time to add mailboxes.

### Google OAuth

In Google Cloud Console → APIs & Services → Credentials, create an OAuth 2.0
Web application client and set:

- Authorised JavaScript origin: `https://your-domain.com`
- Authorised redirect URI: `https://your-domain.com/api/auth/callback/google`

For a staging subdomain, add its origin and redirect URI to the **same** client
or create a separate one.

The Android/iPhone app (`mobile/`) signs in with Google through this same
client and redirect URI — it opens the site's `/mobile-auth/start` page in the
phone's browser — so it needs nothing extra in Google Cloud Console.

### Mobile app deep links (optional)

So that gokesari.com links open in the installed app rather than the browser,
set these once the store builds exist (values: mobile/README.md, "Deep
links"). Unset, `/.well-known/assetlinks.json` and
`/.well-known/apple-app-site-association` answer 404 and links open in the
browser as before.

```bash
MOBILE_ANDROID_PACKAGE=com.gokesari.app          # test.gokesari.com: com.gokesari.app.preview
MOBILE_ANDROID_CERT_SHA256=<SHA-256 of the app signing certificate>
MOBILE_IOS_APP_IDS=<Apple Team ID>.com.gokesari.app
```

## 3. Deploy

On our server, the **`gk-deploy` agent** deploys each site from its branch:

| Branch | Site | Server slot |
|---|---|---|
| `staging` | test.gokesari.com | `gokesari-staging` |
| `main` | gokesari.com | `gokesari-prod` |

Every minute it compares the branch head with what the site serves (through a
read-only deploy key). A new commit is built in its own release folder
(`npm ci`, `npm run build`, about 5 minutes), started on the idle colour,
health-checked and switched to in Caddy; the old colour stops a minute later.
A failed build or health check changes nothing: the old release keeps serving.
One deploy runs at a time on the whole server. Commands (as root, over
WireGuard): `gk-deploy status`, `gk-deploy now <site>` (rebuild now),
`gk-deploy restart <site>` (same release on the other colour, no build),
`gk-deploy rollback <site>` (previous release, no build). Details:
[scripts/vps-app/README.md](scripts/vps-app/README.md).

Until 17-Nov-2026 Hostinger built and restarted each site from its branch; its
Node.js apps stay as idle fallbacks until 1-Dec-2026 and serve no traffic.

Promotion is the merge of a change's own PR into `main`, which is also the
human approval gate (since 12-Dec-2026; before, a merge of `staging` or of a
`release/*` branch of cherry-picks). Give each environment its **own
database** and its own Cashfree keys — use Cashfree sandbox keys on staging so
no real money moves.

### One PR from CI to production (12-Dec-2026)

Every change keeps **one PR number** from CI through test.gokesari.com to
gokesari.com ([docs/staging-queue/README.md](docs/staging-queue/README.md),
"One PR from CI to production"):

1. The PR is opened **into `main`** (branch from `origin/main`); CI runs on it.
2. Label **`ready-for-staging`**: the "Staging queue" workflow merges the PR's
   head into `staging` by a push (no second PR), tests it on
   test.gokesari.com and labels the same PR **`staging-verified`** (or
   `staging-blocked` / `staging-failed`). The PR stays open.
3. `staging-verified` runs the **"Production database"** check (`prod-db`),
   which applies the PR's migrations to production. It refuses (red) a PR
   that is not verified on its current head commit, or that is labelled
   **`not-for-production`** (testing only; never merged into `main`).
4. In the release window the **same PR is merged into `main`** (below); the
   Post-deploy check comments the live time on it.

Never merge `staging` into a PR branch: it holds work that is not released.
Old-flow PRs into `staging` and release PRs from `staging` / `release/*` still
work until none is left.

### Into staging: the staging queue

Sessions don't merge into `staging` themselves: they label the PR
`ready-for-staging` and the "Staging queue" workflow merges and tests the PRs
on test.gokesari.com one at a time ([docs/staging-queue/README.md](docs/staging-queue/README.md);
needs the `STAGING_QUEUE_TOKEN` secret).

### One production release at a time

On 25 Oct 2026 two releases of the same code reached `main` 75 seconds apart
(#248, #249). Hostinger, which then built the site, did not queue or cancel
overlapping builds; the deploys overlapped, and the site stopped answering for
14 minutes until the app was restarted (E-02,
[incident note](docs/gokesari-audit/INCIDENT_2026-10-25_production_hang.md)).
The server's deploy agent runs one deploy at a time, but a release is only done
once it is checked, so:

1. Before merging into `main`, check that no other release is in flight: no
   other PR being merged into `main`, and gokesari.com serving `main`'s
   head with no deploy running (`sudo gk-deploy status`, or `/sw.js`'s
   `VERSION` against `main`).
2. The PR is **`staging-verified`** and **not** labelled `not-for-production`,
   and its **"Production database"** check is green: it applied the PR's
   migrations to production (automatic since 25-Nov-2026, after two outages
   that day from code going live without them; since 12-Dec-2026 only for a
   staging-verified PR). Never merge while it is red, pending or missing.
3. Merge **one** PR — the change's own PR (merge commit; no squash, so the
   commits are the ones staging tested). Several verified PRs go one after
   another, each checked below before the next.
4. Wait for the post-deploy check below to pass before the next merge into
   `main`, even a docs-only one (it still rebuilds the site).

### After every production deploy

The **Post-deploy check** workflow (`.github/workflows/post-deploy.yml`) runs on
every push to `main`:
- it waits until `/sw.js` serves the pushed commit, or a newer one that
  contains it (up to 30 minutes; a build takes 5–10, longer when the other
  site's build is ahead of it);
- it then needs `/`, `/shops` and `/robots.txt` to answer 200 for four rounds
  in a row, 45 s apart;
- it fails if the version never goes live, if nothing answers it for 5 minutes, or if the site hasn't answered 10
  minutes after it did, and GitHub e-mails the person who pushed;
- it also warns when the push came less than 10 minutes after the previous one;
- then it comments on the merged PR: "🚀 Live on gokesari.com" with the build
  (label `live-on-production`), "Not live yet", "Could not check" (no answer), or
  that the check failed.

The same check runs by hand, from any machine (`gh` signed in). Without
`--version` it only says that the site answers, not which release is live:

```bash
scripts/release/post-deploy-check.sh https://gokesari.com --version "$(git rev-parse origin/main)"
```

**If it says the version is not live** (exit 3), the old release keeps serving
and a restart does not help: read `sudo gk-deploy status` and
`journalctl -u gk-deploy` on the server (still building or queued, or failed).

**If it says there was no answer** (exit 4), nothing is known about the release:
the site is down, or the GitHub machine could not reach it (17-Dec-2026: one
could not for 30 minutes while visitors could). Open the site from another
network. If it opens, re-run the check; don't restart anything. If it does not:

**If the site does not answer:**

1. Restart the site on the server: `sudo gk-deploy restart gokesari-prod`
   (the serving release on the other colour, health-checked before the switch).
   A restart doesn't rebuild or change data.
2. Run the check again (Actions → Post-deploy check → Run workflow, or the
   script).
3. If it still fails:
   - read the logs: `sudo gk-site status gokesari-prod`,
     `journalctl -u 'site@gokesari-prod-*'`, the deploy log
     (`journalctl -u gk-deploy`), and Caddy's (`journalctl -u caddy`);
   - roll back (§9);
   - record what happened, as in the incident note above.

The guest QA tier (`.github/workflows/qa.yml`, or the gokesari-qa agent) is the
fuller production check after a release. The post-deploy check only says
that the new version is live and the site answers.

## 4. Run migrations

Migrations are plain SQL under `drizzle/`. They run **only through two GitHub
Actions workflows**, never during a build (on the server or anywhere else):

| Site | How its databases are migrated |
|---|---|
| test.gokesari.com | **"Test database"** (`.github/workflows/test-db.yml`), automatically on every push to `staging` that adds a migration: backup (`pg_dump`), then migrate the database, then verify. By hand: Actions → "Test database" → Run workflow → `migrate`. Setup: `docs/event-driven-2026-10/DB_AUTOMATION.md`. |
| gokesari.com | **"Production database"** (`.github/workflows/prod-db.yml`), **automatically** on every pull request into `main` (before the merge — its check must be green) and on every push to `main` (safety net), since 25-Nov-2026; only migrations the test database already ran, byte for byte. By hand if needed: `migrate`, source `staging`, confirm `MIGRATE PRODUCTION`, **before** merging staging into `main`. It refuses a migration the test database does not already have. Setup: `docs/event-driven-2026-10/PROD_DB.md`. |

For a local or new database:

```bash
npm run db:migrate                 # apply pending migrations
npm run db:seed -- --minimal       # reference data only — first deploy
```

Use `--minimal` in production: it seeds roles, permissions and the dairy/bakery
catalogue, but **not** the demo shops.

### Why not during the build (Blocker #71)

`npm run build` still starts with `scripts/migrate-on-build.mjs`, the migrator
both workflows use, but it applies nothing unless it runs inside GitHub
Actions with `MIGRATE_ON_BUILD=true`. In any host's build the log shows
`[migrate-on-build] skipped` and the build goes on.

Hostinger builds a preview of every pull request with the site's own
environment variables (until its apps are retired, 1-Dec-2026). While `MIGRATE_ON_BUILD=true` was set in hPanel, the
preview of an unmerged PR migrated the real databases: PRs into `main`
brought 0089–0094 to production early, and on 29 Oct 2026 a PR into
`staging` applied 0114/0115 to the test databases, so staging's own 0114 was
skipped. **Do not set `MIGRATE_ON_BUILD` in hPanel or in a server env file**
(remove it where it is still set); it has no effect there any more.

**The staging gap.** The server deploys a merge into `staging` (Hostinger did
until 17-Nov-2026) while the "Test database" workflow may still be backing up
and migrating, so the new code can be live a few minutes before its migration
(about 6 minutes on 29 Oct 2026).
Pages that use the new tables may fail during that window; everything else
works. If the workflow fails, run it again by hand (`migrate`) — the site
keeps failing on those pages until it succeeds. Production has no gap: its
migration runs before the merge into `main`.

After a migration, check the workflow run's summary (`applied N new
migration(s)`) rather than the deploy log.

Migration policy:

1. Back up before every migration (see §7).
2. Apply to staging first and exercise the app there.
3. Expand-then-contract for breaking changes: add the new column, backfill,
   switch the code, drop the old column in a later release.

### Migration 0016 — encrypting delivery-partner KYC and bank details

Adds six nullable `*_encrypted` columns to `delivery_partners`. It is additive,
so the previous release ignores them and it is safe to apply before deploying.
Rows written before this change keep their old plaintext values until you run
the backfill below. Do this in order, on staging first:

1. **Set `PAN_ENCRYPTION_KEY`** on the host (§2). Without it, a rider
   application that includes a PAN, government-ID, bank-account, IFSC or
   licence number is refused — it never falls back to plaintext — while
   applications without those fields keep working.
2. Back up the database (§7).
3. `npm run db:migrate`.
4. Deploy the release. From here new applications store ciphertext only, and
   no API response contains these fields, encrypted or not.
5. Backfill the older rows, from a machine that can reach the database. The
   app's `.env` is deliberately not loaded, so name the target yourself, and a
   non-local host needs `KYC_BACKFILL_ALLOW_REMOTE=1`:

   ```bash
   export DATABASE_URL=<target> PAN_ENCRYPTION_KEY=<that host's key>
   npx tsx scripts/backfill-delivery-partner-kyc.ts                # dry run, changes nothing
   npx tsx scripts/backfill-delivery-partner-kyc.ts --apply        # write ciphertext, keep plaintext
   # check the output reports mismatches: 0, then:
   npx tsx scripts/backfill-delivery-partner-kyc.ts --apply --null-plaintext --backup-taken
   ```

   `--null-plaintext` only clears a value after re-reading its ciphertext and
   confirming it decrypts to exactly that value, but it cannot be undone
   without the key — hence the backup and the explicit flag. The script is
   idempotent and prints counts only, never a value; re-run it after each
   deploy until no environment is still running a release that writes plaintext.
6. In a later release, once every environment reports `rowsWithPlaintext: 0`,
   drop the six plaintext columns (`pan_number`, `government_id_number`,
   `bank_account_holder_name`, `bank_account_number`, `bank_ifsc`,
   `driving_licence_number`).

### Migration 0024 — duplicate shop registrations

Adds `shop_act_number`, `shop_act_key`, `udyam_number` and `pan_hash` to
`shops`, a partial unique index on `shop_act_key` (every live registration;
rejected and soft-deleted rows excluded) and plain indexes on `pan_hash` and
`udyam_number`. It is additive and every new column starts NULL, so the
unique index cannot fail on existing data, and the previous release keeps
working if it is applied first. Staging first:

1. Back up the database (§7).
2. `npm run db:migrate`.
3. Deploy the release. From here a registration needs a Shop Act, PAN or Udyam
   number, and a duplicate is refused (API.md, `POST /api/shops`).
4. Hash the PANs submitted before this release, so duplicates are found among
   them too. Same safety rules as the KYC backfill above; `PAN_ENCRYPTION_KEY`
   must be the target host's own key:

   ```bash
   export DATABASE_URL=<target> PAN_ENCRYPTION_KEY=<that host's key>
   npx tsx scripts/backfill-shop-pan-hash.ts                                   # dry run
   SHOP_PAN_BACKFILL_ALLOW_REMOTE=1 npx tsx scripts/backfill-shop-pan-hash.ts --apply
   ```

5. List the duplicates already in the database — read-only, deletes nothing;
   choose the record to keep in each group yourself:

   ```bash
   DATABASE_URL=<target> npx tsx scripts/shop-duplicate-report.ts          # table
   DATABASE_URL=<target> npx tsx scripts/shop-duplicate-report.ts --csv    # for a spreadsheet
   ```

   or run `scripts/shop-duplicate-report.sql` with `psql` as the read-only role
   over WireGuard (`gokesari_ro` / `gokesari_test_ro`; RUNBOOK Part 2).
   Shops registered before this release have no Shop Act or Udyam number, so
   for them only the same-name-and-PIN-code grouping applies.

### Migrations 0040–0041 — seller verification

Both are additive (new tables only), so the previous release ignores them.
Staging first:

1. Back up the database (§7).
2. `npm run db:migrate`.
3. Deploy the release. With no KYC settings the app uses the mock vendor
   (`KYC_PROVIDER=mock`), which is right for test.gokesari.com until sandbox
   keys arrive — never for gokesari.com, which the app refuses.
4. Schedule the daily sweep (see §5) — `POST /api/cron/seller-verification`.

Rollback: `scripts/rollback-0040.sql` (drops both tables — back up first).
See `docs/seller-verification/README.md` for settings per site.

## 5. Schedule the background jobs

> **Updated 24-Nov-2026.** This section used to list one crontab line per job
> (daily orders, seller verification, shop acceptance, integration sync). Since
> 19-Oct-2026 there are three entry points instead, and since 17-Nov-2026 they
> run as systemd timers on our server, not as hPanel cron lines.

This is the step that makes subscriptions, timeouts, retries and payouts work.
Without it, no daily orders are generated and no wallets are debited.

| Entry point | When (IST) | Runs |
|---|---|---|
| `POST /api/cron/every-minute` | every minute | timeouts, retries, queued and scheduled sends, payment reconciliation (every 5 min), … |
| `POST /api/cron/hourly` | hourly at :47 | risk scan, dispute and help-desk deadlines, payout retries, rider monthly payout, … |
| `POST /api/cron/daily` | 05:00 | subscription orders (`daily-orders`), seller document upkeep, GST reminders, weekly shop payout (Saturday), dealer payouts, … |

The full job list is in [docs/cron-schedule.md](docs/cron-schedule.md) and the
schedule in [docs/crontab.txt](docs/crontab.txt). Each call carries
`Authorization: Bearer $CRON_SECRET`; every job is idempotent, and each entry
point runs one copy at a time (an overlapping call answers
`{"skipped":true,"reason":"ALREADY_RUNNING"}`).

**On our server:** the timers `gk-cron@<site>-every-minute|hourly|daily`, the
same on both sites; `sudo gk-site cron <site> on|off|status`
([scripts/vps-app/README.md](scripts/vps-app/README.md), "Cron"). The
every-minute timer must fire at whole minutes: the 5-, 10- and 15-minute jobs
run only on matching minutes.

**On any other host**, three crontab lines (UTC):

```bash
* * * * *   curl -fsS --max-time 55  -o /dev/null -X POST https://your-domain.com/api/cron/every-minute -H "Authorization: Bearer $CRON_SECRET"
17 * * * *  curl -fsS --max-time 300 -o /dev/null -X POST https://your-domain.com/api/cron/hourly -H "Authorization: Bearer $CRON_SECRET"
30 23 * * * curl -fsS --max-time 300 -o /dev/null -X POST https://your-domain.com/api/cron/daily -H "Authorization: Bearer $CRON_SECRET"
```

Don't also schedule the old per-job routes (`/api/cron/daily-orders`,
`/api/cron/shop-acceptance`, …): they still answer for a manual run, but
scheduled next to the entry points each job would run twice.

Verify wiring without generating anything:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://your-domain.com/api/cron/daily-orders
# {"status":"ready","timezone":"Asia/Kolkata"}
```

Backfill a missed day:

```bash
curl -X POST https://your-domain.com/api/cron/daily-orders \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" -d '{"date":"2026-08-20"}'
```

The response reports `generated`, `skipped`, `alreadyExisted`, `walletFailures`,
`unavailable` and `errors`. **Alert on `errors` being non-empty and on
`generated` being 0 on a day you expect deliveries** — a silent scheduler
failure is the most damaging outage this system has, because customers simply
stop receiving milk.

## 6. Cashfree

1. Complete KYC and switch the account to Live mode.
2. Copy the live App ID and Secret Key into the environment, and set
   `CASHFREE_ENV=production`.
3. Add a webhook pointing at `https://your-domain.com/api/webhooks/cashfree`
   in the Cashfree dashboard — it authenticates with the same
   `CASHFREE_SECRET_KEY`, there is no separate webhook secret.

The wallet is credited only after the server independently confirms payment
with Cashfree's own API (never from anything the client reports), and
`payments.gateway_payment_id` is UNIQUE, so a replayed callback or a webhook
racing the browser callback cannot credit twice.

Online **order** payments go through the gateway named by `PAYMENT_GATEWAY`
(§2): `CASHFREE` on gokesari.com since 19-Nov-2026; `SANDBOX` (the built-in test
payment page) on test.gokesari.com ([docs/payments-gateway-2026-10.md](docs/payments-gateway-2026-10.md)).
Payment tests on staging use Cashfree sandbox test data only
([docs/testing/cashfree-sandbox-test-data.md](docs/testing/cashfree-sandbox-test-data.md));
the pay step runs through the "Sandbox payment" workflow.

With no Cashfree credentials the app runs in **mock payment mode**, which is
correct for local development but must never reach production — confirm
`CASHFREE_APP_ID` is set before going live.

Since the Cashfree audit of Nov 2026
([docs/payments-cashfree-audit-2026-11/](docs/payments-cashfree-audit-2026-11/README.md)):

- **The site refuses the wrong Cashfree environment.** gokesari.com takes no
  payment (top-up, registration fee, ₹1 check, order checkout), payout or
  Secure ID call while `CASHFREE_ENV` / `CASHFREE_PAYOUT_ENV` /
  `CASHFREE_VERIFICATION_ENV` is `sandbox` or the keys are sandbox (`TEST…`)
  keys; test.gokesari.com refuses `production`. Customers see "Online payment
  is switched off on this site…"; the reason is in the server log.
- Also register `https://your-domain.com/api/webhooks/payments/cashfree`
  (order payments, payment + refund events). Top-up and registration-fee
  orders now carry their own `notify_url`.
- **Admin → Finance → Cashfree set-up & tests** (`/admin/payments/cashfree`)
  shows this site's set-up, asks Cashfree which payment methods are switched
  on, and runs a ₹1 test payment (refunded at once) — use it after every
  change of keys.
- Optional `CASHFREE_REFUND_SPEED=INSTANT` once Cashfree has enabled instant
  refunds (unset = STANDARD).

## 7. Backups

Wallet balances are money. Treat the database accordingly.

On our server (`scripts/vps-db/`, since 17-Nov-2026):

- **pgBackRest** for both instances: continuous WAL archiving, so a restore can
  go to any moment, plus nightly backups (02.30 / 02.50 IST).
- **Nightly `pg_dump`**, encrypted with `age` (02.15 / 02.45 IST); the owner's
  Mac pulls them. There is no off-site copy (owner decision D3, 16-Nov-2026):
  losing the server can lose up to 7 days.
- **A snapshot before every migration or data change** by the GitHub database
  workflows (`vps-db-snapshot`).
- **Restore drills** (`gk-db-restore-drill`) into a scratch instance, monthly
  (first Monday, RUNBOOK Part 2); results in the owner's
  `Test_Cases_Tracking/GOKESARI_DB_RESTORE_DRILLS.xlsx`.
- How to restore, and what each alert means:
  [docs/neon-to-vps-2026-11/RUNBOOK.md](docs/neon-to-vps-2026-11/RUNBOOK.md),
  Part 2.

On any other host, at least:

```bash
# Nightly logical backup, 30-day retention
0 2 * * * pg_dump "$DATABASE_URL" -Fc \
  -f /backups/dairy_$(date +\%F).dump && \
  find /backups -name 'dairy_*.dump' -mtime +30 -delete
```

- Enable point-in-time recovery (WAL archiving) if the provider offers it.
- Store backups off-host.
- **Restore-test quarterly.** An untested backup is a hypothesis, not a backup.

The ledger is append-only and self-verifying, so corruption is detectable:

```sql
-- Must return zero rows: every row's arithmetic must hold.
SELECT id FROM wallet_transactions
WHERE new_balance_paise <> previous_balance_paise + amount_paise;

-- Must return zero rows: no wallet may drift from its ledger.
SELECT w.id, w.balance_paise, COALESCE(SUM(t.amount_paise), 0) AS ledger_sum
FROM wallets w
LEFT JOIN wallet_transactions t ON t.wallet_id = w.id
GROUP BY w.id, w.balance_paise
HAVING w.balance_paise <> COALESCE(SUM(t.amount_paise), 0);
```

Run both as a scheduled integrity check and alert on any output.

## 8. Monitoring

Watch, at minimum:

| Signal | Why |
|---|---|
| Daily cron ran and `errors` is empty | Silent failure stops all deliveries |
| `subscription_orders` with `WALLET_INSUFFICIENT` | Customers needing a top-up |
| 5xx rate on `/api/checkout` and `/api/wallet/*` | Money paths |
| Wallet-vs-ledger drift (query above) | Financial integrity |
| Database connection pool saturation | `max: 20` in production |
| Shops stuck in `PENDING_APPROVAL` | Operator SLA |

On our server, `gk-app-health` checks each site every 5 minutes, and the deploy
agent, backups and databases report to healthchecks.io, which e-mails the owner
([RUNBOOK](docs/neon-to-vps-2026-11/RUNBOOK.md), alerts table).

Application logs go to stdout (on the server: `journalctl -u 'site@<site>-*'`). The audit log (`audit_logs`) records every
sensitive mutation — approvals, classification changes, price changes, wallet
adjustments, refunds, role changes, order status changes — with actor, entity
and before/after values.

### Known scaling limit

Rate limiting is an in-process fixed-window counter, so a horizontally scaled
deployment gets N× the configured limit per window. For a single instance this
is fine. Before scaling out, replace the store in
`src/server/api/rate-limit.ts` with Redis — the interface is one function
(`enforceRateLimit`) and nothing else changes.

## 9. Rollback

The app is stateless; rolling back code is redeploying the previous commit. On
our server: `sudo gk-deploy rollback <site>` switches to the previous release
with no build (run it again to go forward); the commit rolled back from is held
until a newer one arrives.

**Database rollback is the risk.** Drizzle does not generate down-migrations, so:

- Prefer additive, backward-compatible migrations, so the previous release keeps
  working against the new schema.
- For a destructive change, write and test the reverse SQL *before* deploying.
- If a rollback needs a restore, put the app in maintenance first — restoring
  over a live wallet system loses real transactions.

Rollback checklist:

1. Redeploy the previous commit (`gk-deploy rollback <site>`).
2. Confirm `/` and `/api/cron/daily-orders` (GET health) respond.
3. Run the ledger integrity queries from §7.
4. Check for `WALLET_INSUFFICIENT` subscription orders created during the
   incident and retry them once the cause is fixed.

## 10. Pre-launch checklist

- [ ] `AUTH_SECRET` and `CRON_SECRET` are freshly generated, not the dev defaults
- [ ] `DATABASE_URL` uses a non-superuser, and `sslmode=require` (or
      `verify-full`) unless it is the server's local socket
- [ ] Google OAuth redirect URI matches the deployed domain exactly
- [ ] `CASHFREE_APP_ID` is set with `CASHFREE_ENV=production` — confirm the app is not in mock payment mode
- [ ] Migrations applied; `npm run db:seed -- --minimal` run once
- [ ] The three cron entry points scheduled (§5) **and the daily run observed to succeed once**
- [ ] Signed in with the bootstrap admin, then removed `BOOTSTRAP_ADMIN_EMAILS`
- [ ] `PERMANENT_ADMIN_EMAILS` set to the owner accounts that must never be lockable out
- [ ] `PAN_ENCRYPTION_KEY` set, and a copy kept somewhere other than the database backups
- [ ] Backups scheduled and one restore tested
- [ ] Ledger integrity queries scheduled with alerting
- [ ] HTTPS enforced; HTTP redirects to HTTPS
- [ ] A real end-to-end purchase and a real subscription day verified in production
