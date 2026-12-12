#!/usr/bin/env node
// Renumbers a branch's own Drizzle migrations so they follow another branch's
// last one (docs/staging-queue/README.md, "Migration numbers").
//
// Why: tests/unit/migration-journal.test.ts wants every journal entry's idx to
// equal the number at the front of its tag, numbers and `when` both strictly
// increasing (the migrator skips a migration older than the newest one a
// database has recorded). Several PRs often take the same next number;
// whichever reaches staging first keeps it and the others conflict on
// drizzle/meta/_journal.json. This script does the renumbering a session
// would otherwise do by hand. The staging queue runs it too.
//
// Since 12-Dec-2026 (one PR from CI to production) PRs are opened into main
// and numbered past STAGING, which holds everything main has plus work still
// being tested (some of it never released). main can therefore skip numbers
// (gaps are allowed); staging never does.
//
// Two ways to run it:
//
// 1. --past <ref>  (no merge; the PR branch's own commit):
//      node scripts/db/renumber-migrations.mjs --past origin/staging [--since origin/main]
//      git commit -m "Renumber migrations past staging"
//    Renumbers the migrations this branch adds (tags <ref> does not have) so
//    each number and `when` is past <ref>'s newest. Nothing of <ref> is merged
//    into the branch, so staging's unreleased work never rides along to
//    production. --since (default: the merge base with <ref>) is where the
//    branch's own changes start: the files edited for references.
//    --check: change nothing; exit 3 if renumbering is needed, 0 if not.
//
// 2. Inside a merge that stopped on the journal (the old flow, and the
//    queue's merge of a PR into staging):
//      git merge origin/staging            # conflict in drizzle/meta/_journal.json
//      node scripts/db/renumber-migrations.mjs origin/staging
//      git commit --no-edit
//    The journal becomes <base>'s entries + the branch's own entries. An own
//    entry keeps its number when it is already past the base's (then this is
//    a plain union); otherwise it takes the next free number.
//
// Options: --branch <ref> (default HEAD: the branch's side of the merge),
//          --dry-run (print the plan, change nothing).
//
// What it changes (and stages with git add):
//   - drizzle/meta/_journal.json (as above), `when` kept increasing;
//   - drizzle/<old tag>.sql → drizzle/<new tag>.sql, and the branch's
//     drizzle/meta/<NNNN>_snapshot.json if it added one;
//   - scripts/rollback-<NNNN>*.sql files the branch added → the new number;
//   - in files the branch changed: every full old tag (0187_foo) and
//     "rollback-0187" becomes the new one;
//   - in files the branch added (its rollback script, design note): also the
//     bare number ("migration 0187"). The base had no such migration when the
//     branch was cut, so there it can only mean the branch's own. In files
//     the branch only modified it is left alone and listed for a check.
// Exit: 0 renumbered or nothing to do, 1 error, 3 (--check) renumbering needed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const JOURNAL = "drizzle/meta/_journal.json";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const check = args.includes("--check");
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const pastRef = opt("--past");
const branchRef = opt("--branch") ?? "HEAD";
const sinceRef = opt("--since");
const valued = new Set(["--past", "--branch", "--since"]);
const baseRef = pastRef ?? args.find((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));
if (!baseRef) {
  console.error("usage: renumber-migrations.mjs <base-ref> [--branch <ref>] [--dry-run]\n" +
    "       renumber-migrations.mjs --past <ref> [--since <ref>] [--check | --dry-run]");
  process.exit(1);
}

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const journalAt = (ref) => JSON.parse(git("show", `${ref}:${JOURNAL}`));
const pad = (n) => String(n).padStart(4, "0");
const num = (e) => Number(e.tag.slice(0, 4));

const base = journalAt(baseRef);
const branch = journalAt(branchRef);
const baseTags = new Set(base.entries.map((e) => e.tag));
// --past: entries the branch already had where its own work starts (--since,
// or the merge base) are not its own, even if <ref> lacks them.
const sinceTags = new Set();
if (pastRef) {
  const from = git("merge-base", sinceRef ?? baseRef, branchRef);
  try { for (const e of journalAt(from).entries) sinceTags.add(e.tag); } catch { /* no journal there yet */ }
}
const own = branch.entries.filter((e) => !baseTags.has(e.tag) && !sinceTags.has(e.tag));
const ownTags = new Set(own.map((e) => e.tag));

// The base must itself be in order, or this would build on a broken journal.
// Gaps are allowed (main skips migrations that never left staging).
for (const [i, e] of base.entries.entries()) {
  const prev = base.entries[i - 1];
  if (e.idx !== num(e) || (prev && (num(e) <= num(prev) || e.when <= prev.when))) {
    console.error(`base journal is out of order at ${e.tag} (idx ${e.idx}); fix the base first`);
    process.exit(1);
  }
}

