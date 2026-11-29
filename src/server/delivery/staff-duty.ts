/**
 * docs/shop-staff-duty-2026-11 (rule shopStaffDuty, migration 0237): a shop's own delivery person
 * switches themselves On duty / Off duty from their phone, like the GoKesari rider's Online switch.
 *
 * - The person signs in with the mobile the shop saved for them (a verified mobile on the account);
 *   every active staff row with that mobile is theirs — one switch covers every shop they deliver for.
 * - Going on duty needs a location fix; the duty page keeps sending it (`reportStaffLocation`).
 * - With the rule on, "available" means on duty AND a location newer than maxLocationAgeMinutes
 *   (`availableStaffWhere`), and the every-minute cron takes stale staff off duty (`runStaffDutySweep`).
 * - The shop owner can still take someone off duty; only the person can put themselves on duty.
 * Rule off: nothing here runs and the owner's buttons work as before.
 */
import { and, eq, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";

import { forbidden, notFound, validationFailed } from "@/lib/errors";
import { db } from "@/server/db";
import { shopDeliveryStaff, shops, users } from "@/server/db/schema";
import { getRule } from "@/server/services/settings";

export type StaffDutyRule = { enabled: boolean; maxLocationAgeMinutes: number };

export async function getStaffDutyRule(): Promise<StaffDutyRule> {
  return getRule("shopStaffDuty");
}

/** True when a location taken at `at` is still live under the rule. */
export function isLocationFresh(at: Date | null | undefined, rule: Pick<StaffDutyRule, "maxLocationAgeMinutes">, now = new Date()): boolean {
  if (!at) return false;
  const age = now.getTime() - at.getTime();
  return age >= -60_000 && age <= rule.maxLocationAgeMinutes * 60_000;
}

/** What the owner sees: on duty with a live location, on duty but the location went quiet, or off duty. */
export type StaffDutyState = "ON_DUTY" | "STALE" | "OFF_DUTY";

export function staffDutyState(
  row: { isActive: boolean; isAvailable: boolean; lastLocationAt: Date | null },
  rule: StaffDutyRule,
  now = new Date(),
): StaffDutyState {
  if (!row.isActive || !row.isAvailable) return "OFF_DUTY";
  if (!rule.enabled) return "ON_DUTY";
  return isLocationFresh(row.lastLocationAt, rule, now) ? "ON_DUTY" : "STALE";
}

/**
 * The WHERE for "this shop's staff who can take a delivery now": active and on duty, and — with the
 * rule on — a location newer than maxLocationAgeMinutes (database clock, so app clocks do not matter).
 */
export function availableStaffWhere(shopId: string, rule: StaffDutyRule): SQL {
  const base = [eq(shopDeliveryStaff.shopId, shopId), eq(shopDeliveryStaff.isActive, true), eq(shopDeliveryStaff.isAvailable, true)];
  if (rule.enabled) {
    base.push(sql`${shopDeliveryStaff.lastLocationAt} > now() - make_interval(mins => ${rule.maxLocationAgeMinutes}::int)`);
  }
  return and(...base)!;
}

function checkPoint(latitude: number, longitude: number) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) {
    throw validationFailed("Could not read your location. Try again.");
  }
}

export interface MyDutyShop {
  staffId: string;
  shopId: string;
  shopName: string;
  name: string;
}

export interface MyDutyView {
  enabled: boolean;
  /** The account's verified mobile matches at least one active delivery person of a shop. */
  linked: boolean;
  /** The account has no verified mobile (signed in by e-mail only). */
  needsMobile: boolean;
  onDuty: boolean;
  onDutySince: string | null;
  lastLocationAt: string | null;
  /** The last change was the automatic one (location went quiet). */
  autoOff: boolean;
  maxLocationAgeMinutes: number;
  shops: MyDutyShop[];
}

async function myStaffRows(userId: string) {
  const [user] = await db.select({ phoneE164: users.phoneE164, phoneVerifiedAt: users.phoneVerifiedAt }).from(users).where(eq(users.id, userId));
  if (!user?.phoneE164 || !user.phoneVerifiedAt) return { needsMobile: true, rows: [] };
  const rows = await db
    .select({
      id: shopDeliveryStaff.id,
      shopId: shopDeliveryStaff.shopId,
      shopName: shops.name,
      name: shopDeliveryStaff.name,
      isAvailable: shopDeliveryStaff.isAvailable,
      onDutySince: shopDeliveryStaff.onDutySince,
      lastLocationAt: shopDeliveryStaff.lastLocationAt,
      dutyChangedBy: shopDeliveryStaff.dutyChangedBy,
      linkedUserId: shopDeliveryStaff.linkedUserId,
    })
    .from(shopDeliveryStaff)
    .innerJoin(shops, eq(shops.id, shopDeliveryStaff.shopId))
    .where(and(eq(shopDeliveryStaff.phoneE164, user.phoneE164), eq(shopDeliveryStaff.isActive, true)))
    .orderBy(shops.name);
  // A row linked to another account (the shop moved this mobile to someone else) is not this account's.
  return { needsMobile: false, rows: rows.filter((r) => r.linkedUserId === null || r.linkedUserId === userId) };
}

