/**
 * Listed mobile numbers (rule `mobileExceptions`, owner 30-Dec-2026). For a number on the list only:
 *   - further accounts may carry it. The database marks them `users.phone_shared` (trigger, migration 0267), which
 *     keeps them out of the one-account-per-mobile unique index. The account that had the number first stays the
 *     one a mobile sign-in opens; the others sign in with their e-mail;
 *   - its accounts may start the next shop registration while an earlier one still waits for its fee or approval.
 * The numbers live in the database (Admin → Settings), never in code.
 */
import { and, asc, eq, isNull } from "drizzle-orm";

import { db } from "@/server/db";
import { users, type User } from "@/server/db/schema";
import { getRule } from "@/server/services/settings";

/** `e164` is the stored form, +91XXXXXXXXXX. */
export async function isSharedMobile(e164: string): Promise<boolean> {
  return (await getRule("mobileExceptions")).mobiles.includes(e164.slice(-10));
}

/** Given any one account found by a mobile number: the account that number stands for. */
export async function preferPrimary(found: User | undefined): Promise<User | undefined> {
  if (!found?.phoneShared || !found.phoneE164) return found;
  const [primary] = await db
    .select()
    .from(users)
    .where(and(eq(users.phoneE164, found.phoneE164), isNull(users.deletedAt)))
    .orderBy(asc(users.phoneShared), asc(users.createdAt))
    .limit(1);
  return primary ?? found;
}

/** May this owner register another shop while one still waits? */
export async function mayRegisterWhileWaiting(ownerId: string): Promise<boolean> {
  const [owner] = await db.select({ phoneE164: users.phoneE164 }).from(users).where(eq(users.id, ownerId));
  return owner?.phoneE164 ? isSharedMobile(owner.phoneE164) : false;
}
