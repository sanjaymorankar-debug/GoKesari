/**
 * An approved dealer's payout details (owner, 04-Dec-2026; docs/dealer-programme/MONTHLY_PAYOUT.md).
 *
 * The application form is closed once a dealer is approved, so a free franchisee approved without a bank account or
 * PAN could never be paid. There is no second bank form: the dealer uses the bank pages he already has (his shop's
 * payout account, or his own account in My Profile), with their codes and verification. As soon as an account is
 * verified there, dealer payouts use it:
 *   - when the verification succeeds (settleAttempt, the bank check);
 *   - every day, and before a month is closed, for accounts verified earlier.
 * A dealer already paid to a verified account keeps it, unless he has since replaced that same account: then payouts
 * follow him to the new one once it is verified. UPI IDs are not used (commission is a bank transfer).
 *
 * The PAN comes from his live shop; without one there he adds it on /dealer (saveDealerPan).
 */
import { and, eq, isNotNull, ne } from "drizzle-orm";

import { maskAccountNumber } from "@/lib/bank-accounts";
import { conflict, forbidden, validationFailed } from "@/lib/errors";
import { decryptSecret, encryptSecret, maskPan, panBlindIndex } from "@/lib/pan-crypto";
import { enforceRateLimit } from "@/server/api/rate-limit";
import { db, type DbClient } from "@/server/db";
import { bankAccounts, dealerDocuments, dealerPayoutBatches, dealers, dealerSalespeople, dealerVerifications, type BankAccount, type Dealer, type UserRole } from "@/server/db/schema";
import { requireDualStepUp } from "@/server/dual-auth/step-up";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";

interface Actor {
  id: string;
  role: UserRole;
}

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** The account as one comparable string, or null when it cannot be read. */
function accountKey(enc: string | null, ifsc: string | null): string | null {
  if (!enc || !ifsc) return null;
  try {
    return `${ifsc.toUpperCase()}:${decryptSecret(enc)}`;
  } catch {
    return null;
  }
}

async function liveShop(userId: string, client: DbClient) {
  const { liveShopForUser } = await import("@/server/onboarding-v2/franchise");
  return liveShopForUser(userId, client);
}

/** The PAN is not on another person's dealer account or team membership. */
async function panFree(panHash: string, userId: string, client: DbClient): Promise<boolean> {
  const others = [
    ...(await client.select({ userId: dealers.userId }).from(dealers).where(and(eq(dealers.panHash, panHash), ne(dealers.status, "REJECTED")))),
    ...(await client.select({ userId: dealerSalespeople.userId }).from(dealerSalespeople).where(eq(dealerSalespeople.panHash, panHash))),
  ];
  return others.every((o) => o.userId === userId);
}

/**
 * Brings the verified bank account (and the shop's PAN) of this user to his approved dealer record. Does nothing for
 * anyone else. Idempotent; audited when it changes anything. Returns the dealer, or null when the user is not one.
 */
