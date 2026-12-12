/**
 * drizzle/meta/_journal.json: the migrator applies only migrations newer than
 * the newest one a database has recorded. Two entries with the same `when`, or
 * one older than an entry before it, are skipped on a database that recorded
 * the other first — on 24 Oct 2026, 0088_revoked_sessions shared its
 * timestamp with the purchase-lists migration, was skipped on the test
 * database, and every session check failed until 0089 repaired it (D-99).
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
  entries: { idx: number; when: number; tag: string }[];
};
const entries = journal.entries;

describe("migration journal", () => {
  // Since 12-Dec-2026 (one PR from CI to production, docs/staging-queue/README.md)
  // numbers are taken past staging's, and main skips the numbers of work that
  // stays on staging (not-for-production). So gaps are allowed; order is not.
  it("gives each entry the number at the front of its tag, in increasing order", () => {
    entries.forEach((e, i) => {
      expect(e.tag, e.tag).toMatch(/^\d{4}_/);
      expect(e.idx, e.tag).toBe(Number(e.tag.slice(0, 4)));
      if (i > 0) expect(e.idx, `${e.tag} after ${entries[i - 1].tag}`).toBeGreaterThan(entries[i - 1].idx);
    });
  });

  it("gives every migration a later timestamp than the one before it", () => {
    const backwards = entries.slice(1).filter((e, i) => e.when <= entries[i].when);
    expect(backwards.map((e) => { const p = entries[entries.indexOf(e) - 1]; return `${e.tag} (${e.when}) is not after ${p.tag} (${p.when})`; })).toEqual([]);
  });

  it("lists every migration file, and no file that is not there", () => {
    const files = readdirSync("drizzle").filter((f) => f.endsWith(".sql")).map((f) => f.replace(/\.sql$/, "")).sort();
    expect(entries.map((e) => e.tag).sort()).toEqual(files);
  });
});
