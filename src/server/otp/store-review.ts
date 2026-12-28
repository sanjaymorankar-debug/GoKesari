/**
 * App store reviewer sign-in (docs/play-store-2026-12; rule storeReviewLogin, off by default).
 *
 * Google Play's and Apple's reviewers must get past sign-in but cannot read the code GoKesari e-mails. While the
 * rule is on, its one `email` gets its fixed `code` instead of a random one: issueCode stores that code in login_otps
 * as usual (hashed, expiring, attempt-capped, rate-limited, audited) and sends no e-mail. The account is an ordinary
 * customer, and its sign-in is never asked for a second factor (secondFactorKind). Off, past `until`, or any other
 * address: nothing changes.
 */
import { normalizeEmail } from "@/lib/contact";
import { getRule } from "@/server/services/settings";

/** End of the `until` day in India (inclusive), or null for no end date. */
export function storeReviewEndsAt(until: string): Date | null {
  if (!until) return null;
  const end = new Date(`${until}T23:59:59.999+05:30`);
  return Number.isNaN(end.getTime()) ? null : end;
}

/** The fixed code for `email` while the reviewer sign-in is in force, else null. Never throws. */
export async function storeReviewCodeFor(email: string, now: Date = new Date()): Promise<string | null> {
  try {
    const rule = await getRule("storeReviewLogin");
    if (!rule.enabled || !rule.code) return null;
    if (normalizeEmail(email) !== normalizeEmail(rule.email)) return null;
    const ends = storeReviewEndsAt(rule.until);
    if (ends && now.getTime() > ends.getTime()) return null;
    return rule.code;
  } catch {
    return null;
  }
}

/** Is this the store reviewer's account, with the reviewer sign-in in force? */
export async function isStoreReviewAccount(user: { email: string }, now: Date = new Date()): Promise<boolean> {
  return (await storeReviewCodeFor(user.email, now)) !== null;
}