export async function syncDealerPayoutDetails(userId: string, actor: Actor | null): Promise<Dealer | null> {
  const result = await db.transaction(async (tx) => {
    const [dealer] = await tx.select().from(dealers).where(eq(dealers.userId, userId)).for("update");
    if (!dealer || dealer.isInternal || dealer.status !== "APPROVED") return null;
    const shop = await liveShop(userId, tx);
    const fill: Partial<typeof dealers.$inferInsert> = {};

    const accounts = await tx
      .select()
      .from(bankAccounts)
      .where(and(eq(bankAccounts.userId, userId), eq(bankAccounts.method, "BANK_ACCOUNT")));
    const usable = accounts.filter((a) => a.isCurrent && a.status === "VERIFIED" && accountKey(a.accountNumberEncrypted, a.ifsc));
    const pick = (shop && usable.find((a) => a.shopId === shop.id)) ?? usable.find((a) => a.shopId === null) ?? null;
    if (pick) {
      const paidTo = accountKey(dealer.bankAccountEnc, dealer.bankIfsc);
      const same = (a: BankAccount) => accountKey(a.accountNumberEncrypted, a.ifsc) === paidTo;
      const replaced = paidTo !== null && accounts.some((a) => !a.isCurrent && same(a)) && !accounts.some((a) => a.isCurrent && same(a));
      if (dealer.bankStatus !== "VERIFIED" || replaced) {
        Object.assign(fill, {
          bankHolderName: pick.accountHolderName,
          bankAccountEnc: pick.accountNumberEncrypted,
          bankAccountLast4: pick.accountNumberLast4,
          bankIfsc: pick.ifsc,
          bankStatus: "VERIFIED" as const,
          bankVerifiedAt: pick.verifiedAt ?? new Date(),
          bankStatusReason: pick.shopId ? "The shop's verified payout account." : "The verified account in My Profile.",
          bankCheckRef: pick.gatewayReference,
        });
      }
    }
    if (!dealer.panHash && shop?.panHash && shop.panNumberEncrypted && (await panFree(shop.panHash, userId, tx))) {
      Object.assign(fill, { panEnc: shop.panNumberEncrypted, panHash: shop.panHash, panLast4: shop.panLast4 });
    }
    if (!Object.keys(fill).length) return { dealer, bankAdded: false };

    const [after] = await tx.update(dealers).set({ ...fill, updatedAt: new Date() }).where(eq(dealers.id, dealer.id)).returning();
    await recordAudit(
      {
        actorId: actor?.id ?? null,
        actorRole: actor?.role ?? null,
        action: AUDIT_ACTIONS.DEALER_PAYOUT_DETAILS_SAVED,
        entityType: "dealer",
        entityId: dealer.id,
        previousValue: { panLast4: dealer.panLast4, bankLast4: dealer.bankAccountLast4, bankStatus: dealer.bankStatus },
        newValue: { via: "verified_account_reused", panLast4: after.panLast4, bankLast4: after.bankAccountLast4, bankStatus: after.bankStatus, bankAccountId: fill.bankAccountEnc ? pick?.id : null },
      },
      tx,
    );
    return { dealer: after, bankAdded: Boolean(fill.bankAccountEnc) };
  });
  // A paid franchise waiting for its owner's KYC, as after the dealer bank check.
  if (result?.bankAdded) {
    const { goLiveAfterKyc } = await import("@/server/franchise/booking");
    await goLiveAfterKyc(result.dealer.id).catch((e: unknown) => console.error("[dealers] franchise go-live failed", result.dealer.id, e));
  }
  return result?.dealer ?? null;
}

/** The same, never failing its caller (a verification, the dealer page); the daily run catches up. */
export async function bankVerifiedForDealer(userId: string, actor: Actor | null): Promise<Dealer | null> {
  return syncDealerPayoutDetails(userId, actor).catch((e: unknown) => {
    console.error("[dealers] payout details sync failed", userId, e);
    return null;
  });
}

/** Every approved dealer, one at a time (the daily job, and before a month is closed). */
export async function syncAllDealerPayoutDetails(): Promise<void> {
  const rows = await db
    .select({ userId: dealers.userId })
    .from(dealers)
    .where(and(eq(dealers.status, "APPROVED"), eq(dealers.isInternal, false), isNotNull(dealers.userId)));
  for (const { userId } of rows) await bankVerifiedForDealer(userId!, null);
}

/** A PAN already checked, accepted or used for a payout (TDS counts per PAN) is changed only by GoKesari. */
async function panLocked(dealer: Dealer, client: DbClient = db): Promise<boolean> {
  if (!dealer.panHash) return false;
  const [[checked], [accepted], [paid]] = await Promise.all([
    client
      .select({ id: dealerVerifications.dealerId })
      .from(dealerVerifications)
      .where(and(eq(dealerVerifications.dealerId, dealer.id), eq(dealerVerifications.docType, "PAN"), eq(dealerVerifications.numberKey, dealer.panHash), eq(dealerVerifications.status, "VERIFIED")))
      .limit(1),
    client
      .select({ id: dealerDocuments.id })
      .from(dealerDocuments)
      .where(and(eq(dealerDocuments.dealerId, dealer.id), eq(dealerDocuments.docType, "PAN"), eq(dealerDocuments.status, "ACCEPTED")))
      .limit(1),
    client
      .select({ id: dealerPayoutBatches.id })
      .from(dealerPayoutBatches)
      .where(and(eq(dealerPayoutBatches.payeePanHash, dealer.panHash), ne(dealerPayoutBatches.status, "CANCELLED")))
      .limit(1),
  ]);
  return Boolean(checked || accepted || paid);
}

