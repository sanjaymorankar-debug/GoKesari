/**
 * Test site (owner, 02 Dec 2026): with EMAIL_CODE_COPY_TO set, every e-mailed one-time code is
 * also copied to that inbox; the original keeps its own address. Never on gokesari.com.
 */
import { describe, expect, it } from "vitest";

import { codeCopyEmail, codeCopyTarget } from "@/server/email/transport";

const staging = { EMAIL_CODE_COPY_TO: "owner@example.com", NODE_ENV: "production", AUTH_URL: "https://test.gokesari.com", KYC_PRODUCTION_HOST: "gokesari.com" } as const;
const production = { ...staging, AUTH_URL: "https://gokesari.com" } as const;
const code = { to: "shop+1@example.com", subject: "Your GoKesari code", text: "Code 482913", html: "<p>482913</p>", oneTimeCode: true, keepRecipient: true };

describe("codeCopyTarget", () => {
  it("is the inbox on the test site, off when unset, ignored on gokesari.com", () => {
    expect(codeCopyTarget(staging)).toBe("owner@example.com");
    expect(codeCopyTarget({ ...staging, EMAIL_CODE_COPY_TO: "" })).toBeNull();
    expect(codeCopyTarget({ ...staging, EMAIL_CODE_COPY_TO: undefined })).toBeNull();
    expect(codeCopyTarget(production)).toBeNull();
  });
});

describe("codeCopyEmail", () => {
  it("copies a code to the inbox, naming its own address", () => {
    const copy = codeCopyEmail(code, staging);
    expect(copy?.to).toBe("owner@example.com");
    expect(copy?.subject).toBe("[code for shop+1@example.com] Your GoKesari code");
    expect(copy?.text).toBe("Test site: copy of a code e-mailed to shop+1@example.com.\n\nCode 482913");
    expect(copy?.html).toContain("<p>482913</p>");
    expect(copy?.keepRecipient).toBe(true);
  });

  it("copies nothing for other mail, for a code already going to the inbox, or on production", () => {
    expect(codeCopyEmail({ ...code, oneTimeCode: false }, staging)).toBeNull();
    expect(codeCopyEmail({ ...code, to: "Owner@Example.com" }, staging)).toBeNull();
    expect(codeCopyEmail(code, production)).toBeNull();
  });
});