// --past: the branch keeps its own journal (main's entries) and only its own
// entries move past <ref>'s newest. Otherwise: <base>'s entries + own entries.
const kept = pastRef ? branch.entries.filter((e) => !ownTags.has(e.tag)) : base.entries;
const entries = kept.map((e) => ({ ...e }));
let lastNum = Math.max(-1, ...base.entries.map(num), ...kept.map(num));
let lastWhen = Math.max(0, ...base.entries.map((e) => e.when), ...kept.map((e) => e.when));
const renames = []; // { from, to } tags
for (const e of own) {
  const n = num(e) > lastNum ? num(e) : lastNum + 1;
  const tag = pad(n) + e.tag.slice(4);
  const when = e.when > lastWhen ? e.when : lastWhen + 100000;
  entries.push({ ...e, idx: n, when, tag });
  lastNum = n; lastWhen = when;
  if (tag !== e.tag) renames.push({ from: e.tag, to: tag });
}

const next = JSON.stringify({ ...branch, entries }, null, 2) + "\n";
const current = pastRef ? git("show", `${branchRef}:${JOURNAL}`) + "\n" : existsSync(JOURNAL) ? readFileSync(JOURNAL, "utf8") : "";
const sameJson = (a, b) => { try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch { return false; } };
if (renames.length === 0 && sameJson(current, next)) {
  console.log(pastRef ? `migrations already follow ${baseRef}; nothing to do` : "migrations already follow the base; nothing to do");
  process.exit(0);
}
for (const r of renames) console.log(`${r.from} → ${r.to}`);
if (own.length === 0) console.log("the branch adds no migrations; journal taken from the base");
if (check) process.exit(3);
if (dryRun) process.exit(0);
if (pastRef && branchRef !== "HEAD") {
  console.error("--past renumbers the checked-out branch: leave out --branch");
  process.exit(1);
}

// Files the branch itself changed: where references to its own tags live.
const mergeBase = sinceRef ? git("merge-base", sinceRef, branchRef) : git("merge-base", baseRef, branchRef);
const touched = new Set(git("diff", "--name-only", mergeBase, branchRef).split("\n").filter(Boolean));
const added = new Set(git("diff", "--name-only", "--diff-filter=A", mergeBase, branchRef).split("\n").filter(Boolean));
const baseFiles = new Set(git("ls-tree", "-r", "--name-only", pastRef ? mergeBase : baseRef).split("\n"));

const moves = [];
for (const { from, to } of renames) {
  const n0 = from.slice(0, 4), n1 = to.slice(0, 4);
  moves.push([`drizzle/${from}.sql`, `drizzle/${to}.sql`]);
  const snap = `drizzle/meta/${n0}_snapshot.json`;
  if (touched.has(snap) && !baseFiles.has(snap)) moves.push([snap, `drizzle/meta/${n1}_snapshot.json`]);
  for (const f of touched) {
    if (f.startsWith(`scripts/rollback-${n0}`) && !baseFiles.has(f)) {
      moves.push([f, `scripts/rollback-${n1}${f.slice(`scripts/rollback-${n0}`.length)}`]);
    }
  }
}
for (const [from] of moves) {
  if (!existsSync(from)) { console.error(`missing ${from}`); process.exit(1); }
}
// Through temporary names, so 0187→0188 and 0188→0189 never clash.
moves.forEach(([from], i) => renameSync(from, `${from}.renumber-${i}`));
moves.forEach(([from, to], i) => renameSync(`${from}.renumber-${i}`, to));
const movedTo = new Map(moves);

// One regex for all replacements, so a new tag is never renamed a second time.
const map = new Map();
for (const { from, to } of renames) {
  map.set(from, to);
  map.set(`rollback-${from.slice(0, 4)}`, `rollback-${to.slice(0, 4)}`);
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const re = map.size
  ? new RegExp([...map.keys()].map(esc).sort((a, b) => b.length - a.length).join("|"), "g")
  : null;
const bare = renames.map((r) => r.from.slice(0, 4));
const bareMap = new Map(renames.map((r) => [r.from.slice(0, 4), r.to.slice(0, 4)]));
const bareRe = bare.length ? new RegExp(`(?<![\\w-])(${bare.join("|")})(?!\\w)`, "g") : null;
const leftovers = new Set();
const edited = [];
for (const f0 of touched) {
  const f = movedTo.get(f0) ?? f0;
  if (f === JOURNAL || !existsSync(f) || !/\.(sql|ts|tsx|js|mjs|md|json|ya?ml|sh|txt)$/.test(f)) continue;
  const text = readFileSync(f, "utf8");
  let changed = re ? text.replace(re, (m) => map.get(m)) : text;
  if (added.has(f0) && bareRe) changed = changed.replace(bareRe, (m) => bareMap.get(m));
  if (changed !== text) { writeFileSync(f, changed); edited.push(f); }
  for (const n of bare) if (new RegExp(`\\b${n}\\b`).test(changed)) leftovers.add(`${f} (${n})`);
}
writeFileSync(JOURNAL, next);

git("add", "-A", "--", JOURNAL, ...moves.flat(), ...edited);
console.log(`journal: ${kept.length} ${pastRef ? "kept" : "base"} + ${own.length} own entries`);
if (edited.length) console.log(`references updated in: ${edited.join(", ")}`);
if (leftovers.size) console.log(`old numbers still mentioned (prose; check by hand): ${[...leftovers].join(", ")}`);