/** The approved dealer adds his PAN, or corrects it before it was used. */
export async function saveDealerPan(actor: Actor, rawPan: string): Promise<Dealer> {
  const pan = rawPan.trim().toUpperCase();
  if (!PAN.test(pan)) throw validationFailed("A PAN is 10 characters, like ABCDE1234F.", { fields: { pan: "Check the PAN." } });
  enforceRateLimit(`dealer-pan:${actor.id}`, { limit: 10, windowMs: 3_600_000 });
  const panHash = panBlindIndex(pan);
  // The same two codes as a bank change: the PAN decides who is paid and whose tax is deducted.
  await requireDualStepUp(actor.id, "BANK_CHANGE");
  return db.transaction(async (tx) => {
    const [dealer] = await tx.select().from(dealers).where(eq(dealers.userId, actor.id)).for("update");
    if (!dealer || dealer.status !== "APPROVED") throw forbidden("Only an approved dealer adds a PAN here.");
    if (dealer.panHash === panHash) return dealer;
    if (await panLocked(dealer, tx)) throw conflict("Your PAN is already checked or used for a payout. Ask GoKesari support to change it.", { fields: { pan: "Cannot be changed here." } });
    if (!(await panFree(panHash, actor.id, tx))) throw conflict("This PAN is already on file for someone else. Ask GoKesari to check it.", { fields: { pan: "Already on file." } });
    if (dealer.gstin && dealer.gstin.slice(2, 12) !== pan) throw validationFailed("This PAN does not match your GSTIN.", { fields: { pan: "GSTIN and PAN do not match." } });
    const [after] = await tx.update(dealers).set({ panEnc: encryptSecret(pan), panHash, panLast4: pan.slice(-4), updatedAt: new Date() }).where(eq(dealers.id, dealer.id)).returning();
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.DEALER_PAYOUT_DETAILS_SAVED, entityType: "dealer", entityId: dealer.id, previousValue: { panLast4: dealer.panLast4 }, newValue: { via: "dealer", panLast4: after.panLast4 } },
      tx,
    );
    return after;
  });
}

export interface PayoutDetailsView {
  panMasked: string | null;
  panEditable: boolean;
  /** The account commission is paid to; null until one is verified. */
  bank: { masked: string; ifsc: string; holderName: string } | null;
  /** Saved on a bank page, not verified yet. */
  unverified: { masked: string; failed: boolean } | null;
  /** The bank page to add, verify or change the account on. */
  bankHref: string;
}

export async function payoutDetailsView(dealer: Dealer): Promise<PayoutDetailsView> {
  const userId = dealer.userId;
  const [shop, locked, current] = await Promise.all([
    userId ? liveShop(userId, db) : null,
    panLocked(dealer),
    userId
      ? db.select().from(bankAccounts).where(and(eq(bankAccounts.userId, userId), eq(bankAccounts.isCurrent, true)))
      : [],
  ]);
  const shopAccount = shop ? current.find((a) => a.shopId === shop.id) : undefined;
  const ownAccount = current.find((a) => a.shopId === null);
  const waiting = [shopAccount, ownAccount].find((a) => a && a.method === "BANK_ACCOUNT" && a.status !== "VERIFIED") ?? null;
  // A shop paid by UPI keeps its UPI ID; the commission account is then the dealer's own one.
  const onShop = waiting ? waiting.shopId !== null : Boolean(shop) && shopAccount?.method !== "UPI";
  const verified = dealer.bankStatus === "VERIFIED" && dealer.bankAccountLast4 && dealer.bankIfsc;
  return {
    panMasked: dealer.panLast4 ? maskPan(dealer.panLast4) : null,
    panEditable: !locked,
    bank: verified ? { masked: maskAccountNumber(dealer.bankAccountLast4)!, ifsc: dealer.bankIfsc!, holderName: dealer.bankHolderName ?? dealer.legalName } : null,
    unverified: waiting ? { masked: maskAccountNumber(waiting.accountNumberLast4)!, failed: waiting.status === "FAILED" } : null,
    bankHref: onShop ? `/shop/bank-account?shop=${shop!.id}` : "/profile/bank-account",
  };
}
