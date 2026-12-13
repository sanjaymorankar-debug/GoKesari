/**
 * Event Management advertisement (owner, 13-Dec-2026): the occasions, the small photos and "contact the owner"
 * with the numbers printed on the owner's pamphlets. No database.
 */
import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EVENT_OWNER_PHONES, EVENT_WHATSAPP, EventAdvert } from "@/components/event-management/event-advert";

const html = (lang: "en" | "hi" | "mr") => renderToStaticMarkup(createElement(EventAdvert, { lang }));

describe("Event Management advertisement", () => {
  it("lists the four pamphlet numbers as call links and WhatsApp on the first", () => {
    expect(EVENT_OWNER_PHONES).toEqual(["9822567413", "9850537244", "9096522525", "7744999973"]);
    const out = html("en");
    for (const n of EVENT_OWNER_PHONES) expect(out).toContain(`href="tel:+91${n}"`);
    expect(out).toContain(`https://wa.me/91${EVENT_WHATSAPP}`);
  });

  it("says charges are by contacting the owner, with no price shown", () => {
    const out = html("en");
    expect(out).toContain("Charges: contact the owner");
    expect(out).not.toMatch(/₹|Rs\.?\s?\d/);
  });

  it("covers weddings, haldi, birthdays, anniversaries and the other common occasions", () => {
    const out = html("en");
    for (const t of ["Weddings", "Haldi &amp; Sangeet", "Birthdays", "Wedding anniversaries", "Engagement", "Puja &amp; festivals", "Shop &amp; office openings"]) {
      expect(out).toContain(t);
    }
    expect((out.match(/data-testid="event-occasion"/g) ?? []).length).toBe(9);
  });

  it("every photo it uses exists, and each language has its own title", () => {
    const files = [...html("en").matchAll(/src="\/images\/events\/([a-z0-9-]+\.webp)"/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const f of files) expect(existsSync(`public/images/events/${f}`), f).toBe(true);
    expect(html("hi")).toContain("सप्तगिरी इवेंट्स");
    expect(html("mr")).toContain("सप्तगिरी इव्हेंट्स");
  });
});
