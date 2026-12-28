/**
 * docs/play-store-2026-12 — rule storeReviewLogin: the app store reviewer signs in with one fixed code, no e-mail.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ outbox: [] as { to: string; subject: string; text: string }[] }));

vi.mock("@/server/email/transport", () => ({
  emailMode: () => "smtp",
  sendEmail: async (message: { to: string; subject: string; text: string }) => {
    state.outbox.push(message);
  },
  EmailUnavailableError: class extends Error {},
}));

import { resetRateLimits } from "@/server/api/rate-limit";
import { db } from "@/server/db";
import { auditLogs, loginOtps, platformSettings } from "@/server/db/schema";
import { secondFactorKind } from "@/server/otp/second-factor";
import { OTP_INVALID, requestLoginOtp, verifyLoginOtp } from "@/server/otp/service";
import { clearRuleCache, setRule } from "@/server/services/settings";
import { createUser, resetDatabase } from "../helpers/fixtures";

const REVIEWER = "playreview@gokesari.com";
const CODE = "246810";

async function clearMyRules() {
  await db.delete(platformSettings).where(inArray(platformSettings.key, ["storeReviewLogin"]));
  clearRuleCache();
}

beforeEach(async () => {
  state.outbox = [];
  resetRateLimits();
  await resetDatabase();
  await db.delete(loginOtps);
  await clearMyRules();
});

afterEach(clearMyRules);

async function switchOn(extra: Record<string, unknown> = {}) {
  const admin = await createUser({ role: "ADMIN" });
  await setRule("storeReviewLogin", { enabled: true, code: CODE, ...extra }, admin);
  return admin;
}

describe("store reviewer sign-in (rule storeReviewLogin)", () => {
  it("off by default: the reviewer address gets an ordinary e-mailed code", async () => {
    await requestLoginOtp({ email: REVIEWER });
    expect(state.outbox.map((m) => m.to)).toEqual([REVIEWER]);
  });

  it("on: no e-mail is sent, the fixed code signs the reviewer in as an ordinary customer, and it is audited", async () => {
    await switchOn();
    const sent = await requestLoginOtp({ email: REVIEWER });
    expect(sent.status).toBe("SENT");
    expect(state.outbox).toEqual([]);

    const { user, isNewUser } = await verifyLoginOtp({ email: REVIEWER, code: CODE, acceptedTerms: true });
    expect(isNewUser).toBe(true);
    expect(user.role).toBe("CUSTOMER");
    expect(await secondFactorKind(user)).toBeNull();

    const audits = await db
      .select({ newValue: auditLogs.newValue })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "auth.otp_requested"), sql`${auditLogs.newValue}->>'storeReview' = 'true'`));
    expect(audits).toHaveLength(1);
  });

  it("on: the fixed code is single use like any code — the reviewer asks for a code again for each sign-in", async () => {
    await switchOn();
    await requestLoginOtp({ email: REVIEWER });
    await verifyLoginOtp({ email: REVIEWER, code: CODE, acceptedTerms: true });
    await expect(verifyLoginOtp({ email: REVIEWER, code: CODE })).rejects.toThrow(OTP_INVALID);
  });

  it("on: every other address still gets a random e-mailed code, and the fixed code does not work for it", async () => {
    await switchOn();
    await requestLoginOtp({ email: "someone@example.com" });
    expect(state.outbox.map((m) => m.to)).toEqual(["someone@example.com"]);
    const emailed = state.outbox[0].subject.match(/^(\d{4,8}) /)?.[1];
    if (emailed !== CODE) {
      await expect(verifyLoginOtp({ email: "someone@example.com", code: CODE, acceptedTerms: true })).rejects.toThrow(OTP_INVALID);
    }
  });

  it("past the `until` date the reviewer gets an ordinary e-mailed code again", async () => {
    await switchOn({ until: "2020-01-31" });
    await requestLoginOtp({ email: REVIEWER });
    expect(state.outbox.map((m) => m.to)).toEqual([REVIEWER]);
  });
});
