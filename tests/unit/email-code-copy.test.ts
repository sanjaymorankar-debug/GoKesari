/**
 * Test site (owner, 02 Dec 2026): with EMAIL_CODE_COPY_TO set, every e-mailed one-time code is
 * also copied to each listed inbox; the original keeps its own address. Never on gokesari.com.
 */
import { describe, expect, it } from "vitest";

import { emailListFrom } from "@/lib/env";
import { codeCopyEmails, codeCopyTargets } from "@/server/email/transport";

const staging = { EMAIL_CODE_COPY_TO: "ceo@example.com, Owner@example.com", NODE_ENV: "production", AUTH_URL: "https://test.gokesari.com", KYC_PRODUCTION_HOST: "gokesari.com" } as const;
const production = { ...staging, AUTH_URL: "https://gokesari.com" } as const;
const code = { to: "shop+1@example.com", subject: "Your GoKesari code", text: "Code 482913", html: "<p>482913</p>", oneTimeCode: true, keepRecipient: true };

describe("emailListFrom", () => {
  it("splits on commas and spaces, lower-cases and drops repeats", () => {
    expect(emailListFrom("a@x.com, B@y.com;a@x.com  c@z.com")).toEqual(["a@x.com", "b@y.com", "c@z.com"]);
    expect(emailListFrom("")).toEqual([]);
    expect(emailListFrom(undefined)).toEqual([]);
  });
});

describe("codeCopyTargets", () => {
  it("is the list on the test site, empty when unset, ignored on gokesari.com", () => {
    expect(codeCopyTargets(staging)).toEqual(["ceo@example.com", "owner@example.com"]);
    expect(codeCopyTargets({ ...staging, EMAIL_CODE_COPY_TO: "" })).toEqual([]);
    expect(codeCopyTargets({ ...staging, EMAIL_CODE_COPY_TO: undefined })).toEqual([]);
    expect(codeCopyTargets(production)).toEqual([]);
  });
});

describe("codeCopyEmails", () => {
  it("copies a code to every inbox, naming its own address", () => {
    const copies = codeCopyEmails(code, staging);
    expect(copies.map((c) => c.to)).toEqual(["ceo@example.com", "owner@example.com"]);
    expect(copies[0].subject).toBe("[code for shop+1@example.com] Your GoKesari code");
    expect(copies[0].text).toBe("Test site: copy of a code e-mailed to shop+1@example.com.\n\nCode 482913");
    expect(copies[0].html).toContain("<p>482913</p>");
    expect(copies.every((c) => c.keepRecipient && c.noCodeCopy)).toBe(true);
  });

  it("skips the inbox the code already goes to", () => {
    expect(codeCopyEmails({ ...code, to: "Owner@Example.com" }, staging).map((c) => c.to)).toEqual(["ceo@example.com"]);
  });

  it("copies nothing for other mail, for a copy itself, or on production", () => {
    expect(codeCopyEmails({ ...code, oneTimeCode: false }, staging)).toEqual([]);
    expect(codeCopyEmails({ ...code, noCodeCopy: true }, staging)).toEqual([]);
    expect(codeCopyEmails(code, production)).toEqual([]);
  });
});
