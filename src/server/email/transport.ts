/**
 * Outbound email — one place, used by OTP delivery and the notification
 * framework. Same configuration as magic-link sign-in: AUTH_EMAIL_FROM plus an
 * SMTP connection string in AUTH_EMAIL_SERVER. Without a server, non-production
 * environments log the message to the console; production reports the channel
 * as unavailable rather than pretending to send.
 *
 * Test site (owner, 20 Nov 2026): with EMAIL_REDIRECT_TO set, every message
 * except a sign-in code goes to that one inbox instead of the test accounts'
 * own addresses. With EMAIL_CODE_COPY_TO set (02 Dec 2026), every e-mailed
 * one-time code is also copied to that inbox. Never on gokesari.com.
 */
import { getEnv, isProductionSite, type ServerEnv } from "@/lib/env";

import { withEmailBrand } from "./brand";
import { sendThroughMailboxes } from "./mailbox-pool";

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** batch-2026-10 WS-E: files to attach (invoice PDF, statement PDF/CSV). Optional — existing callers send none. */
  attachments?: EmailAttachment[];
  /**
   * A sign-in code: always delivered to its own address, even where
   * EMAIL_REDIRECT_TO sends the rest of the test site's mail to one inbox
   * (the staging QA sign-in reads these codes from the accounts' mailboxes).
   */
  keepRecipient?: boolean;
  /** A one-time code: may go out from the EMAIL_POOL code mailboxes (owner, 30 Nov 2026). Everything else uses the main no-reply mailbox. */
  oneTimeCode?: boolean;
  /** docs/seller-agreements-2026-11: copied recipients. Dropped (and named in the note) when the test site redirects mail. */
  cc?: string[];
  /** Called with the SMTP Message-ID once the server accepted the message (console mode: null). */
  onSent?: (info: { messageId: string | null; mailbox: string }) => void;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  /** Content-ID: an HTML body can show the file inline with <img src="cid:…"> (shop welcome kit banner). */
  cid?: string;
}

export type EmailMode = "smtp" | "console" | "disabled";

export function emailMode(): EmailMode {
  const env = getEnv();
  if (!env.AUTH_EMAIL_FROM) return "disabled";
  if (env.AUTH_EMAIL_SERVER) return "smtp";
  return env.NODE_ENV === "production" ? "disabled" : "console";
}

export class EmailUnavailableError extends Error {
  constructor() {
    super("Email delivery is not configured.");
    this.name = "EmailUnavailableError";
  }
}

type RedirectEnv = Pick<ServerEnv, "EMAIL_REDIRECT_TO" | "NODE_ENV" | "AUTH_URL" | "KYC_PRODUCTION_HOST">;

let warnedOnProduction = false;

/** The one inbox the test site's mail goes to, or null (unset, or this is gokesari.com). */
export function emailRedirectTarget(env: RedirectEnv = getEnv()): string | null {
  const target = env.EMAIL_REDIRECT_TO?.trim();
  if (!target) return null;
  if (isProductionSite(env as ServerEnv)) {
    if (!warnedOnProduction) {
      console.warn("[email] EMAIL_REDIRECT_TO is ignored on the production site; mail goes to its real recipients.");
      warnedOnProduction = true;
    }
    return null;
  }
  return target;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The message as it is actually sent: unchanged, or readdressed to the test inbox naming who it was for. */
export function redirectedEmail(message: OutboundEmail, env: RedirectEnv = getEnv()): OutboundEmail {
  const target = message.keepRecipient ? null : emailRedirectTarget(env);
  if (!target || target.toLowerCase() === message.to.trim().toLowerCase()) return message;
  const note = `Test site: this e-mail was meant for ${message.to}${message.cc?.length ? ` (cc ${message.cc.join(", ")})` : ""}.`;
  return {
    ...message,
    cc: undefined,
    to: target,
    subject: `[for ${message.to}] ${message.subject}`,
    text: `${note}\n\n${message.text}`,
    html: message.html
      ? `<p style="margin:0 0 12px;padding:8px 10px;background:#fef3c7;border-radius:6px;color:#92400e;font-size:12px">${escapeHtml(note)}</p>${message.html}`
      : undefined,
  };
}

type CodeCopyEnv = Pick<ServerEnv, "EMAIL_CODE_COPY_TO" | "NODE_ENV" | "AUTH_URL" | "KYC_PRODUCTION_HOST">;

/** The inbox that gets a copy of each e-mailed one-time code (EMAIL_CODE_COPY_TO), or null: unset, or gokesari.com. */
export function codeCopyTarget(env: CodeCopyEnv = getEnv()): string | null {
  const target = env.EMAIL_CODE_COPY_TO?.trim();
  if (!target || isProductionSite(env as ServerEnv)) return null;
  return target;
}

/**
 * Test site (owner, 02 Dec 2026): the copy of a one-time code e-mail for the EMAIL_CODE_COPY_TO inbox, or null
 * (not a code, off, or the code already goes to that inbox).
 */
export function codeCopyEmail(sent: OutboundEmail, env: CodeCopyEnv = getEnv()): OutboundEmail | null {
  if (!sent.oneTimeCode) return null;
  const target = codeCopyTarget(env);
  if (!target || target.toLowerCase() === sent.to.trim().toLowerCase()) return null;
  const note = `Test site: copy of a code e-mailed to ${sent.to}.`;
  return {
    to: target,
    keepRecipient: true,
    oneTimeCode: true,
    subject: `[code for ${sent.to}] ${sent.subject}`,
    text: `${note}\n\n${sent.text}`,
    html: sent.html
      ? `<p style="margin:0 0 12px;padding:8px 10px;background:#fef3c7;border-radius:6px;color:#92400e;font-size:12px">${escapeHtml(note)}</p>${sent.html}`
      : undefined,
  };
}

export async function sendEmail(original: OutboundEmail): Promise<void> {
  await sendOne(original);
  const copy = codeCopyEmail(redirectedEmail(original));
  // Not awaited: a full mail quota must never fail the real code.
  if (copy) void sendOne(copy).catch((error: unknown) => console.warn("[email] code copy not sent:", error instanceof Error ? error.message : error));
}

async function sendOne(original: OutboundEmail): Promise<void> {
  const env = getEnv();
  const mode = emailMode();
  if (mode === "disabled") throw new EmailUnavailableError();
  const message = redirectedEmail(original, env);
  if (mode === "console") {
    // Bodies can hold codes: printed only outside production, as for magic links.
    console.info(`[email:console] to=${message.to} subject=${message.subject}\n${message.text}`);
    if (message.attachments?.length) {
      console.info(`[email:console] attachments: ${message.attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ")}`);
    }
    if (message.cc?.length) console.info(`[email:console] cc=${message.cc.join(", ")}`);
    message.onSent?.({ messageId: null, mailbox: "console" });
    return;
  }
  // AUTH_EMAIL_SERVER, or the next mailbox with room when EMAIL_POOL is set (mailbox-pool.ts).
  await sendThroughMailboxes(
    {
      to: message.to,
      subject: message.subject,
      text: message.text,
      // Every HTML email opens with the GoKesari wordmark.
      html: message.html ? withEmailBrand(message.html) : undefined,
      attachments: message.attachments,
      cc: message.cc,
      onSent: message.onSent,
      oneTimeCode: message.oneTimeCode,
    },
    env,
  );
}