function toView(rule: StaffDutyRule, needsMobile: boolean, rows: Awaited<ReturnType<typeof myStaffRows>>["rows"]): MyDutyView {
  const on = rows.filter((r) => r.isAvailable);
  const since = on.map((r) => r.onDutySince).filter((d): d is Date => d != null).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  const last = rows.map((r) => r.lastLocationAt).filter((d): d is Date => d != null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return {
    enabled: rule.enabled,
    linked: rows.length > 0,
    needsMobile,
    onDuty: on.length > 0,
    onDutySince: since?.toISOString() ?? null,
    lastLocationAt: last?.toISOString() ?? null,
    autoOff: on.length === 0 && rows.some((r) => r.dutyChangedBy === "AUTO"),
    maxLocationAgeMinutes: rule.maxLocationAgeMinutes,
    shops: rows.map((r) => ({ staffId: r.id, shopId: r.shopId, shopName: r.shopName, name: r.name })),
  };
}

export async function getMyDuty(userId: string): Promise<MyDutyView> {
  const rule = await getStaffDutyRule();
  if (!rule.enabled) return toView(rule, false, []);
  const { needsMobile, rows } = await myStaffRows(userId);
  return toView(rule, needsMobile, rows);
}

async function requireMine(userId: string) {
  const rule = await getStaffDutyRule();
  if (!rule.enabled) throw forbidden("The delivery staff duty switch is not switched on.");
  const { needsMobile, rows } = await myStaffRows(userId);
  if (needsMobile) throw forbidden("Sign in with the mobile number your shop saved for you.");
  if (rows.length === 0) throw notFound("Delivery staff for this mobile number");
  return { rule, ids: rows.map((r) => r.id) };
}

/** The person goes on duty (needs a location) or off duty — on every shop that saved their mobile. */
export async function setMyDuty(userId: string, input: { onDuty: true; latitude: number; longitude: number } | { onDuty: false }): Promise<MyDutyView> {
  const { rule, ids } = await requireMine(userId);
  const now = new Date();
  if (input.onDuty) {
    checkPoint(input.latitude, input.longitude);
    await db
      .update(shopDeliveryStaff)
      .set({
        isAvailable: true,
        // Already on duty: keep when the duty started.
        onDutySince: sql`CASE WHEN ${shopDeliveryStaff.isAvailable} AND ${shopDeliveryStaff.onDutySince} IS NOT NULL THEN ${shopDeliveryStaff.onDutySince} ELSE ${now.toISOString()}::timestamptz END`,
        lastLatitude: input.latitude,
        lastLongitude: input.longitude,
        lastLocationAt: now,
        dutyChangedBy: "STAFF",
        linkedUserId: userId,
        updatedAt: now,
      })
      .where(inArray(shopDeliveryStaff.id, ids));
  } else {
    await db
      .update(shopDeliveryStaff)
      .set({ isAvailable: false, onDutySince: null, dutyChangedBy: "STAFF", linkedUserId: userId, updatedAt: now })
      .where(inArray(shopDeliveryStaff.id, ids));
  }
  const { needsMobile, rows } = await myStaffRows(userId);
  return toView(rule, needsMobile, rows);
}

/** The duty page's heartbeat while on duty: the newest location. Rows that are off duty are left alone. */
export async function reportStaffLocation(userId: string, latitude: number, longitude: number): Promise<MyDutyView> {
  const { rule, ids } = await requireMine(userId);
  checkPoint(latitude, longitude);
  const now = new Date();
  await db
    .update(shopDeliveryStaff)
    .set({ lastLatitude: latitude, lastLongitude: longitude, lastLocationAt: now, linkedUserId: userId })
    .where(and(inArray(shopDeliveryStaff.id, ids), eq(shopDeliveryStaff.isAvailable, true)));
  const { needsMobile, rows } = await myStaffRows(userId);
  return toView(rule, needsMobile, rows);
}

/**
 * Every-minute cron: with the rule on, staff on duty whose location is older than
 * maxLocationAgeMinutes (or who never sent one) go off duty. Idempotent; a no-op while the rule is off.
 */
export async function runStaffDutySweep(): Promise<{ enabled: boolean; offDuty: number }> {
  const rule = await getStaffDutyRule();
  if (!rule.enabled) return { enabled: false, offDuty: 0 };
  const cutoff = sql`now() - make_interval(mins => ${rule.maxLocationAgeMinutes}::int)`;
  const changed = await db
    .update(shopDeliveryStaff)
    .set({ isAvailable: false, onDutySince: null, dutyChangedBy: "AUTO", updatedAt: new Date() })
    .where(
      and(
        eq(shopDeliveryStaff.isActive, true),
        eq(shopDeliveryStaff.isAvailable, true),
        or(isNull(shopDeliveryStaff.lastLocationAt), and(isNotNull(shopDeliveryStaff.lastLocationAt), lt(shopDeliveryStaff.lastLocationAt, cutoff))),
      ),
    )
    .returning({ id: shopDeliveryStaff.id });
  return { enabled: true, offDuty: changed.length };
}
