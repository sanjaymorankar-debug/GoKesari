/**
 * Listed shared mobile numbers (rule `mobileExceptions`, migration 0267): several accounts may carry a listed
 * number and its accounts may register another shop while one waits; every other number behaves as before.
 */
import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { platformSettings, shops, users } from "@/server/db/schema";
import { assertPhoneFree } from "@/server/otp/service";
import { releaseMobileNumber } from "@/server/services/users";
import { clearRuleCache, setRule } from "@/server/services/settings";
import { waitingRegistration } from "@/server/services/shop-registration-draft";
import { preferPrimary } from "@/server/users/shared-mobile";
import { createShop, createUser, resetDatabase, uniqueMobile } from "../helpers/fixtures";

const listed = "9000000001";

async function row(id: string) {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  return u;
}

beforeEach(async () => {
  await resetDatabase();
  await db.delete(platformSettings).where(inArray(platformSettings.key, ["mobileExceptions"]));
  clearRuleCache();
});

async function list(admin: { id: string }) {
  await setRule("mobileExceptions", { mobiles: [listed] }, { id: admin.id, role: "ADMIN" });
}

describe("shared mobile numbers", () => {
  it("P1 an unlisted number stays one account only", async () => {
    const mobile = uniqueMobile();
    await createUser({ mobile });
    await expect(createUser({ mobile })).rejects.toThrow();
    await expect(assertPhoneFree(`+91${mobile}`, null)).rejects.toThrow(/already linked/);
  });

  it("P1 a listed number: further accounts are marked, the first stays the sign-in account", async () => {
    await list(await createUser({ role: "ADMIN" }));
    const first = await createUser({ mobile: listed });
    await assertPhoneFree(`+91${listed}`, null);
    const second = await createUser({ mobile: listed });
    const third = await createUser({ mobile: null });
    await db.update(users).set({ phoneE164: `+91${listed}` }).where(eq(users.id, third.id));
    expect((await row(first.id)).phoneShared).toBe(false);
    expect((await row(second.id)).phoneShared).toBe(true);
    expect((await row(third.id)).phoneShared).toBe(true);
    expect((await preferPrimary(await row(second.id)))?.id).toBe(first.id);
    // Saving the same number again keeps the mark.
    await db.update(users).set({ phoneE164: `+91${listed}` }).where(eq(users.id, second.id));
    expect((await row(second.id)).phoneShared).toBe(true);
    // A new number clears it.
    await db.update(users).set({ phoneE164: `+91${uniqueMobile()}` }).where(eq(users.id, second.id));
    expect((await row(second.id)).phoneShared).toBe(false);
  });

  it("P1 support releases a shared number from one account at a time", async () => {
    const admin = await createUser({ role: "ADMIN" });
    await list(admin);
    const first = await createUser({ mobile: listed });
    const second = await createUser({ mobile: listed });
    const released = await releaseMobileNumber(listed, "test release", { id: admin.id, role: "ADMIN" });
    expect(released.userId).toBe(first.id);
    expect((await row(second.id)).phoneE164).toBe(`+91${listed}`);
  });

  it("P1 only a listed number's account may register while a shop waits", async () => {
    await list(await createUser({ role: "ADMIN" }));
    const exempt = await createUser({ mobile: listed });
    const other = await createUser();
    for (const owner of [exempt, other]) {
      const shop = await createShop(owner.id);
      await db.update(shops).set({ status: "PENDING_APPROVAL" }).where(eq(shops.id, shop.id));
    }
    expect(await waitingRegistration(exempt.id)).toBeNull();
    expect(await waitingRegistration(other.id)).not.toBeNull();
  });
});
