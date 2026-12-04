/**
 * An approved dealer's payout details (src/server/dealers/payout-details.ts): the bank account he verified on his shop
 * or in My Profile is used for his commission, and he adds a missing PAN himself.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { encryptSecret, panBlindIndex } from "@/lib/pan-crypto";
import { resetRateLimits } from "@/server/api/rate-limit";
import { db } from "@/server/db";
import { auditLogs, bankAccounts, dealerCommissionLedger, dealerCommissionMonths, dealerPayoutBatches, dealers, shops } from "@/server/db/schema";
import { heldPayoutView } from "@/server/dealers/commission";
import { closeCommissionMonth } from "@/server/dealers/monthly-payout";
import { payoutDetailsView, saveDealerPan, syncDealerPayoutDetails } from "@/server/dealers/payout-details";
import { saveBankAccount, simulateBankVerification, startBankVerification } from "@/server/services/bank-accounts";
import { createShop, createUser, resetDatabase } from "../helpers/fixtures";

const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
const afterMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 2));
let counter = 0;

beforeEach(async () => {
  await resetDatabase();
  resetRateLimits();
  await db.delete(dealerCommissionLedger);
  await db.delete(dealerCommissionMonths);
});

async function dealer(over: Partial<typeof dealers.$inferInsert> = {}) {
  const user = await createUser({ role: "DEALER" });
  const [d] = await db.insert(dealers).values({ userId: user.id, legalName: "Sai Traders", contactName: "Sai Patil", dealerType: "PROPRIETORSHIP", status: "APPROVED", ...over }).returning();
  return { d, actor: { id: user.id, role: "DEALER" as const } };
}

async function account(userId: string, number: string, over: Partial<typeof bankAccounts.$inferInsert> = {}) {
  const [a] = await db
    .insert(bankAccounts)
    .values({ userId, holderType: over.shopId ? "SHOP" : "CUSTOMER", method: "BANK_ACCOUNT", accountHolderName: "Sai Patil", accountNumberEncrypted: encryptSecret(number), accountNumberLast4: number.slice(-4), ifsc: "HDFC0001234", status: "VERIFIED", verifiedAt: new Date(), ...over })
    .returning();
  return a;
}

async function fresh(id: string) {
  return (await db.select().from(dealers).where(eq(dealers.id, id)))[0];
}

describe("the bank account", () => {
  it("is taken when the dealer verifies it on the existing bank page", async () => {
    const { d, actor } = await dealer();
    const saved = await saveBankAccount({ userId: actor.id, shopId: null }, { method: "BANK_ACCOUNT", accountHolderName: "Sai Patil", accountNumber: "123456789012", ifsc: "HDFC0001234" }, actor);
    expect((await fresh(d.id)).bankStatus).toBe("NOT_PROVIDED");
    expect(await payoutDetailsView(await fresh(d.id))).toMatchObject({ bank: null, unverified: { masked: "••••9012", failed: false }, bankHref: "/profile/bank-account" });

    const started = await startBankVerification(saved.id, actor);
    await simulateBankVerification(started.gatewayOrderId, { outcome: "SUCCESS", method: "UPI" }, actor);
    expect(await fresh(d.id)).toMatchObject({ bankStatus: "VERIFIED", bankAccountLast4: "9012", bankIfsc: "HDFC0001234" });
    expect((await db.select().from(auditLogs).where(eq(auditLogs.entityId, d.id))).map((a) => a.action)).toContain("dealer.payout_details_saved");
  });

  it("prefers the live shop's account, and takes the shop's PAN", async () => {
    const { d, actor } = await dealer();
    const shop = await createShop(actor.id, { status: "APPROVED" });
    await db.update(shops).set({ panNumberEncrypted: encryptSecret("ABCPS1234K"), panHash: panBlindIndex("ABCPS1234K"), panLast4: "234K" }).where(eq(shops.id, shop.id));
    await account(actor.id, "111122223333");
    await account(actor.id, "444455556666", { shopId: shop.id });
    await syncDealerPayoutDetails(actor.id, null);
    expect(await fresh(d.id)).toMatchObject({ bankStatus: "VERIFIED", bankAccountLast4: "6666", panLast4: "234K" });
  });

  it("ignores unverified accounts, other people's accounts and dealers not approved", async () => {
    const { d, actor } = await dealer();
    const other = await createUser();
    await account(other.id, "999988887777");
    await account(actor.id, "111122223333", { status: "PENDING", verifiedAt: null });
    await syncDealerPayoutDetails(actor.id, null);
    expect((await fresh(d.id)).bankStatus).toBe("NOT_PROVIDED");

    const suspended = await dealer({ status: "SUSPENDED" });
    await account(suspended.actor.id, "111122224444");
    await syncDealerPayoutDetails(suspended.actor.id, null);
    expect((await fresh(suspended.d.id)).bankStatus).toBe("NOT_PROVIDED");
  });

  it("keeps a separate verified account, but follows the dealer when he replaces the one in use", async () => {
    const separate = await dealer({ bankStatus: "VERIFIED", bankHolderName: "Sai", bankAccountEnc: encryptSecret("777766665555"), bankAccountLast4: "5555", bankIfsc: "SBIN0001234" });
    await account(separate.actor.id, "111122223333");
    await syncDealerPayoutDetails(separate.actor.id, null);
    expect((await fresh(separate.d.id)).bankAccountLast4).toBe("5555");

    const { d, actor } = await dealer();
    const first = await account(actor.id, "111122223333");
    await syncDealerPayoutDetails(actor.id, null);
    await db.update(bankAccounts).set({ isCurrent: false }).where(eq(bankAccounts.id, first.id));
    const second = await account(actor.id, "444455556666", { status: "PENDING", verifiedAt: null });
    await syncDealerPayoutDetails(actor.id, null);
    expect((await fresh(d.id)).bankAccountLast4).toBe("3333");
    await db.update(bankAccounts).set({ status: "VERIFIED", verifiedAt: new Date() }).where(eq(bankAccounts.id, second.id));
    await syncDealerPayoutDetails(actor.id, null);
    expect((await fresh(d.id)).bankAccountLast4).toBe("6666");
  });
});

describe("the PAN", () => {
  it("is added by the dealer, refused when wrong or someone else's, and locked once used for a payout", async () => {
    const { d, actor } = await dealer();
    const taken = await dealer({ panHash: panBlindIndex("ABCPS1234K"), panLast4: "234K" });
    await expect(saveDealerPan(actor, "ABC")).rejects.toThrow(/10 characters/);
    await expect(saveDealerPan(actor, "ABCPS1234K")).rejects.toThrow(/someone else/);
    expect((await saveDealerPan(actor, "bcdpt2345l")).panLast4).toBe("345L");
    // A typing mistake can be corrected until the PAN is used.
    const corrected = await saveDealerPan(actor, "BCDPT2346L");
    await db.insert(dealerPayoutBatches).values({ dealerId: d.id, totalPaise: 100, payeePanHash: corrected.panHash });
    await expect(saveDealerPan(actor, "BCDPT2347L")).rejects.toThrow(/support/);
    expect((await payoutDetailsView(await fresh(d.id))).panEditable).toBe(false);
    expect((await fresh(taken.d.id)).panLast4).toBe("234K");
  });

  it("is only for an approved dealer", async () => {
    const { actor } = await dealer({ status: "SUSPENDED" });
    await expect(saveDealerPan(actor, "BCDPT2345L")).rejects.toThrow(/approved dealer/);
  });
});

it("the month's close pays a dealer whose account was verified on the bank page earlier", async () => {
  const admin = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" as const };
  const { d, actor } = await dealer();
  await saveDealerPan(actor, "BCDPT2345L");
  await account(actor.id, "111122223333");
  counter += 1;
  await db.insert(dealerCommissionLedger).values({ dealerId: d.id, milestone: "MONTHLY", entryType: "BONUS", accrualKey: `PD:${counter}:${d.id}`, amountPaise: 19_980, basePaise: 19_980, status: "APPROVED", createdAt: new Date(Date.now() - 60_000) });
  expect((await heldPayoutView(d.id, null))?.missing).toEqual(["verified bank account"]);
  const closed = await closeCommissionMonth(month, admin, afterMonth);
  expect(closed.carried).toEqual([]);
  expect(closed.payouts).toHaveLength(1);
  expect(closed.payouts[0]).toMatchObject({ dealerId: d.id, totalPaise: 19_980 });
});
