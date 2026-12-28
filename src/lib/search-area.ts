/**
 * docs/shop-search-area-2026-12 — the area filter of the search page's "All
 * shops" view: how far from a point (the customer's location, or a typed PIN
 * code) a shop may be. Pure parts, shared by the page and the unit tests.
 */
import { L } from "@/lib/board/i18n";
import { isPincode } from "@/lib/geo/nearby";

/** The distances offered, km; "any" lists every shop, nearest first. */
export const SEARCH_RADII_KM = [5, 10, 25, 50] as const;
/** Owner, 26-Dec-2026: "All shops" opens on the shops within 10 km. */
export const DEFAULT_SEARCH_RADIUS_KM = 10;

export interface SearchArea {
  /** Null = any distance. */
  radiusKm: number | null;
  /** A valid PIN code to search around instead of the customer's own location. */
  pin: string | null;
  /** Something was typed in the PIN box, but it is not a PIN code. */
  pinInvalid: boolean;
}

export function parseSearchArea(params: { km?: string; pin?: string }): SearchArea {
  const typed = (typeof params.pin === "string" ? params.pin : "").replace(/\s+/g, "");
  const pin = isPincode(typed) ? typed : null;
  const km = Number(params.km);
  return {
    radiusKm: params.km === "any" ? null : (SEARCH_RADII_KM as readonly number[]).includes(km) ? km : DEFAULT_SEARCH_RADIUS_KM,
    pin,
    pinInvalid: typed !== "" && !pin,
  };
}

/** The filter as URL parameters ("&km=25&pin=411014"); the default distance is left out. */
export function searchAreaQuery(area: Pick<SearchArea, "radiusKm" | "pin">): string {
  const km = area.radiusKm === null ? "&km=any" : area.radiusKm === DEFAULT_SEARCH_RADIUS_KM ? "" : `&km=${area.radiusKm}`;
  return `${km}${area.pin ? `&pin=${area.pin}` : ""}`;
}

/** The next larger distance offered; null (any distance) after the largest. */
export function widerSearchRadius(km: number): number | null {
  return SEARCH_RADII_KM.find((r) => r > km) ?? null;
}

export const SEARCH_AREA = {
  title: L("Search area", "खोज का इलाका", "शोधाचा परिसर"),
  within: L("Within", "दायरा", "अंतर"),
  anyDistance: L("Any distance", "कोई भी दूरी", "कितीही अंतर"),
  pinLabel: L("PIN code", "पिन कोड", "पिन कोड"),
  search: L("Search here", "यहाँ खोजें", "इथे शोधा"),
  from: L("Distance is measured from", "दूरी यहाँ से मापी गई है:", "अंतर इथून मोजले आहे:"),
  useMine: L("Use my location", "मेरी लोकेशन से खोजें", "माझ्या लोकेशनवरून शोधा"),
  change: L("Change location", "लोकेशन बदलें", "लोकेशन बदला"),
  choose: L("Enter a PIN code or choose your location to see the shops near it.", "पास की दुकानें देखने के लिए पिन कोड लिखें या अपनी लोकेशन चुनें।", "जवळची दुकाने पाहण्यासाठी पिन कोड लिहा किंवा तुमचे लोकेशन निवडा."),
  chooseLocation: L("Choose location", "लोकेशन चुनें", "लोकेशन निवडा"),
  invalidPin: L("Enter a valid 6-digit PIN code.", "सही 6 अंकों का पिन कोड लिखें।", "बरोबर 6 अंकी पिन कोड लिहा."),
  unknownPlace: L("We could not place this PIN code on the map, so only shops with this PIN code are shown.", "यह पिन कोड नक्शे पर नहीं मिला, इसलिए सिर्फ़ इसी पिन कोड की दुकानें दिख रही हैं।", "हा पिन कोड नकाशावर सापडला नाही, म्हणून फक्त याच पिन कोडची दुकाने दिसत आहेत."),
  nothingHere: L("Nothing found in this area", "इस इलाके में कुछ नहीं मिला", "या परिसरात काही सापडले नाही"),
  nothingHint: L("Search a wider area or try another PIN code.", "दायरा बढ़ाएँ या दूसरा पिन कोड आज़माएँ।", "जास्त अंतर निवडा किंवा दुसरा पिन कोड वापरून पाहा."),
};
