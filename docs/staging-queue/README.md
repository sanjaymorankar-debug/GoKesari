# Staging queue — test.gokesari.com

Several Claude sessions (chat windows) often finish GoKesari work at the same
time. Before this queue each session merged its own PR into `staging`
whenever it was done, so two or three changes could land on test.gokesari.com
minutes apart and nobody tested one before the next arrived (on 3 Nov 2026,
#329 was merged by one session while #325 and #330 waited in others).

The queue merges finished PRs into `staging` **one at a time** and tests each
one on test.gokesari.com before it merges the next. Nobody has to watch it.

Files: `.github/workflows/staging-queue.yml`, `scripts/release/staging-queue.sh`,
`scripts/release/staging-queue-qa.sh`.

## One PR from CI to production (owner, 12-Dec-2026)

> "Next work will get a new PR number, and that PR number will be used from
> CI, staging, and production." — the owner, 12-Dec-2026.

A change keeps **one pull request number** end to end. Before, it had two or
more: a PR into `staging` (e.g. #845), then a release PR into `main` with
cherry-picks (#846). Now:

| Stage | What happens to the **same** PR |
|---|---|
| CI | The PR is opened **into `main`**. CI runs on it as before. |
| Staging | Label it **`ready-for-staging`**. The queue merges the PR's head into `staging` itself (a merge commit it pushes; **no second PR**), waits for the deploy of test.gokesari.com, runs the post-deploy check and the guest QA tier, then labels the PR **`staging-verified`** — or `staging-blocked` / `staging-failed` with a comment. **The PR stays open.** |
| Production database | `staging-verified` starts the "Production database" check (`prod-db`). It applies the PR's migrations to production, only if the PR is staging-verified on its current head commit and not labelled `not-for-production`. Until then the check waits: the job "Waiting for staging?" runs, `prod-db` itself is missing ("Expected — waiting for status to be reported"), which blocks the merge, and nothing fails, so no "Run failed" e-mail (since 18-Dec-2026; before, it was red on every push). It is red only when a commit that already had a green `prod-db` loses its approval. |
| Production | In the release window, the **same PR is merged into `main`**. The server deploys gokesari.com; the Post-deploy check runs and **comments the live time on the PR** (label `live-on-production`). |
| Not for production | Label **`not-for-production`** and say in a PR comment that it is for testing only. It can still go through staging; it must **never** be merged into `main` (its `prod-db` check stays missing). Remove the label once the owner approves it for production. |

Why the PR targets `main`: GitHub closes a PR when it is merged, so the one
PR that lives from CI to production has to be the one into `main`; staging
only receives its commits.

**Never merge `staging` into a PR branch** (also not to resolve a conflict):
`staging` holds work still in testing, some of it `not-for-production`, and
it would reach production with your PR. The queue never does either (see
"Migration numbers" and "Conflicts" below).

### Switch-over

The queue takes PRs into `main` only once `main` has
`scripts/prod-db/staging-gate.sh`, the production gate (this change, after
its own release). Before that, `main`'s "Production database" check would
migrate production as soon as a PR into `main` is opened. The queue's run
summary says which it is ("PRs into main (one PR to production): taken / not
yet"). Until then, and for PRs already open into `staging`, the old flow
below still works unchanged; release PRs from `staging` or `release/*`
branches pass the gate as before.

## For every session (the only rule)

1. Finish the work on a branch **from `origin/main`** and open the PR **into
   `main`**. Say in the PR body whether it is meant for production.
2. Add the label **`ready-for-staging`** (and **`not-for-production`** too if
   it is for testing only, with a comment saying so).
3. **Do not merge it yourself** — not into `staging`, and not into `main`
   before it is `staging-verified`. The queue merges it into `staging`,
   tests it and comments the result on the PR (times in IST).
4. **Stay subscribed to the PR until it is `staging-verified`** and act on the
   queue's comments yourself, without asking the owner:
   - `staging-blocked` → fix on the same branch, push, add `ready-for-staging`
     again;
   - `staging-failed` → fix it **on the same branch** (the PR is still open;
     no separate fix PR), push, and add **`staging-fix`**. The queue merges the
     new commits into `staging` and tests them before anything else. The
     failure comment lists the failing checks and links the run.
5. **Production**: once it is `staging-verified` and the "Production
   database" check is green, the PR is merged into `main` in the release
   window (23.00 IST, or when the owner says release now), one release at a
   time (CLAUDE.md, DEPLOYMENT.md §3). Then wait for the Post-deploy check;
   it comments the live time on the PR.
6. **New commits after `staging-verified`** (a review fix, say) are not on
   staging: the PR loses its green `prod-db` check. Add `ready-for-staging`
   again; the queue tests just the new commits.

A PR that is still being worked on simply has no label; the queue ignores it.
`staging-hold` keeps a labelled PR out of the queue for now.

### Old flow (PRs into `staging`, until none is left)

PRs already open into `staging` are still merged and tested as before; a
`staging-failed` one is fixed by a new PR into `staging` titled `Repair for #<n>: …` (never `Fix #<n>`: GitHub reads "Fix #890" as "close #890" and closed PR #890 when #892 was merged, 18-Dec-2026)
labelled `staging-fix`, and it reaches production through a release PR
(staging → main or a `release/*` branch). Don't open new PRs into `staging`
once the one-PR flow is live.

### Conflicts with staging

A PR into `main` can conflict with work that is only on `staging`. The queue
then labels it `staging-blocked` and says where. Don't merge `staging` in:
- the conflicting change is already on `main` → merge `origin/main` into
  your branch and resolve it there;
- it is only on `staging` (another PR still in testing) → wait until that PR
  reaches `main`, or build on that PR's branch (merge it into yours and say
  so on your PR: yours then carries it to production too, so it can only be
  released with or after it);
- only `drizzle/meta/_journal.json` → see "Migration numbers".

## What the queue does with each PR

Oldest PR first (lowest number; `staging-fix` PRs go before everything):

| Step | What has to hold |
|---|---|
| 1. Checks | the PR's CI (GitHub Actions) is green. If the branch is behind `staging`, the queue updates it and waits for CI again, so what was tested is what lands. **Except (option A, see "Speed" below):** if nothing `staging` gained since the PR branched off changes a file the PR changes, they don't both change `drizzle/`, and staging's own push runs on its head passed, the PR is merged as it is. Staging's CI on the merge (step 4) then tests the two together. |
| 2. Staging idle | no other push-triggered workflow is still running on `staging`. |
| 3. Merge | merge commit into `staging`; the PR gets `staging-testing`. A PR into `main`: the queue merges its head in a scratch clone and pushes the merge commit to `staging` (the PR stays open, no update of its branch: CI on the PR has tested it against `main`, and staging's push CI in step 4 tests it with `staging`). A PR whose head is already on `staging` is tested again without a new merge. |
| 4. Staging runs | every **push run of the merge commit** (CI on staging, "Test database" migration, app builds) passes. Runs on the same commit that the push did not start — the CI of an open `staging` → `main` release PR, or a hand-run tool such as "Sandbox payment" — are not counted, so an open release PR no longer holds the queue (it did on 7 Nov 2026, #363). |
| 5. Deploy | test.gokesari.com serves the merge commit, or a newer `staging` that contains it (`/sw.js` names the build by its commit; `post-deploy-check.sh --version`). A PR tested again without a new merge needs this too. Since 17-Nov-2026 the server's `gk-deploy` agent builds it, about 5 minutes after the merge (Hostinger's auto-deploy before that). If it is not served within 30 minutes, look at `sudo gk-deploy status` and `journalctl -u gk-deploy` on the server. |
| 6. Site answers | `scripts/release/post-deploy-check.sh` — 3 healthy rounds, 45 s apart. If nothing answers for 5 minutes the comment says so: the site is down, or the GitHub runner could not reach it; if the site opens elsewhere, queue the PR again. |
| 7. Guest QA | `tests/qa/guest` (production-safe tier) against test.gokesari.com, one retry per check. Results: the run's `staging-queue-qa-*` artifact. |

Then:

- **passed** → `staging-verified`, and the next PR starts at once. A PR into
  `main` also gets the commit status **`staging-queue/verified`** on the
  commit that was tested (the production gate reads it; the queue's comment
  ends with the same mark as a fallback), and a comment saying what comes
  next for production. The
  exception is a run that has been going for **4 hours**: it starts no new
  PR and hands over. The next run carries on, started by a push to `staging`,
  a label, or the hourly schedule. GitHub stops a run at 350 minutes, and one
  PR can take up to about 90, so the PR in hand always gets its verdict. (On
  20-Nov-2026 a run was cut off during #420's guest QA.) `QUEUE_RUN_BUDGET`
  (seconds) changes the 4 hours;
- **failed** → `staging-failed`, a **"Staging queue paused"** issue is opened
  and nothing else is merged. The comment on the PR tells the owning session
  what failed and how to fix it; the session pushes the fix to the same PR
  (old flow: opens a fix PR) labelled **`staging-fix`**, the queue merges and
  tests only fixes while paused, and
  closes the pause issue itself when one passes — no owner step. If the owning
  session has already ended, the pause issue (GitHub e-mails it) is the cue to
  tell any GoKesari session "fix the staging queue failure". If the
  failure was not caused by the change (host down), close the issue instead.
- **CI red or merge conflict before merging** → `staging-blocked`, the
  `ready-for-staging` label is removed and the queue moves on (nothing was
  merged, so it does not pause). Fix it and add `ready-for-staging` again.
  Only a real merge conflict counts: if GitHub refuses to update the branch
  for any other reason (token, the branch moved meanwhile, GitHub down), the
  PR keeps `ready-for-staging` and the run fails instead.
- **GitHub refuses a write** (label, comment, branch update, merge, tracker)
  → the run fails with a red X and the error in its log and summary. Each run
  first checks that the token can write and stops at once if it cannot; a
  write refused later ends the run after the PR in hand (no new PR is
  started). PRs not dealt with keep `ready-for-staging` and are picked up by
  the next run. (On 3 Nov 2026 the token could read but not write for 5½
  hours, and every run still ended green while #334, #336 and #339 sat
  unmerged.)
- **Merge conflict in the migration journal only** → the queue fixes it
  itself; see "Migration numbers" below.

## Migration numbers

`tests/unit/migration-journal.test.ts` wants each journal entry's `idx` to be
the number at the front of its tag (`drizzle/NNNN_….sql`), numbers and `when`
strictly increasing. Since 12-Dec-2026 **gaps are allowed**: numbers are taken
past **staging's** newest, and `main` skips the numbers of work that stays on
staging (`not-for-production`, or not released yet). Staging itself has no gaps.

### One-PR flow (PRs into `main`)

Number a new migration after **`origin/staging`'s** newest, not `main`'s.
If another PR took the number first, the queue fixes it **on your branch**
without merging staging into it:

1. in a scratch clone it runs
   `scripts/db/renumber-migrations.mjs --past <staging> --since origin/main --check`;
2. if your migrations' numbers or `when` are not past staging's, it runs the
   same without `--check` on your branch: your `.sql` files (and your
   snapshot / rollback scripts) get the next free numbers, your journal keeps
   `main`'s entries plus yours (with a gap where staging has others);
3. it commits and pushes that to your branch, comments what it renumbered
   (🔢), and leaves the PR queued: its CI runs again and the next queue run
   merges it. **Pull before pushing again.**

When the queue then merges your PR into `staging`, the journal conflict (both
sides appended an entry) is resolved by joining the two lists
(`renumber-migrations.mjs HEAD --branch MERGE_HEAD`, which changes no number).
Locally:

```bash
git fetch origin staging main
node scripts/db/renumber-migrations.mjs --past origin/staging --since origin/main   # --check / --dry-run to preview
git commit -m "Renumber migrations past staging"
```

### A migration that waited on staging

The migrator applies only migrations **newer than the newest one a database
has recorded** and skips older ones without an error (D-99, 24 Oct 2026).
With one PR per change, a PR verified on staging can wait (not approved, or
`not-for-production`) while newer migrations are released. When it is
approved later, its migration is older than production's newest and would
be skipped there. The "Production database" check catches this
(`scripts/prod-db/newer-than-prod.sh`) and stops before touching production.
A migration production **already ran**, the same file byte for byte, is not
late and passes: the labels start the check more than once per PR, and the
second run finds what the first applied (on 15-Dec-2026 that run stopped #871
and, with it, every merge into `main`). Edited after production ran it, it
still stops: put the file back and make the change in a new migration.
The way out, on the same PR:

1. keep the old migration as it is (staging has applied it);
2. add a **new** migration, numbered past staging's newest, that does the
   same work **idempotently** (`CREATE TABLE IF NOT EXISTS`,
   `ADD COLUMN IF NOT EXISTS`, `DO $$ … IF NOT EXISTS … $$` for constraints);
3. put `-- superseded-by: <new tag>` in the old migration's SQL (a comment
   changes its hash, which staging already recorded — harmless, the migrator
   only looks at `when`);
4. push and add `ready-for-staging`. Staging runs the new one as a no-op;
   production skips the old one and runs the new one.

### Old flow (PRs into `staging`)

A PR cannot reserve a
number, so PRs opened at the same time all take the next free one. Whichever
lands first keeps it; every other one then conflicts on
`drizzle/meta/_journal.json`. On 24–25 Nov 2026, PAY-2 (#531) had to be
renumbered by hand five times, 0185 → 0190, as #513, #512, #523/#524 and
#525 landed ahead of it.

Since 25 Nov 2026 the queue handles this itself. When a PR's branch cannot be
brought up to date and the **only** conflicting file is the journal, the queue:

1. merges `staging` into the PR branch in a scratch clone;
2. runs `scripts/db/renumber-migrations.mjs origin/staging`, which:
   - moves the PR's own migrations past staging's last one;
   - renames their `.sql` files, any `drizzle/meta/NNNN_snapshot.json` the
     PR added, and its `scripts/rollback-NNNN*.sql`;
   - rewrites the full tags (`0187_foo`, `rollback-0187`) in files the PR
     changed;
   - rewrites bare numbers too, but only in files the PR added;
3. pushes that merge to the PR branch, comments what it renumbered (🔢), and
   carries on with the new head: CI, merge and test as usual.

The same happens when `staging` moves while the PR's checks are running. The
PR stays queued and the next run picks it up.

The queue does not do this for a PR from a fork, which it cannot push to, or
for a conflict in any other file. Those PRs are `staging-blocked` as before.
The session that owns the PR should **pull before pushing again**. If the
queue's comment lists an old number still mentioned in a file the PR only
modified, check that mention by hand.

Sessions can use the same script locally:

```bash
git fetch origin staging && git merge origin/staging   # stops on _journal.json
node scripts/db/renumber-migrations.mjs origin/staging  # add --dry-run to preview
git commit --no-edit
```

The live status is the issue labelled **`staging-queue-tracker`**: one row
per open PR with its state on staging **and** on production ("🚀 ready:
merge this PR", "🚫 testing only", "– waits for staging"), the PRs released
to production lately, and the old flow's verified PRs, all times IST. It is an issue,
not a file, so updating it never triggers another deploy.

## Speed: option A (owner's choice, 20-Nov-2026)

**Measured on 20-Nov-2026** from the queue's run logs for the last 15
verified PRs (17–20 Nov: #406, #408, #410–#413, #416–#419, #421, #423,
#426, #428, #433). Medians for code PRs, in minutes:

| Part | Median (range) |
|---|---|
| (a) The PR's own CI again after the queue updated a branch that was behind (#406, #418, #419, #421, #423) | 32.7 (22.7–36.2) |
| (b) Staging's push runs of the merge commit (CI; "Test database" takes 1–2) | 29.2 (23.3–33.0) |
| (c) The server's deploy (`gk-deploy`) | 0 extra: done about 6 min after the merge, while (b) still runs |
| (d) Post-deploy check | 1.7 |
| (e) Guest QA | 12.6 (11.8–17.5) |
| Merge → verified | 44.2 (37.4–51.1) |

When several PRs wait, each one is behind by the time its turn comes, so it
pays (a) and then (b) to (e). That is about 70–79 min per PR, and five PRs
take about 6 hours. Inside CI, "Unit and integration tests" alone takes 23 of
its roughly 32 minutes.

**The options put to the owner:**

- **A.** Merge a PR that is behind as it is when staging's changes touch none
  of its files.
- **B.** Test 2–3 PRs together.
- **C.** A second test site on the server.
- **D.** Skip staging's CI when the merged tree already passed, and update the
  next PR early.
  (The first half was added on 17-Dec-2026, owner's request: CI skips its tests
  on staging and `main` when exactly the same files already passed, also on a
  PR. See `scripts/ci/scope.sh`.)

**The owner chose A** (20-Nov-2026, 20.30 IST). What it does:

- **When it applies:** a PR that is behind `staging` is merged as it is, with
  no branch update and no second CI run, when all of these hold:
  - staging's own push runs on its head passed (a run named `CI` among them);
  - nothing staging gained since the PR branched off changes a file the PR
    changes (both names of a renamed file count);
  - they don't both change `drizzle/`;
  - neither file list was cut off at GitHub's 300.
- **When it doesn't:** if any of these is in doubt (or an API call fails), the
  branch is updated as before. The queue merges only onto the staging head it
  checked; if staging moved meanwhile, the PR waits for the next run.
- **Expected time:** about 45 min per PR when several wait (from about 75),
  so five PRs take about 3¾ hours.
- **What it gives up:** the PR's own CI no longer tests the PR together with
  staging's newer changes; staging's CI on the merge commit does that instead
  (step 4). A break between the two that shares no file is caught after the
  merge, not before it. An example is a function renamed on staging that the
  PR calls from a file staging did not touch. The PR then gets
  `staging-failed`, the queue pauses, and the owning session opens a
  `staging-fix` PR (until now such a PR was `staging-blocked` before merging).
  The PR's comment says when it was merged as it was.
- **Turning it off:** set the repository variable
  **`STAGING_QUEUE_SKIP_UPDATE`** to `0` (Settings → Secrets and variables →
  Actions → Variables). Every behind PR is then updated as before; no code
  change is needed.
- **Fixed alongside A (owner, 20-Nov-2026):** the queue job stops at
  350 minutes. On 20-Nov-2026 the run that started at 00.18 IST was cut off at
  06.08 IST, during #420's guest QA, so #420 was merged but got no verdict.
  - A run now starts no new PR after 4 hours (see "Then:" above).
  - #420 was given its verdict by hand. Its staging CI had passed, the site
    ran its build, the post-deploy check had passed, and 44 guest checks had
    passed with none failing. #421 then passed the full guest QA on top of it.

## Batches (owner's choice, 25-Nov-2026)

Tested one at a time, a PR takes about 90 minutes on staging, mostly the same
CI run twice (its own, then staging's on the merge). With 21 PRs waiting that
was about 30 hours. So the queue now tests **up to 4 PRs together**:

1. It takes the oldest queued PRs whose own checks have passed (not
   `staging-fix`, not `staging-solo`, not from a fork) and builds a branch
   `queue/batch-<time>` = `staging` + each PR merged in order. A PR whose only
   conflict is the migration journal is renumbered (as under "Migration
   numbers"; the result is pushed to its own branch). A PR with any other
   conflict is left out and keeps its place.
2. That branch goes up as one PR into `staging`, "Staging queue batch: #a, #b, …".
   Its CI tests the combination once.
   - **CI fails:** the batch PR is closed, nothing reaches `staging`, and the
     same PRs are tested **one at a time** in that run, which finds the culprit
     and blocks only it.
3. **CI passes:** the batch PR is merged (one push to `staging`). When the merge
   has exactly the tree CI tested, staging's CI is not waited for again;
   "Test database" (migrations), the deploy, the post-deploy check and the
   guest QA tier run **once** for the batch.
4. **Passes:** the batch PR and every PR in it get `staging-verified` (a PR
   GitHub has not shown as merged is closed with a pointer to the batch).
   **Fails:** they all get `staging-failed` and the queue pauses as for one PR.
   The failing checks in the comments name the culprit; its session opens the
   `Repair for #<n>: …` PR with `staging-fix`.

About 50 minutes per batch of 4 instead of about 90 minutes per PR.

- **Keep a PR out of batches:** add the label `staging-solo` (a risky change, a
  large migration).
- **Turn batches off:** repository variable `STAGING_QUEUE_BATCH_SIZE=1`
  (Settings → Secrets and variables → Actions → Variables). Any other number is
  the batch size; the default is 4.
- **Production:** a release takes the batch as one, by its merge
  `Merge pull request #<batch>` on `staging`.

## Known failures: the queue does not stop (owner's choice, 25-Nov-2026)

Owner: "in case any CI stopped due to defect, switch to next testing and finish
that testing." So with `QUEUE_CONTINUE_ON_FAIL=1` (the workflow's default):

- A PR (or batch) that fails on staging is still labelled `staging-failed`, and
  the issue labelled `staging-queue-paused` is opened (title "… (queue
  continues)"). Its failing guest QA checks are kept in the issue body as
  **known failures**.
- The queue **goes on** merging and testing the next PRs. A later PR whose guest
  QA fails **only** on known failures counts as passed (its comment says so). A
  new failing check, or a failure before QA (CI, migrations, deploy), still
  fails it and is added to the issue.
- Fixes (`staging-fix`) still go first. A fix that passes cleanly closes the issue.
- **Production waits:** a release never goes past a `staging-failed` PR until a
  fix after it is `staging-verified` (the owner's release rule). So staging keeps
  moving, and gokesari.com only ever gets code that has passed.
- Back to the old behaviour (stop until fixed): repository variable
  `STAGING_QUEUE_CONTINUE_ON_FAIL=0`.

## What it does not do

- **Production.** The queue never merges into `main`. Merging the verified PR
  into `main` stays a release step: the owner's approval (release window,
  `not-for-production`) and the one-release-at-a-time rule in CLAUDE.md /
  DEPLOYMENT.md §3.
- **Signed-in QA.** The signed-in tier needs the staging accounts' e-mailed
  sign-in codes, which a GitHub runner cannot read. Run it from a Claude
  session (`gokesari-qa` agent, `gokesari-qa-signin`) after a PR is verified.
- **Mobile store releases and the feature tracker.** Each session still updates
  the Android/iOS apps and the tracker before labelling its PR.

## One-time setup (owner)

Merges made with the workflow's own `GITHUB_TOKEN` start no other workflows,
so staging's CI and the "Test database" migration would never run. The queue
therefore uses a personal token:

1. GitHub → Settings → Developer settings → Personal access tokens →
   **Fine-grained tokens** → Generate new token.
   - Repository access: only `sanjaymorankar-debug/gokesari`.
   - Permissions: **Contents** read and write, **Pull requests** read and
     write, **Issues** read and write, **Actions** read, **Commit statuses**
     **read and write** (since 12-Dec-2026: the `staging-queue/verified`
     status on a verified PR; until it has write, the run warns and the
     production gate reads the mark at the end of the queue's comment
     instead), **Workflows** **read and write** (since 17-Dec-2026: GitHub
     refuses any push that changes a file in `.github/workflows/` from a token
     without it, so such a PR, e.g. #883, could not be merged into staging)
     (Metadata read is added automatically).
   - Expiry: up to 1 year; note the date.
2. Repository → Settings → Secrets and variables → Actions → New repository
   secret: name **`STAGING_QUEUE_TOKEN`**, value the token.

Without the secret every run stops with a warning and changes nothing. With a
token that cannot write (expired, or read-only permissions) every run fails at
its first step with "STAGING_QUEUE_TOKEN cannot write to …" or "… has no write
access …": renew the token with the permissions above and update the secret.
A token without **Workflows** read and write leaves every PR that changes
`.github/workflows/` queued, with "#N left queued: could not push it to staging —
the PR changes a file in .github/workflows/ and STAGING_QUEUE_TOKEN lacks the
Workflows (read and write) permission" in the run's summary. To fix it, edit the
token (GitHub → Settings → Developer settings → Fine-grained tokens → the token →
Edit → Repository permissions → Workflows: Read and write). The token's value stays
the same, so the secret needs no change.

## Tests

`scripts/release/staging-queue.test.sh` runs the queue script against a fake
`gh` (403 / 422 answers, dry runs, the 7 Nov 2026 runs of `f971899` with
the release PR's CI still running — `scripts/release/fixtures/` — and when
option A merges a behind PR as it is or updates it, and a journal-only
conflict renumbered against a local bare repository, and the one-PR flow: a
PR into `main` renumbered on its own branch, merged into staging by a push
and left open, a conflict, a dry run, and the switch-over; nothing goes to
GitHub).
`tests/unit/renumber-migrations.test.ts` covers the renumbering script itself.
CI runs it in the
`scope` job; locally it needs bash 4+ and jq (macOS: `brew install bash jq`).

## Triggers

A PR into `main` or `staging` labelled `ready-for-staging` / `staging-fix`
(for PRs into `main` once this workflow is on `main`), and every push to
`staging`. A dry run started by hand on another branch (Actions → Staging
queue → Run workflow → that branch, dry run ticked) runs that branch's
queue scripts, to try a change of the queue itself. Once this workflow is also on `main` (it travels with the next
production release): an hourly safety net, closing a pause issue, and
Actions → Staging queue → Run workflow (with a dry-run option). Only one queue
run works at a time; it keeps going until nothing is left.
