/**
 * Test site only: rule testSiteAuthRelax (owner, 06-Dec-2026; docs/test-site-auth-relax-2026-12).
 *
 * On test.gokesari.com, with the rule on:
 *   - the mobile number is optional: the order login sheet and the shop-registration identity step count as done
 *     without a mobile, and a shop may be registered with no phone;
 *   - several accounts may share one mobile number (the "number already linked to another account" checks are
 *     skipped; the test database's unique index on users.phone_e164 is replaced by a plain one). Signing in or
 *     recovering an account with a shared number is refused — the e-mail is used instead.
 *
 * On gokesari.com (isProductionSite) this always answers false, whatever the rule says.
 */
import { and, eq, isNull, sql } from "drizzle-orm";

import { isProductionSite } from "@/lib/env";
import { conflict } from "@/lib/errors";
import { db } from "@/server/db";
import { auditLogs, users } from "@/server/db/schema";
import { AUDIT_ACTIONS } from "@/server/services/audit";
import { getRule } from "@/server/services/settings";

export const SHARED_MOBILE_SIGN_IN =
  "This mobile number is used by more than one account on the test site. Please sign in with your e-mail instead.";

export async function testAuthRelaxed(): Promise<boolean> {
  if (isProductionSite()) return false;
  return (await getRule("testSiteAuthRelax").catch(() => null))?.enabled === true;
}

/** How many live accounts hold this mobile number. */
export async function liveAccountsWithPhone(e164: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.phoneE164, e164), isNull(users.deletedAt)));
  return Number(row?.n ?? 0);
}

/** Before an account is looked up by its mobile number: refused when the number is shared (test site only). */
export async function assertMobileNotShared(e164: string): Promise<void> {
  if (!(await testAuthRelaxed())) return;
  if ((await liveAccountsWithPhone(e164)) > 1) throw conflict(SHARED_MOBILE_SIGN_IN, { reason: "SHARED_MOBILE" });
}

/** The account chose Skip on the optional mobile field (an audit row; no column needed for a test-only switch). */
export async function mobileSkipped(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(and(eq(auditLogs.entityType, "user"), eq(auditLogs.entityId, userId), eq(auditLogs.action, AUDIT_ACTIONS.MOBILE_SKIPPED)))
    .limit(1);
  return Boolean(row);
}

export const MOBILE_NOT_OPTIONAL = "Please enter your mobile number.";
