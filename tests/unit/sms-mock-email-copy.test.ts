/**
 * Test site (owner, 28-Nov / 02-Dec-2026): mock SMS are e-mailed to the account's own e-mail and to every
 * SMS_MOCK_EMAIL_TO inbox; never on gokesari.com.
 */
import { describe, expect, it } from "vitest";

import type { ServerEnv } from "@/lib/env";
import { mockSmsEmailSubject, mockSmsEmailTargets, mockSmsRecipients } from "@/server/messaging/sms-whatsapp";
import { smsOtpText } from "@/server/otp/providers";

const env = (over: Partial<ServerEnv> = {}) =>
  ({ NODE_ENV: "production", AUTH_URL: "https://test.gokesari.com", KYC_PRODUCTION_HOST: "gokesari.com", SMS_MOCK_EMAIL_TO: "ceo@example.com, agt@example.com", ...over }) as ServerEnv;

describe("mock SMS e-mail copy", () => {
  it("goes to every listed inbox on the test site", () => {
    expect(mockSmsEmailTargets(env())).toEqual(["ceo@example.com", "agt@example.com"]);
  });

  it("is off when unset or empty, and never on gokesari.com", () => {
    expect(mockSmsEmailTargets(env({ SMS_MOCK_EMAIL_TO: undefined }))).toEqual([]);
    expect(mockSmsEmailTargets(env({ SMS_MOCK_EMAIL_TO: "" }))).toEqual([]);
    expect(mockSmsEmailTargets(env({ AUTH_URL: "https://gokesari.com" }))).toEqual([]);
    expect(mockSmsEmailTargets(env({ AUTH_URL: "https://www.gokesari.com" }))).toEqual([]);
  });

  it("sends to the account's own e-mail first, then the inboxes, without repeats or placeholder addresses", () => {
    const inboxes = ["ceo@example.com", "agt@example.com"];
    expect(mockSmsRecipients("Shop@Example.com", inboxes)).toEqual(["shop@example.com", "ceo@example.com", "agt@example.com"]);
    expect(mockSmsRecipients("ceo@example.com", inboxes)).toEqual(["ceo@example.com", "agt@example.com"]);
    expect(mockSmsRecipients("m919000012701@no-email.gokesari.invalid", inboxes)).toEqual(inboxes);
    expect(mockSmsRecipients(null, inboxes)).toEqual(inboxes);
  });

  it("puts the one-time code in the subject", () => {
    expect(mockSmsEmailSubject("+919000012701", smsOtpText("962221", 5))).toBe("[test SMS to +919000012701] Code 962221");
    expect(mockSmsEmailSubject("+919000012701", "GoKesari: your shop is live.")).toBe("[test SMS to +919000012701] GoKesari: your shop is live.");
  });
});
