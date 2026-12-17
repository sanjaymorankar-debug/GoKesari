/**
 * Tile Board menus — one definition per role, the single source the four
 * home screens, the menu pages ("hubs") and the site header render from
 * (approved design "Theme 1 Tile Board").
 *
 * Every entry names: its label in three languages, its icon, its link, the
 * live figure shown on its badge (if any) and the permission a role needs to
 * see it. Hiding an entry is a convenience; the page it links to keeps its
 * own server-side check.
 *
 * A tile opens one of two places, where all of its submenus are the first
 * thing on screen:
 *  - "page": one page whose tabs or sections are the submenus (Orders →
 *    /shop/orders with New / Packing / Ready / Out tabs);
 *  - "hub": the tile's menu page (/shop/menu/{key}, /admin/menu/{key}) with
 *    every function of that area as a large tile — the submenus shown on the
 *    board plus `more`, the less-used ones. That keeps each board group to at
 *    most seven entries (Hick's law) while every function stays within two
 *    taps of the home screen.
 *
 * Links may hold `{placeholders}` filled from live data (a shop's slug, the
 * customer's active order). When a value is missing the entry falls back to
 * `fallbackHref`, or is hidden if it has none — never a broken link.
 *
 * Pure data and pure functions: no server or database imports, so unit tests
 * can check every link against the routes under src/app.
 */
import type { IconName } from "@/components/board/icons";
import { PERMISSIONS, can, type Permission } from "@/server/authz/permissions";
import type { UserRole } from "@/server/db/schema";

import { L, type Text } from "./i18n";

export type BoardRole = "customer" | "shop" | "admin" | "operator";

/** Colour family of a tile: the icon chip, accent and badge use it. */
export type Tone = "kesari" | "teal" | "blue" | "green" | "violet" | "pink" | "amber";

/** Live figures the counts service can read (src/server/services/board-counts.ts). */
export const COUNT_KEYS = [
  // customer
  "nearbyShops", "openNowShops", "deliveringShops", "activeOrders", "pastOrders", "openReturns",
  "activeSubscriptions", "shopCategories", "unread",
  // shop owner
  "shopActiveOrders", "shopNew", "shopPacking", "shopReady", "shopOut", "shopOpenReturns",
  "shopReturnRequests", "shopReturnPickups", "shopOpenDisputes", "shopLowStock", "shopNeedsStock", "shopNeedsPrice", "shopPendingPhotos",
  "shopPriceRequests", "shopActiveOffers", "shopRiders",
  // admin & operator
  "pendingShops", "allShops", "sellerReviews", "activeSuspensions", "users", "customers", "owners",
  "riders", "staff", "shopCategoryCount", "productCategories", "products", "pendingProducts",
  "mrpCorrections", "refPricesToVerify", "pendingImages", "bankRefunds", "liveDisputes", "openReturnsAll",
  "openGrievances", "openRisk", "submittedCampaigns", "opsExceptions", "legalDocsToReview",
  "liveOrders", "ridersOnDuty", "riderApplications", "riderChanges", "societies", "societiesApplied",
  "societyMembers", "societyRiders", "activeVouchers", "voucherRedemptions", "openDisputes",
  "escalatedDisputes",
] as const;
export type CountKey = (typeof COUNT_KEYS)[number];
export type Counts = Partial<Record<CountKey, number>>;

/** Green-tick facts: shown only when the record is actually verified. */
export type TickKey = "bankVerified" | "shopVerified";

/** Values for `{placeholders}` in links. */
export type LinkParams = Partial<Record<"shopSlug" | "subscriptionId" | "activeOrderNumber", string>> & {
  /** Feature flags that are on (docs/dealer-programme); an entry naming another `feature` is hidden. */
  features?: readonly string[];
};

export interface BoardItem {
  key: string;
  label: Text;
  /** Shorter wording for narrow phone tiles, where the full label would be cut off. */
  short?: Partial<Text>;
  icon?: IconName;
  href: string;
  /** Used when a `{placeholder}` in `href` has no value. */
  fallbackHref?: string;
  count?: CountKey;
  /** Red badge (needs action now) rather than the neutral one. */
  urgent?: boolean;
  tick?: TickKey;
  /** The role needs any one of these. */
  permission?: Permission | readonly Permission[];
  /** Customer board: needs an account, so a signed-out visitor goes to sign-in. */
  auth?: boolean;
  /** Shown only while this feature flag is on (docs/dealer-programme): pass the flags in LinkParams.features. */
  feature?: string;
}

export interface BoardMenu extends BoardItem {
  tone: Tone;
  /** Shown on the board (at most seven). */
  items: BoardItem[];
  /** Hub-only entries: the rest of this area's functions. */
  more?: BoardItem[];
  /** Where the tile itself goes: its own page, or its menu page. */
  opens?: "page" | "hub";
}

/* ---------------------------------------------------------------- customer */

/** The nine category tiles under the customer's banners (Puja Samagri added 20-Nov-2026, docs/puja-samagri-2026-11). */
export interface CategoryTile {
  key: string;
  label: Text;
  /** Narrow phone tiles, where the full label would be cut off. */
  short?: Partial<Text>;
  emoji: string;
  /** docs/ux-audit-2026-11 (Part D): the stroke icon shown instead of the emoji (emoji render differently on every phone). */
  icon?: string;
  bg: string;
  href: string;
  count?: CountKey;
  /** docs/ux-audit-2026-11 (A6): the shop types this tile covers (rule uxAudit2026.homeCategoryCounts). */
  types?: readonly string[];
}

export const CUSTOMER_CATEGORIES: readonly CategoryTile[] = [
  { key: "dairy", icon: "milk", label: L("Dairy", "डेयरी", "डेअरी"), emoji: "🥛", bg: "bg-sky-50", href: "/shops?type=DAIRY", types: ["DAIRY"] },
  { key: "bakery", icon: "cookie", label: L("Bakery", "बेकरी", "बेकरी"), emoji: "🍞", bg: "bg-amber-50", href: "/shops?type=BAKERY", types: ["BAKERY"] },
  { key: "grocery", icon: "shopping-basket", label: L("Grocery", "किराना", "किराणा"), emoji: "🍚", bg: "bg-rose-50", href: "/shops?type=GROCERY_KIRANA", types: ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"] },
  { key: "fruitsVeg", icon: "carrot", label: L("Fruits & Veg", "फल-सब्ज़ी", "फळे-भाज्या"), short: { en: "Fruit, Veg" }, emoji: "🥬", bg: "bg-emerald-50", href: "/shops?type=FRUIT_VEGETABLE", types: ["FRUIT_VEGETABLE"] },
  { key: "sweets", icon: "gift", label: L("Sweets", "मिठाई", "मिठाई"), emoji: "🍬", bg: "bg-pink-50", href: "/shops?type=SWEET_SHOP", types: ["SWEET_SHOP"] },
  { key: "pharmacy", icon: "pill", label: L("Pharmacy", "दवाइयाँ", "औषधे"), short: { en: "Medicine" }, emoji: "💊", bg: "bg-violet-50", href: "/shops?type=PHARMACY", types: ["PHARMACY", "MEDICAL_EQUIPMENT"] },
  { key: "household", icon: "house", label: L("Household", "घरेलू", "घरगुती"), short: { en: "Home" }, emoji: "🧴", bg: "bg-indigo-50", href: "/shops?type=SUPERMARKET", types: ["SUPERMARKET", "CONVENIENCE_STORE", "GENERAL_TRADING", "HARDWARE_STORE"] },
  // docs/puja-samagri-2026-11: puja samagri and temple supplies — products, kits, festival items.
  { key: "puja", icon: "flame", label: L("Puja Samagri", "पूजा सामग्री", "पूजा साहित्य"), short: { en: "Puja", hi: "पूजा", mr: "पूजा" }, emoji: "🪔", bg: "bg-orange-50", href: "/puja" },
  { key: "all", icon: "layout-grid", label: L("All", "सभी", "सर्व"), emoji: "🔎", bg: "bg-slate-100", href: "/categories", count: "shopCategories" },
];

/** Customer tiles each open their own page; the submenus are that page's tabs or sections. */
export const CUSTOMER_MENUS: readonly BoardMenu[] = [
  {
    key: "shops", label: L("Shops", "दुकानें", "दुकाने"), icon: "store", tone: "kesari", href: "/shops", count: "nearbyShops",
    items: [
      // docs/nearby-referral-2026-10: shops near the device's real position (asks for location).
      { key: "nearby", label: L("Nearby", "पास में", "जवळची"), icon: "map-pin", href: "/shops/nearby", count: "nearbyShops" },
      { key: "openNow", label: L("Open now", "अभी खुली", "आता उघडी"), icon: "clock", href: "/shops?open=1", count: "openNowShops" },
      // Mockup: "Favourites" — now under Orders → Favourites (docs/search-brand-barcode-favourites-2026-11, flag-gated).
      { key: "deliversHere", label: L("Delivers here", "यहाँ डिलीवरी", "इथे डिलिव्हरी"), short: { en: "Delivers" }, icon: "truck", href: "/shops?delivery=true", count: "deliveringShops" },
      // Was the "Compare prices near you" section under the old home page.
      { key: "compare", label: L("Compare prices", "दाम तुलना", "दर तुलना"), short: { en: "Compare" }, icon: "scale", href: "/search/compare", feature: "local_price_comparison_enabled" },
      // docs/consult-booking-2026-11: doctors, lawyers, CAs and other professionals near you, with free times.
      { key: "consultants", label: L("Consultants", "सलाहकार", "सल्लागार"), icon: "calendar-days", href: "/consult" },
      // GoKesari Health (docs/health/): verified doctors near you (the board keeps 6 tiles — one screen on a phone).
      { key: "doctors", label: L("Doctors", "डॉक्टर", "डॉक्टर"), icon: "search", href: "/health/doctors", auth: true },
    ],
  },
  {
    key: "orders", label: L("Orders", "ऑर्डर", "ऑर्डर"), icon: "package", tone: "teal", href: "/orders", count: "activeOrders", auth: true,
    items: [
      { key: "active", label: L("Active", "चालू", "चालू"), icon: "package", href: "/orders?tab=active", count: "activeOrders", urgent: true, auth: true },
      { key: "past", label: L("Past", "पुराने", "जुन्या"), icon: "history", href: "/orders?tab=past", count: "pastOrders", auth: true },
      { key: "returns", label: L("Returns", "वापसी", "परतावा"), icon: "undo-2", href: "/returns", count: "openReturns", auth: true },
      // docs/purchase-lists-2026-10: weekly / monthly shopping and medicine lists, reordered in a few taps.
      { key: "lists", label: L("My lists", "मेरी सूचियाँ", "माझ्या याद्या"), short: { en: "Lists" }, icon: "clipboard-check", href: "/lists", auth: true },
      // docs/search-brand-barcode-favourites-2026-11: products saved with the heart (guests' stay in the browser). Only while its flag is on.
      { key: "favourites", label: L("Favourites", "पसंदीदा", "आवडती"), icon: "heart", href: "/favourites", feature: "brand_barcode_favourites_enabled" },
      // docs/consult-booking-2026-11: the customer's consultant appointments.
      { key: "appointments", label: L("Appointments", "अपॉइंटमेंट", "भेटी"), short: { en: "Bookings" }, icon: "calendar-clock", href: "/consult/bookings", auth: true },
    ],
  },
  {
    key: "subscriptions", label: L("Subscriptions", "सब्सक्रिप्शन", "सदस्यता"), short: { en: "Subscription" }, icon: "calendar-clock", tone: "blue", href: "/subscriptions", count: "activeSubscriptions", auth: true,
    items: [
      { key: "tomorrow", label: L("Tomorrow", "कल", "उद्या"), icon: "sunrise", href: "/subscriptions#tomorrow", auth: true },
      { key: "calendar", label: L("Calendar", "कैलेंडर", "कॅलेंडर"), icon: "calendar-days", href: "/subscriptions/{subscriptionId}", fallbackHref: "/subscriptions", auth: true },
      { key: "pause", label: L("Pause", "रोकें", "थांबवा"), icon: "pause", href: "/subscriptions/{subscriptionId}", fallbackHref: "/subscriptions", auth: true },
      // docs/newspaper-subscriptions-2026-11: pick papers and magazines, then a vendor near you.
      { key: "newspapers", label: L("Newspapers", "अख़बार", "वृत्तपत्रे"), icon: "newspaper", href: "/subscriptions/newspapers", auth: true },
      // docs/subscription-plans-2026-11: every shop's plans near you — meals, milk, newspapers…
      { key: "plans", label: L("Plans", "प्लान", "योजना"), icon: "calendar-days", href: "/subscriptions/plans", auth: true },
    ],
  },
  {
    key: "wallet", label: L("Wallet", "वॉलेट", "वॉलेट"), icon: "wallet", tone: "green", href: "/wallet#add-money", auth: true,
    items: [
      { key: "addMoney", label: L("Add money", "पैसे जोड़ें", "पैसे भरा"), short: { en: "Top up" }, icon: "plus", href: "/wallet#add-money", auth: true },
      { key: "history", label: L("History", "इतिहास", "इतिहास"), icon: "receipt", href: "/wallet#history", auth: true },
    ],
  },
  {
    key: "tracking", label: L("Tracking", "ट्रैकिंग", "ट्रॅकिंग"), icon: "navigation", tone: "violet", href: "/orders?tab=active", auth: true,
    items: [
      { key: "liveMap", label: L("Live map", "लाइव नक्शा", "नकाशा"), icon: "map", href: "/orders?tab=active#order-{activeOrderNumber}", fallbackHref: "/orders?tab=active", auth: true },
      // Mockup: "Call rider" — the rider's number is deliberately not shown to customers.
      { key: "deliveryCode", label: L("Delivery code", "डिलीवरी कोड", "डिलिव्हरी कोड"), short: { en: "OTP code" }, icon: "key-round", href: "/orders?tab=active", auth: true },
    ],
  },
  {
    key: "profile", label: L("Profile", "प्रोफ़ाइल", "प्रोफाइल"), icon: "user", tone: "pink", href: "/profile", auth: true,
    items: [
      { key: "addresses", label: L("Addresses", "पते", "पत्ते"), icon: "map-pin", href: "/profile/addresses", auth: true },
      { key: "society", label: L("Society", "सोसाइटी", "सोसायटी"), icon: "building-2", href: "/society", auth: true },
      { key: "refer", label: L("Refer & earn", "रेफ़र करें", "रेफर करा"), short: { en: "Refer" }, icon: "gift", href: "/refer", auth: true },
      // docs/referral-sharing-2026-11: shares, link opens, sign-ups and earnings for every code the person owns.
      { key: "myReferrals", label: L("My referrals", "मेरे रेफ़रल", "माझे रेफरल"), short: { en: "Referrals" }, icon: "gift", href: "/referrals", auth: true },
      // GoKesari Health (docs/health/): the family's health record, prescriptions, medicines, home care, equipment.
      { key: "health", label: L("My Health", "मेरा स्वास्थ्य", "माझे आरोग्य"), short: { en: "Health" }, icon: "shield-check", href: "/health", auth: true },
      // Mockup: "App theme" — no theme setting exists; nearest real destination.
      { key: "bank", label: L("Bank account", "बैंक खाता", "बँक खाते"), short: { en: "Bank" }, icon: "landmark", href: "/profile/bank-account", auth: true },
      { key: "help", label: L("Help", "मदद", "मदत"), icon: "circle-help", href: "/contact" },
    ],
  },
];

/* -------------------------------------------------------------- shop owner */

export const SHOP_DO_NOW: readonly BoardItem[] = [
  { key: "newOrders", label: L("New orders", "नए ऑर्डर", "नवीन ऑर्डर"), icon: "package", href: "/shop/orders?status=new", count: "shopNew", urgent: true },
  { key: "returns", label: L("Returns", "वापसी", "परतावा"), icon: "undo-2", href: "/shop/returns?tab=requests", count: "shopReturnRequests" },
  { key: "lowStock", label: L("Low stock", "कम स्टॉक", "कमी साठा"), icon: "boxes", href: "/shop/inventory", count: "shopLowStock" },
];

export const SHOP_MENUS: readonly BoardMenu[] = [
  {
    key: "orders", label: L("Orders", "ऑर्डर", "ऑर्डर"), icon: "package", tone: "kesari", href: "/shop/orders", count: "shopActiveOrders", urgent: true,
    items: [
      { key: "new", label: L("New", "नए", "नवीन"), href: "/shop/orders?status=new", count: "shopNew", urgent: true },
      { key: "packing", label: L("Packing", "पैकिंग", "पॅकिंग"), href: "/shop/orders?status=packing", count: "shopPacking" },
      { key: "ready", label: L("Ready", "तैयार", "तयार"), href: "/shop/orders?status=ready", count: "shopReady" },
      { key: "out", label: L("Out", "रास्ते में", "रवाना"), href: "/shop/orders?status=out", count: "shopOut" },
      // docs/newspaper-subscriptions-2026-11: every running subscriber — newspaper rounds, milk, bread.
      { key: "subscribers", label: L("Subscribers", "सब्सक्राइबर", "सदस्य"), href: "/shop/manage/subscribers" },
      // docs/consult-booking-2026-11: a consultant's / firm's calendar and bookings (the shop board is at its 16-tile limit).
      { key: "appointments", label: L("Appointments", "अपॉइंटमेंट", "भेटी"), href: "/shop/consult" },
      // GoKesari Health (docs/health/): clinic Today, prescription requests, home-care visits, equipment rentals, Prime (the board is at 16 tiles).
      { key: "health", label: L("Health", "स्वास्थ्य", "आरोग्य"), href: "/shop/health/hub", feature: "health_provider" },
    ],
  },
  {
    key: "returns", label: L("Returns", "वापसी", "परतावा"), icon: "undo-2", tone: "kesari", href: "/shop/returns", count: "shopOpenReturns",
    items: [
      { key: "requests", label: L("Requests", "अनुरोध", "विनंत्या"), href: "/shop/returns?tab=requests", count: "shopReturnRequests" },
      { key: "pickups", label: L("Pickups", "पिकअप", "पिकअप"), href: "/shop/returns?tab=pickups", count: "shopReturnPickups" },
    ],
  },
  {
    key: "disputes", label: L("Disputes", "विवाद", "वाद"), icon: "scale", tone: "kesari", href: "/shop/disputes", count: "shopOpenDisputes", urgent: true,
    items: [
      { key: "open", label: L("Open", "खुले", "उघडे"), href: "/shop/disputes?tab=open", count: "shopOpenDisputes", urgent: true },
      { key: "resolved", label: L("Resolved", "सुलझे", "सुटलेले"), href: "/shop/disputes?tab=resolved" },
    ],
  },
  {
    key: "inventory", label: L("Inventory", "स्टॉक", "साठा"), icon: "boxes", tone: "teal", href: "/shop/inventory", count: "shopLowStock",
    items: [
      { key: "stock", label: L("Stock", "स्टॉक", "साठा"), icon: "boxes", href: "/shop/inventory" },
      { key: "low", label: L("Low", "कम", "कमी"), icon: "triangle-alert", href: "/shop/inventory#alerts", count: "shopLowStock" },
      { key: "needsStock", label: L("Needs stock", "स्टॉक भरना है", "साठा भरायचा"), icon: "triangle-alert", href: "/shop/my-products?status=NEEDS_STOCK", count: "shopNeedsStock" },
      { key: "onOff", label: L("On/off", "चालू/बंद", "चालू/बंद"), icon: "toggle-right", href: "/shop/manage/products" },
      // docs/inventory-accounting-2026-10: supplier bills, stock ledger, books and GST.
      { key: "accounts", label: L("Bills & GST", "बिल और GST", "बिले आणि GST"), icon: "receipt", href: "/shop/accounts" },
      // docs/product-import-2026-10: many products and their stock from one Excel/CSV file.
      { key: "bulkUpload", label: L("Bulk upload (Excel/CSV)", "बल्क अपलोड (एक्सेल/CSV)", "एकत्र अपलोड (एक्सेल/CSV)"), short: L("Bulk upload", "बल्क अपलोड", "एकत्र अपलोड"), icon: "file-spreadsheet", href: "/shop/product-import", permission: PERMISSIONS.EXCEL_UPLOAD_OWN },
      // docs/smart-shopping-2026-11 (Feature 2): photos + spoken price/stock → AI fills the product. Only while its flag is on.
      { key: "addByPhoto", label: L("Add product by photo", "फ़ोटो से उत्पाद जोड़ें", "फोटोने उत्पादन जोडा"), short: L("Add by photo", "फ़ोटो से जोड़ें", "फोटोने जोडा"), icon: "images", href: "/shop/photo-listing", feature: "shop_photo_listing_enabled" },
    ],
    more: [
      // docs/smart-shopping-2026-11 (Feature 4): say the product and the new price or offer, confirm, publish. Only while its flag is on.
      { key: "voicePrice", label: L("Change price or offer by voice", "आवाज़ से कीमत या ऑफ़र बदलें", "आवाजाने किंमत किंवा ऑफर बदला"), short: L("Price by voice", "आवाज़ से कीमत", "आवाजाने किंमत"), icon: "mic", href: "/shop/voice-price", feature: "voice_price_assistant_enabled" },
      { key: "scanBill", label: L("Scan supplier bill", "सप्लायर बिल स्कैन करें", "पुरवठादाराचे बिल स्कॅन करा"), icon: "images", href: "/shop/accounts/capture?mode=scan" },
      { key: "stockBook", label: L("Stock ledger & value", "स्टॉक खाता और मूल्य", "साठा खाते आणि मूल्य"), icon: "boxes", href: "/shop/accounts/stock" },
    ],
  },
  {
    key: "photos", label: L("Photo catalogue", "फ़ोटो कैटलॉग", "फोटो कॅटलॉग"), short: L("Photos", "फ़ोटो", "फोटो"), icon: "images", tone: "teal", href: "/shop/catalogue", opens: "hub",
    items: [
      { key: "add", label: L("Add", "जोड़ें", "जोडा"), icon: "upload", href: "/shop/media-import" },
      { key: "pending", label: L("Pending", "लंबित", "प्रलंबित"), icon: "images", href: "/shop/catalogue", count: "shopPendingPhotos" },
    ],
  },
  {
    key: "productCategories", label: L("Product categories", "उत्पाद श्रेणियाँ", "उत्पादन वर्ग"), short: L("Categories", "श्रेणियाँ", "वर्ग"), icon: "list-tree", tone: "teal", href: "/shop/product-categories", opens: "hub",
    items: [
      { key: "mine", label: L("Mine", "मेरी", "माझे"), icon: "list-tree", href: "/shop/product-categories" },
      { key: "all", label: L("All", "सभी", "सर्व"), icon: "search", href: "/product-categories", permission: PERMISSIONS.CATALOGUE_BROWSE },
      // Owner, 12-Dec-2026: Puja Samagri is one of the shop categories to tick (Shop category and description), not a menu
      // item of its own. The shop's puja catalogue page (/shop/puja) opens from the shop-types page.
      // docs/subscription-plans-2026-11: make any product a subscription plan (meals, milk, newspapers…).
      { key: "subscriptionPlans", label: L("Subscription plans", "सब्सक्रिप्शन प्लान", "सदस्यता योजना"), short: L("Plans", "प्लान", "योजना"), icon: "calendar-clock", href: "/shop/manage/subscription-plans" },
    ],
    more: [
      { key: "shopTypes", label: L("Shop category and description", "दुकान की श्रेणी और विवरण", "दुकानाचा वर्ग आणि वर्णन"), icon: "store", href: "/shop/manage/shop-types" },
      { key: "gallery", label: L("Shop photos", "दुकान की फ़ोटो", "दुकानाचे फोटो"), icon: "images", href: "/shop/manage/gallery" },
    ],
  },
  {
    key: "prices", label: L("Price updates", "दाम अपडेट", "दर बदल"), short: L("Prices", "दाम", "दर"), icon: "tag", tone: "teal", href: "/shop/prices", count: "shopPriceRequests",
    items: [
      { key: "edit", label: L("Edit", "बदलें", "बदला"), icon: "tag", href: "/shop/prices" },
      { key: "excel", label: L("Excel", "एक्सेल", "एक्सेल"), icon: "file-spreadsheet", href: "/shop/prices#excel-upload" },
      { key: "requests", label: L("Requests", "अनुरोध", "विनंत्या"), icon: "clock", href: "/shop/prices#price-requests", count: "shopPriceRequests", urgent: true },
      // docs/rbac Phase 5: changes GoKesari support proposed, waiting for the owner (only while the flag is on).
      { key: "changes", label: L("Pending changes", "लंबित बदलाव", "प्रलंबित बदल"), short: L("Changes", "बदलाव", "बदल"), icon: "badge-check", href: "/shop/changes", permission: PERMISSIONS.SHOP_CHANGE_DECIDE_OWN, feature: "rbac_v2_shop_change_requests" },
    ],
  },
  {
    key: "finance", label: L("Finance", "वित्त", "वित्त"), icon: "indian-rupee", tone: "green", href: "/shop/finance", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN, opens: "hub",
    items: [
      { key: "settlements", label: L("Settlements", "सेटलमेंट", "सेटलमेंट"), icon: "indian-rupee", href: "/shop/finance#settlements", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN },
      { key: "invoices", label: L("Invoices", "बिल", "बिले"), icon: "receipt", href: "/shop/finance#invoices", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN },
      { key: "gst", label: L("GST", "जीएसटी", "जीएसटी"), icon: "file-text", href: "/shop/gst-returns" },
    ],
    more: [
      { key: "books", label: L("Books, GST & reports", "बही, GST और रिपोर्ट", "हिशेब, GST आणि अहवाल"), icon: "file-chart-column", href: "/shop/accounts" },
      { key: "gstPayable", label: L("GST payable", "देय GST", "देय GST"), icon: "indian-rupee", href: "/shop/accounts/gst" },
      { key: "accounting", label: L("Accounting software", "अकाउंटिंग सॉफ़्टवेयर", "अकाउंटिंग सॉफ्टवेअर"), icon: "database", href: "/shop/settings/integrations" },
      { key: "registrationFee", label: L("Registration fee", "पंजीकरण शुल्क", "नोंदणी शुल्क"), icon: "receipt", href: "/shop/manage/registration" },
      { key: "statements", label: L("Payout statements", "भुगतान विवरण", "पेमेंट विवरण"), icon: "file-text", href: "/shop/finance#statements", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN }, // batch-2026-10 WS-E
      { key: "taxStatements", label: L("TCS, TDS & wallet statements", "TCS, TDS और वॉलेट विवरण", "TCS, TDS आणि वॉलेट विवरणे"), icon: "landmark", href: "/shop/accounts/statements", feature: "billing_v2" }, // docs/billing
    ],
  },
  {
    key: "wallet", label: L("Wallet", "वॉलेट", "वॉलेट"), icon: "wallet", tone: "green", href: "/shop/wallet", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN,
    items: [
      { key: "balance", label: L("Balance", "बैलेंस", "शिल्लक"), href: "/shop/wallet", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN },
      { key: "history", label: L("History", "इतिहास", "इतिहास"), href: "/shop/wallet#history", permission: PERMISSIONS.SETTLEMENT_VIEW_OWN },
    ],
  },
  {
    key: "payout", label: L("Payout bank", "पेआउट बैंक", "पेआउट बँक"), icon: "landmark", tone: "green", href: "/shop/bank-account",
    items: [
      { key: "details", label: L("Details", "विवरण", "तपशील"), href: "/shop/bank-account" },
      { key: "verified", label: L("Verified", "सत्यापित", "पडताळलेले"), href: "/shop/bank-account", tick: "bankVerified" },
    ],
  },
  {
    key: "marketing", label: L("Marketing", "मार्केटिंग", "मार्केटिंग"), icon: "megaphone", tone: "violet", href: "/shop/marketing", permission: PERMISSIONS.MARKETING_MANAGE_OWN, opens: "hub",
    items: [
      { key: "campaigns", label: L("Campaigns", "अभियान", "मोहिमा"), icon: "megaphone", href: "/shop/marketing", permission: PERMISSIONS.MARKETING_MANAGE_OWN },
      { key: "share", label: L("Share", "शेयर", "शेअर"), icon: "store", href: "/shops/{shopSlug}" },
    ],
  },
  {
    key: "offers", label: L("Offers", "ऑफ़र", "ऑफर"), icon: "badge-percent", tone: "violet", href: "/shop/offers", count: "shopActiveOffers", permission: PERMISSIONS.MARKETING_MANAGE_OWN,
    items: [
      { key: "active", label: L("Active", "चालू", "चालू"), href: "/shop/offers", count: "shopActiveOffers", permission: PERMISSIONS.MARKETING_MANAGE_OWN },
      { key: "new", label: L("New", "नया", "नवीन"), href: "/shop/offers#new-offer", permission: PERMISSIONS.MARKETING_MANAGE_OWN },
    ],
  },
  {
    key: "analytics", label: L("Analytics", "विश्लेषण", "विश्लेषण"), icon: "chart-line", tone: "violet", href: "/shop/analytics", permission: PERMISSIONS.REPORT_VIEW_SHOP,
    items: [
      { key: "sales", label: L("Sales", "बिक्री", "विक्री"), href: "/shop/analytics", permission: PERMISSIONS.REPORT_VIEW_SHOP },
      { key: "topItems", label: L("Top items", "टॉप आइटम", "टॉप वस्तू"), href: "/shop/analytics?days=30", permission: PERMISSIONS.REPORT_VIEW_SHOP },
    ],
  },
  {
    key: "myShop", label: L("My Shop", "मेरी दुकान", "माझे दुकान"), icon: "store", tone: "blue", href: "/shop/profile-setup", opens: "hub",
    items: [
      { key: "profile", label: L("Profile", "प्रोफ़ाइल", "प्रोफाइल"), icon: "user", href: "/shop/profile-setup" },
      { key: "area", label: L("Area", "क्षेत्र", "क्षेत्र"), icon: "map-pin", href: "/shop/manage/location" },
      // Mockup: "Theme" — no shop theme setting exists; nearest real destination.
      { key: "staff", label: L("Staff", "स्टाफ़", "कर्मचारी"), icon: "users", href: "/shop/staff", permission: PERMISSIONS.SHOP_STAFF_MANAGE_OWN },
      { key: "verified", label: L("Verified", "सत्यापित", "पडताळलेले"), icon: "badge-check", href: "/shop/verification", tick: "shopVerified" },
    ],
    more: [
      { key: "today", label: L("Today's work", "आज का काम", "आजचे काम"), icon: "sunrise", href: "/shop/manage/today" },
      { key: "hours", label: L("Open / close, hours", "खोलें / बंद करें, समय", "उघडा / बंद करा, वेळ"), icon: "clock", href: "/shop/manage/hours" },
      { key: "gstPan", label: L("GST & PAN", "जीएसटी और पैन", "जीएसटी आणि पॅन"), icon: "file-text", href: "/shop/manage/gst-pan" },
      // docs/document-upload-2026-10: upload or photograph each document; it is read automatically.
      { key: "documents", label: L("Upload documents", "दस्तावेज़ अपलोड", "कागदपत्रे अपलोड"), icon: "file-check", href: "/shop/documents" },
      { key: "publicPage", label: L("Public page", "सार्वजनिक पेज", "सार्वजनिक पान"), icon: "store", href: "/shops/{shopSlug}" },
      // batch-2026-10 WS-C: help desk tickets and the after-packing cancellation fee.
      { key: "support", label: L("Support tickets", "सहायता टिकट", "मदत तिकिटे"), icon: "life-buoy", href: "/shop/support" },
      // docs/dealer-programme (GKS-SP-001): paid help — product upload, price update, general support. Only while that flag is on.
      { key: "supportServices", label: L("Support services", "सहायता सेवाएँ", "मदत सेवा"), icon: "headset", href: "/shop/support-services", feature: "paid_support_services_enabled" },
      { key: "cancellationFee", label: L("Cancellation fee", "रद्द करने का शुल्क", "रद्द शुल्क"), icon: "receipt", href: "/shop/settings/cancellation-fee", permission: PERMISSIONS.SHOP_CANCELLATION_FEE_MANAGE_OWN },
      // docs/smart-shopping-2026-11 (feature 3): new orders on the owner's WhatsApp. Only while the flag is on.
      { key: "whatsappOrders", label: L("Orders on WhatsApp", "व्हाट्सऐप पर ऑर्डर", "व्हॉट्सॲपवर ऑर्डर"), icon: "message-square", href: "/shop/settings/whatsapp", feature: "whatsapp_shop_orders_enabled" },
    ],
  },
  {
    key: "delivery", label: L("Delivery staff", "डिलीवरी स्टाफ़", "डिलिव्हरी कर्मचारी"), short: L("Delivery", "डिलीवरी", "डिलिव्हरी"), icon: "bike", tone: "amber", href: "/shop/delivery-staff", count: "shopRiders", opens: "hub",
    items: [
      { key: "riders", label: L("Riders", "राइडर", "रायडर"), icon: "bike", href: "/shop/delivery-staff", count: "shopRiders" },
      { key: "assign", label: L("Assign", "सौंपें", "नेमा"), icon: "route", href: "/shop/orders?status=packing" },
      // Gig worker flow (feature 7): GoKesari partners who carried this shop's orders, with their societies.
      { key: "partners", label: L("Delivery partners", "डिलीवरी पार्टनर", "डिलिव्हरी पार्टनर"), icon: "users", href: "/shop/delivery-partners" },
    ],
    more: [
      { key: "today", label: L("Today's deliveries", "आज की डिलीवरी", "आजच्या डिलिव्हऱ्या"), icon: "sunrise", href: "/shop/manage/today" },
      // docs/hdms-2026-11: orders carried by Shadowfax / Pidge / Porter / Borzo — ongoing and history, with tracking.
      { key: "partnerDeliveries", label: L("Partner deliveries", "पार्टनर डिलीवरी", "भागीदार डिलिव्हरी"), icon: "truck", href: "/shop/deliveries" },
    ],
  },
  {
    key: "legal", label: L("Legal documents", "कानूनी दस्तावेज़", "कायदेशीर कागदपत्रे"), short: L("Legal docs", "दस्तावेज़", "कागदपत्रे"), icon: "scroll-text", tone: "blue", href: "/shop/legal-documents", opens: "hub",
    items: [
      { key: "licences", label: L("Licences", "लाइसेंस", "परवाने"), icon: "file-check", href: "/shop/legal-documents" },
      // docs/seller-agreements-2026-11: the shop's signed Seller SLA / medical agreement (and signing).
      { key: "agreements", label: L("My Agreements", "मेरे अनुबंध", "माझे करार"), icon: "file-check", href: "/shop/agreements" },
      { key: "terms", label: L("Terms", "शर्तें", "अटी"), icon: "scroll-text", href: "/legal/seller-terms" },
    ],
  },
];

/* ------------------------------------------------------------------- admin */

/** Pages that check `role === "ADMIN"` themselves; SYSTEM_CONFIG is admin-only. */
const ADMIN_ONLY = PERMISSIONS.SYSTEM_CONFIG;
const REPORTS = [PERMISSIONS.REPORT_VIEW_ALL, PERMISSIONS.REPORT_VIEW_OPERATIONAL] as const;
const AUDIT = [PERMISSIONS.AUDIT_LOG_VIEW, PERMISSIONS.AUDIT_LOG_VIEW_LIMITED] as const;
const COMPLIANCE = [PERMISSIONS.COMPLIANCE_DASHBOARD_VIEW, PERMISSIONS.SHOP_COMPLIANCE_MANAGE, PERMISSIONS.SHOP_GST_PAN_VERIFY] as const;
/** Every admin and operator holds it: the console sections shown to all staff. */
const STAFF = PERMISSIONS.ORDER_VIEW_ANY;

export const ADMIN_DO_NOW: readonly BoardItem[] = [
  { key: "approvals", label: L("Approvals", "मंज़ूरी", "मंजुरी"), icon: "store", href: "/admin/console/shops", count: "pendingShops", permission: PERMISSIONS.SHOP_APPROVE },
  { key: "reviews", label: L("Reviews", "समीक्षा", "पुनरावलोकन"), icon: "database", href: "/admin/console/product-approvals", count: "pendingProducts", permission: PERMISSIONS.PRODUCT_APPROVE },
  { key: "refunds", label: L("Refunds", "रिफ़ंड", "परतावा"), icon: "credit-card", href: "/admin/bank-refunds", count: "bankRefunds", urgent: true, permission: PERMISSIONS.FINANCE_VIEW },
  { key: "escalated", label: L("Escalated", "एस्केलेटेड", "एस्केलेट"), icon: "triangle-alert", href: "/admin/disputes?status=ESCALATED", count: "escalatedDisputes", urgent: true, permission: PERMISSIONS.DISPUTE_MANAGE },
];

export const ADMIN_MENUS: readonly BoardMenu[] = [
  {
    key: "shops", label: L("Shops", "दुकानें", "दुकाने"), icon: "store", tone: "kesari", href: "/admin/shops", count: "pendingShops", urgent: true, opens: "hub",
    items: [
      { key: "approvals", label: L("Approvals", "मंज़ूरी", "मंजुरी"), icon: "clipboard-check", href: "/admin/console/shops", count: "pendingShops", urgent: true, permission: PERMISSIONS.SHOP_APPROVE },
      { key: "all", label: L("All", "सभी", "सर्व"), icon: "store", href: "/admin/shops", count: "allShops", permission: PERMISSIONS.SHOP_PRODUCT_MANAGE_ANY },
      { key: "verified", label: L("Verification", "सत्यापन", "पडताळणी"), icon: "badge-check", href: "/admin/seller-verification", count: "sellerReviews", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      { key: "suspensions", label: L("Suspensions", "निलंबन", "निलंबन"), icon: "lock", href: "/admin/suspensions", count: "activeSuspensions", permission: PERMISSIONS.SHOP_SUSPEND },
      { key: "grade", label: L("Grade", "ग्रेड", "श्रेणी"), icon: "shield-check", href: "/admin/console/shops#approved-shops", permission: PERMISSIONS.SHOP_SET_CLASSIFICATION },
    ],
    more: [
      { key: "documents", label: L("Legal documents", "कानूनी दस्तावेज़", "कायदेशीर कागदपत्रे"), icon: "file-check", href: "/admin/legal-documents", count: "legalDocsToReview", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      // docs/seller-agreements-2026-11: agreement templates (versions, publish), signed acceptances, pending shops.
      { key: "agreements", label: L("Seller agreements", "विक्रेता अनुबंध", "विक्रेता करार"), icon: "scroll-text", href: "/admin/agreements", permission: PERMISSIONS.CONSENT_VIEW },
      // DF-09 (owner, 22-Nov-2026): which documents each kind of shop needs (admin edits, operators see).
      { key: "documentRules", label: L("Document rules", "दस्तावेज़ नियम", "कागदपत्र नियम"), icon: "sliders-horizontal", href: "/admin/shop-documents", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      { key: "uploads", label: L("Document uploads", "दस्तावेज़ अपलोड", "कागदपत्र अपलोड"), icon: "file-text", href: "/admin/document-uploads", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      { key: "compliance", label: L("Compliance & GST/PAN", "अनुपालन व जीएसटी/पैन", "अनुपालन व जीएसटी/पॅन"), icon: "scroll-text", href: "/admin/console/compliance", permission: COMPLIANCE },
      { key: "registrations", label: L("Registrations", "पंजीकरण", "नोंदण्या"), icon: "user-plus", href: "/admin/shop-registrations", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "autoApproved", label: L("Auto-approved", "स्वतः मंज़ूर", "स्वयं मंजूर"), icon: "circle-check", href: "/admin/shops/auto-approved", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      // docs/dealer-programme (GKS-SH-004): instant approvals on GST/PAN + payment, with evidence. Only while that flag is on.
      { key: "instantApprovals", label: L("Instant approvals", "तुरंत मंज़ूरी", "तात्काळ मंजुरी"), icon: "circle-check", href: "/admin/shops/instant-approvals", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "selfRegistration", label: L("Self-registration", "स्व-पंजीकरण", "स्व-नोंदणी"), icon: "sliders-horizontal", href: "/admin/self-registration", permission: PERMISSIONS.REFERRAL_MANAGE },
      { key: "fees", label: L("Registration fees", "पंजीकरण शुल्क", "नोंदणी शुल्क"), icon: "receipt", href: "/admin/console/registration-fees", permission: STAFF },
      { key: "referralCodes", label: L("Referral codes", "रेफ़रल कोड", "रेफरल कोड"), icon: "ticket", href: "/admin/console/referral-codes", permission: PERMISSIONS.REFERRAL_MANAGE },
      { key: "referralRequests", label: L("Referral requests", "रेफ़रल अनुरोध", "रेफरल विनंत्या"), icon: "message-square", href: "/admin/referral-requests", permission: PERMISSIONS.REFERRAL_MANAGE },
      // docs/dealer-programme: dealer approval queue and dealers (admin decides; operator reads). Only while the programme is on.
      { key: "dealers", label: L("Dealers", "डीलर", "डीलर"), icon: "users", href: "/admin/dealers", permission: PERMISSIONS.REFERRAL_MANAGE, feature: "dealer_programme_enabled" },
      // docs/nearby-referral-2026-10, feature 1: shops left out of Nearby because they have no map location.
      { key: "missingLocation", label: L("Shops without location", "बिना लोकेशन दुकानें", "लोकेशन नसलेली दुकाने"), icon: "map-pin", href: "/admin/shops/missing-location", permission: PERMISSIONS.SHOP_APPROVE },
      { key: "onboardingFunnel", label: L("Onboarding funnel", "ऑनबोर्डिंग फ़नल", "ऑनबोर्डिंग फनेल"), icon: "chart-line", href: "/admin/onboarding-funnel", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "unfinishedRegistrations", label: L("Unfinished registrations", "अधूरे पंजीकरण", "अपूर्ण नोंदण्या"), icon: "user-plus", href: "/admin/shop-registrations/unfinished", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      // docs/shop-welcome-kit-2026-11: the welcome kit (printable QR banners) for shops live before it. Admin only, while its flag is on.
      { key: "welcomeKit", label: L("Send welcome kit", "वेलकम किट भेजें", "वेलकम किट पाठवा"), icon: "megaphone", href: "/admin/shops/welcome-kit", permission: PERMISSIONS.SHOP_WELCOME_KIT_SEND, feature: "shop_welcome_kit_admin_send_enabled" },
      // docs/shop-documents-2026-10: shops missing documents, reminders on the 1st / 15th, suspension after the 3rd.
      { key: "missingDocuments", label: L("Shops missing documents", "दस्तावेज़ बाकी दुकानें", "कागदपत्रे बाकी दुकाने"), icon: "file-check", href: "/admin/shops/missing-documents", permission: PERMISSIONS.SHOP_APPROVE },
      // docs/shop-membership-renewal-2026-11: shops by yearly membership state and end date, CSV, exemptions (admin).
      { key: "registration-subscriptions", label: L("Unpaid & expiring registrations", "अवैतनिक और समाप्त होते पंजीकरण", "न भरलेल्या व संपणाऱ्या नोंदण्या"), icon: "calendar-clock", href: "/admin/shops/registrations", permission: PERMISSIONS.SHOP_REGISTRATION_SUBSCRIPTION_MANAGE },
      // docs/fee-pay-later-2026-11 (0229): owners asking to pay the registration fee later; recovered from payouts.
      { key: "feePayLater", label: L("Pay-later requests", "बाद में भुगतान अनुरोध", "नंतर भरण्याच्या विनंत्या"), icon: "calendar-clock", href: "/admin/shops/pay-later", permission: PERMISSIONS.REGISTRATION_FEE_MANAGE, feature: "shop_fee_pay_later_enabled" },
      // 0232 (owner, 28-Nov-2026): held v2 / v3 shops, pay-later requests, shops not selling — franchisee → operator → admin.
      { key: "supportEscalations", label: L("Escalations", "एस्केलेशन", "एस्कलेशन"), icon: "file-check", href: "/admin/shops/escalations", permission: PERMISSIONS.SHOP_APPROVE },
      { key: "memberships", label: L("Shop memberships", "दुकान सदस्यता", "दुकान सदस्यत्व"), icon: "calendar-clock", href: "/admin/shops/memberships", permission: PERMISSIONS.PAYMENT_VIEW_ANY },
    ],
  },
  {
    key: "users", label: L("Users", "उपयोगकर्ता", "वापरकर्ते"), icon: "users", tone: "kesari", href: "/admin/console/users", count: "users", permission: PERMISSIONS.USER_VIEW_ANY, opens: "hub",
    items: [
      { key: "customers", label: L("Customers", "ग्राहक", "ग्राहक"), icon: "user", href: "/admin/console/users?role=CUSTOMER", count: "customers", permission: PERMISSIONS.USER_VIEW_ANY },
      { key: "owners", label: L("Owners", "दुकानदार", "दुकानदार"), icon: "store", href: "/admin/console/users?role=SHOP_OWNER", count: "owners", permission: PERMISSIONS.USER_VIEW_ANY },
      { key: "riders", label: L("Riders", "राइडर", "रायडर"), icon: "bike", href: "/admin/console/riders", count: "riders", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      { key: "staff", label: L("Staff", "स्टाफ़", "कर्मचारी"), icon: "user-cog", href: "/admin/console/users?role=STAFF", count: "staff", permission: PERMISSIONS.USER_VIEW_ANY },
    ],
    more: [
      { key: "releaseMobile", label: L("Release a mobile number", "मोबाइल नंबर मुक्त करें", "मोबाइल नंबर मोकळा करा"), icon: "user-check", href: "/admin/console/users#release-mobile", permission: PERMISSIONS.USER_SUSPEND },
      { key: "riderKyc", label: L("Rider documents", "राइडर दस्तावेज़", "रायडर कागदपत्रे"), icon: "file-check", href: "/admin/rider-kyc", permission: ADMIN_ONLY },
      // Gig worker flow (docs/gig-worker-2026-10): PAN / Aadhaar checks, police verification, gate override, society access.
      { key: "riderVerification", label: L("Rider verification", "राइडर सत्यापन", "रायडर पडताळणी"), icon: "user-check", href: "/admin/rider-verification", permission: ADMIN_ONLY },
      { key: "riderChanges", label: L("Rider profile changes", "राइडर प्रोफ़ाइल बदलाव", "रायडर प्रोफाइल बदल"), icon: "user-check", href: "/admin/rider-changes", count: "riderChanges", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      { key: "customerReferrals", label: L("Customer referrals", "ग्राहक रेफ़रल", "ग्राहक रेफरल"), icon: "gift", href: "/admin/customer-referrals", permission: PERMISSIONS.WALLET_ADJUST },
      { key: "tdsCommission", label: L("TDS on commission", "कमीशन पर TDS", "कमिशनवर TDS"), icon: "landmark", href: "/admin/tds-commission", permission: PERMISSIONS.COMMISSION_TDS_MANAGE },
      { key: "shopReferrals", label: L("Shop-refers-shop rewards", "दुकान-से-दुकान रेफ़रल इनाम", "दुकान-ते-दुकान रेफरल बक्षीस"), icon: "gift", href: "/admin/shop-referrals", permission: ADMIN_ONLY },
      // docs/referral-sharing-2026-11: shares and link opens by referrer, role, channel and date.
      { key: "referralLinks", label: L("Referral sharing report", "रेफ़रल शेयर रिपोर्ट", "रेफरल शेअर अहवाल"), icon: "gift", href: "/admin/referral-links", permission: PERMISSIONS.REPORT_VIEW_OPERATIONAL },
      { key: "societies", label: L("Societies", "सोसाइटी", "सोसायट्या"), icon: "building-2", href: "/admin/societies", count: "societiesApplied", permission: PERMISSIONS.SOCIETY_MANAGE_ANY },
    ],
  },
  {
    key: "categories", label: L("Categories", "श्रेणियाँ", "वर्ग"), icon: "list-tree", tone: "kesari", href: "/admin/shop-categories", opens: "hub",
    items: [
      { key: "shop", label: L("Shop", "दुकान", "दुकान"), icon: "store", href: "/admin/shop-categories", count: "shopCategoryCount", permission: PERMISSIONS.CATEGORY_MANAGE },
      { key: "product", label: L("Product", "उत्पाद", "उत्पादन"), icon: "list-tree", href: "/product-categories", count: "productCategories", permission: PERMISSIONS.CATALOGUE_BROWSE },
      // Owner, 21-Nov-2026: Categories is only Shop and Product. Puja Samagri, Consultants and Health open from
      // the Shop categories page (SHOP_TYPE_MODULES); Puja's catalogue is also linked from Product categories.
    ],
  },
  {
    key: "productMaster", label: L("Product master", "प्रोडक्ट मास्टर", "उत्पादन मास्टर"), icon: "database", tone: "teal", href: "/admin/product-master", count: "pendingProducts", opens: "hub",
    items: [
      { key: "products", label: L("Products", "उत्पाद", "उत्पादने"), icon: "database", href: "/admin/product-master", count: "products", permission: PERMISSIONS.PMD_VIEW },
      { key: "review", label: L("Review", "समीक्षा", "पुनरावलोकन"), icon: "clipboard-check", href: "/admin/console/product-approvals", count: "pendingProducts", permission: PERMISSIONS.PRODUCT_APPROVE },
      { key: "mrp", label: L("MRP", "एमआरपी", "एमआरपी"), icon: "tag", href: "/admin/mrp", count: "mrpCorrections", permission: PERMISSIONS.PRODUCT_MRP_MANAGE },
      // docs/ux-audit-2026-11: proposed corrections to shop records and the product master.
      { key: "fixData", label: L("Fix data", "डेटा सुधारें", "डेटा दुरुस्त करा"), icon: "clipboard-check", href: "/admin/fix-data", permission: PERMISSIONS.SHOP_UPDATE_ANY },
      // batch-2026-10 WS-A: "Ref. prices" removed — F1.4.3 dropped (other websites do not permit their prices to be used).
      { key: "images", label: L("Images", "फ़ोटो", "फोटो"), icon: "images", href: "/admin/image-moderation", count: "pendingImages", permission: PERMISSIONS.PRODUCT_MANAGE },
    ],
    more: [
      { key: "priceApprovals", label: L("Price approvals", "दाम मंज़ूरी", "दर मंजुरी"), icon: "badge-check", href: "/admin/console/price-approvals", permission: PERMISSIONS.PRICE_REQUEST_DECIDE_ANY },
      { key: "bulkUpload", label: L("Bulk upload (Excel/CSV)", "बल्क अपलोड (एक्सेल/CSV)", "एकत्र अपलोड (एक्सेल/CSV)"), short: L("Bulk upload", "बल्क अपलोड", "एकत्र अपलोड"), icon: "file-spreadsheet", href: "/admin/product-import", permission: PERMISSIONS.EXCEL_UPLOAD_ANY },
      { key: "productBrowser", label: L("Product browser", "प्रोडक्ट ब्राउज़र", "उत्पादन ब्राउझर"), icon: "search", href: "/admin/product-browser", permission: PERMISSIONS.PMD_VIEW }, // batch-2026-10 WS-D
      // docs/smart-shopping-2026-11 (Feature 2): products added by photo and how often owners corrected the AI.
      { key: "photoListings", label: L("Added by photo (AI accuracy)", "फ़ोटो से जोड़े गए (AI सटीकता)", "फोटोने जोडलेली (AI अचूकता)"), short: L("Added by photo", "फ़ोटो से जोड़े", "फोटोने जोडलेली"), icon: "images", href: "/admin/photo-listing", permission: PERMISSIONS.PRODUCT_APPROVE },
    ],
  },
  {
    key: "privileges", label: L("Privileges", "अधिकार", "अधिकार"), icon: "shield-check", tone: "blue", href: "/admin/console/users", opens: "hub",
    items: [
      { key: "roles", label: L("Roles", "भूमिकाएँ", "भूमिका"), icon: "user-cog", href: "/admin/console/users", permission: PERMISSIONS.USER_SET_ROLE },
      { key: "perms", label: L("Perms", "अनुमतियाँ", "परवानग्या"), icon: "lock", href: "/admin/console/users#privileges", permission: PERMISSIONS.USER_SET_ROLE },
      { key: "audit", label: L("Audit", "ऑडिट", "ऑडिट"), icon: "history", href: "/admin/console/audit-log", permission: AUDIT },
    ],
  },
  {
    key: "payments", label: L("Payments", "भुगतान", "पेमेंट"), icon: "credit-card", tone: "green", href: "/admin/finance", count: "bankRefunds", urgent: true, opens: "hub",
    items: [
      { key: "settlements", label: L("Settlements", "सेटलमेंट", "सेटलमेंट"), icon: "indian-rupee", href: "/admin/finance", permission: PERMISSIONS.FINANCE_VIEW },
      { key: "refunds", label: L("Refunds", "रिफ़ंड", "परतावा"), icon: "undo-2", href: "/admin/bank-refunds", count: "bankRefunds", urgent: true, permission: PERMISSIONS.FINANCE_VIEW },
      { key: "cod", label: L("COD cash", "COD नकद", "COD रोख"), icon: "banknote", href: "/admin/cod", permission: PERMISSIONS.COD_CASH_MANAGE },
      { key: "riderPay", label: L("Rider pay", "राइडर भुगतान", "रायडर पगार"), icon: "bike", href: "/admin/rider-earnings", permission: PERMISSIONS.DELIVERY_EARNINGS_CONFIG_MANAGE },
      { key: "walletAdj", label: L("Wallet adj.", "वॉलेट समायोजन", "वॉलेट बदल"), icon: "wallet", href: "/admin/shop-wallets", permission: PERMISSIONS.WALLET_ADJUST },
    ],
    more: [
      // Rider App v2 (docs/rider-app-v2-2026-11): next to Rider pay.
      { key: "riderPayPlans", label: L("Rider pay plans", "राइडर भुगतान योजनाएँ", "रायडर पगार योजना"), short: L("Pay plans", "भुगतान योजना", "पगार योजना"), icon: "sliders-horizontal", href: "/admin/rider-pay-plans", permission: PERMISSIONS.DELIVERY_EARNINGS_CONFIG_MANAGE },
      { key: "riderSos", label: L("Rider SOS", "राइडर SOS", "रायडर SOS"), icon: "life-buoy", href: "/admin/rider-sos", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      { key: "riderInsurance", label: L("Rider insurance", "राइडर बीमा", "रायडर विमा"), icon: "shield-check", href: "/admin/rider-insurance", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      { key: "payIssues", label: L("Pay issues", "भुगतान समस्याएँ", "पेमेंट अडचणी"), icon: "triangle-alert", href: "/admin/finance/exceptions", permission: [PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_EXCEPTIONS_VIEW] },
      { key: "bankAccounts", label: L("Bank accounts", "बैंक खाते", "बँक खाती"), icon: "landmark", href: "/admin/bank-accounts", permission: PERMISSIONS.FINANCE_VIEW },
      { key: "cashfree", label: L("Cashfree set-up & tests", "Cashfree सेटअप और टेस्ट", "Cashfree सेटअप आणि चाचण्या"), icon: "landmark", href: "/admin/payments/cashfree", permission: PERMISSIONS.FINANCE_VIEW }, // docs/payments-cashfree-audit-2026-11
      { key: "chargebacks", label: L("Chargebacks", "चार्जबैक", "चार्जबॅक"), icon: "triangle-alert", href: "/admin/payments/chargebacks", permission: PERMISSIONS.FINANCE_VIEW, feature: "payment_settlement_states" }, // PAY-SM
      { key: "subscriptions", label: L("Subscriptions", "सब्सक्रिप्शन", "सदस्यता"), short: { en: "Subscription" }, icon: "calendar-clock", href: "/admin/subscriptions", permission: PERMISSIONS.SUBSCRIPTION_MANAGE_ANY },
      { key: "commissions", label: L("Referral commissions", "रेफ़रल कमीशन", "रेफरल कमिशन"), icon: "receipt", href: "/admin/referral-commissions", permission: PERMISSIONS.REFERRAL_MANAGE },
      { key: "payouts", label: L("Payouts", "भुगतान", "पेमेंट"), icon: "landmark", href: "/admin/payouts", permission: PERMISSIONS.PAYOUT_VIEW }, // batch-2026-10 WS-E
      { key: "riderPayouts", label: L("Rider payouts", "राइडर भुगतान", "रायडर पेमेंट"), icon: "bike", href: "/admin/rider-payouts", permission: PERMISSIONS.FINANCE_VIEW, feature: "rider_bank_account_enabled" }, // docs/gig-bank-payouts-2026-10
      { key: "feeInvoices", label: L("GoKesari invoices", "GoKesari बिल", "GoKesari बिले"), icon: "receipt", href: "/admin/platform-invoices", permission: PERMISSIONS.PLATFORM_INVOICE_MANAGE }, // batch-2026-10 WS-E
      { key: "statutory", label: L("TCS / TDS settings", "TCS / TDS सेटिंग", "TCS / TDS सेटिंग्ज"), icon: "file-text", href: "/admin/statutory", permission: PERMISSIONS.STATUTORY_MANAGE }, // batch-2026-10 WS-E
      { key: "taxRegister", label: L("Tax register (Accountant → CA)", "कर रजिस्टर", "कर रजिस्टर"), icon: "file-text", href: "/staff/tax", permission: PERMISSIONS.TAX_PARAM_PROPOSE }, // docs/tax-register
      { key: "compliance", label: L("Tax returns & due dates", "टैक्स रिटर्न और तारीख़ें", "कर रिटर्न आणि तारखा"), icon: "calendar-clock", href: "/admin/compliance", permission: PERMISSIONS.STATUTORY_MANAGE, feature: "billing_v2" }, // docs/billing
    ],
  },
  {
    key: "disputes", label: L("Disputes", "विवाद", "वाद"), icon: "scale", tone: "pink", href: "/admin/disputes", count: "liveDisputes", urgent: true, opens: "hub",
    items: [
      { key: "open", label: L("Open", "खुले", "उघडे"), icon: "circle-alert", href: "/admin/disputes", count: "liveDisputes", urgent: true, permission: PERMISSIONS.DISPUTE_MANAGE },
      { key: "returns", label: L("Returns", "वापसी", "परतावा"), icon: "undo-2", href: "/admin/returns", count: "openReturnsAll", permission: PERMISSIONS.ORDER_VIEW_ANY },
      { key: "ratings", label: L("Ratings", "रेटिंग", "रेटिंग"), icon: "star", href: "/admin/ratings", permission: PERMISSIONS.RATING_MODERATE },
      { key: "grievances", label: L("Grievances", "शिकायतें", "तक्रारी"), icon: "message-square", href: "/admin/console/grievances", count: "openGrievances", permission: PERMISSIONS.GRIEVANCE_MANAGE },
    ],
    // batch-2026-10 WS-C: the help desk console and its canned replies.
    more: [
      { key: "helpdesk", label: L("Help desk", "हेल्प डेस्क", "मदत कक्ष"), icon: "life-buoy", href: "/admin/support", permission: PERMISSIONS.SUPPORT_TICKET_MANAGE },
      { key: "cannedReplies", label: L("Canned replies", "तैयार जवाब", "तयार उत्तरे"), icon: "message-square", href: "/admin/support/canned-replies", permission: PERMISSIONS.SUPPORT_CANNED_REPLY_MANAGE },
      // docs/dealer-programme (GKS-SP-001): paid support services — charges, requests, refunds. Only while that flag is on.
      { key: "supportServices", label: L("Support services", "सहायता सेवाएँ", "मदत सेवा"), icon: "headset", href: "/admin/support-services", permission: PERMISSIONS.SUPPORT_TICKET_MANAGE, feature: "paid_support_services_enabled" },
    ],
  },
  // docs/hdms-2026-11: Delivery management — shop riders, GoKesari riders and delivery partners in one place.
  {
    key: "delivery", label: L("Delivery management", "डिलीवरी प्रबंधन", "डिलिव्हरी व्यवस्थापन"), short: L("Delivery", "डिलीवरी", "डिलिव्हरी"), icon: "truck", tone: "amber", href: "/admin/delivery", opens: "hub",
    items: [
      { key: "dashboard", label: L("Delivery dashboard", "डिलीवरी डैशबोर्ड", "डिलिव्हरी डॅशबोर्ड"), icon: "chart-line", href: "/admin/delivery", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "active", label: L("Active deliveries", "चालू डिलीवरी", "चालू डिलिव्हरी"), icon: "truck", href: "/admin/delivery/active", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "providers", label: L("Delivery providers", "डिलीवरी पार्टनर", "डिलिव्हरी भागीदार"), icon: "route", href: "/admin/delivery/providers", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "zones", label: L("Delivery zones", "डिलीवरी ज़ोन", "डिलिव्हरी झोन"), icon: "map-pin", href: "/admin/delivery/zones", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "pricing", label: L("Delivery pricing", "डिलीवरी शुल्क", "डिलिव्हरी शुल्क"), icon: "indian-rupee", href: "/admin/delivery/pricing", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "allocation", label: L("Allocation rules", "आवंटन नियम", "वाटप नियम"), icon: "sliders-horizontal", href: "/admin/delivery/allocation", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "settlements", label: L("Settlements", "सेटलमेंट", "सेटलमेंट"), icon: "receipt", href: "/admin/delivery/settlements", permission: [PERMISSIONS.FINANCE_VIEW, PERMISSIONS.SYSTEM_CONFIG] },
    ],
    more: [
      // docs/pico-xpress-2026-11: the gokesari.com delivery partner — shipments, AWB pool, settings, API calls, webhooks.
      { key: "pico", label: L("Pico Xpress", "Pico Xpress", "Pico Xpress"), icon: "truck", href: "/admin/delivery/pico", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "providerApi", label: L("Provider API configuration", "पार्टनर API सेटिंग", "भागीदार API सेटिंग"), icon: "settings", href: "/admin/delivery/providers", permission: PERMISSIONS.SYSTEM_CONFIG },
      { key: "shopRiders", label: L("Shop delivery personnel", "दुकान डिलीवरी स्टाफ़", "दुकान डिलिव्हरी कर्मचारी"), icon: "bike", href: "/admin/delivery/shop-riders", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "partners", label: L("GoKesari delivery partners", "GoKesari डिलीवरी पार्टनर", "GoKesari डिलिव्हरी भागीदार"), icon: "bike", href: "/admin/delivery/partners", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "completed", label: L("Completed deliveries", "पूरी डिलीवरी", "पूर्ण डिलिव्हरी"), icon: "circle-check", href: "/admin/delivery/completed", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "failed", label: L("Failed deliveries", "विफल डिलीवरी", "अयशस्वी डिलिव्हरी"), icon: "triangle-alert", href: "/admin/delivery/failed", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "cancellations", label: L("Cancellation management", "रद्दीकरण", "रद्द"), icon: "undo-2", href: "/admin/delivery/cancelled", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "reconciliation", label: L("Reconciliation", "मिलान", "जुळवणी"), icon: "scale", href: "/admin/delivery/settlements", permission: [PERMISSIONS.FINANCE_VIEW, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "reports", label: L("Delivery reports", "डिलीवरी रिपोर्ट", "डिलिव्हरी अहवाल"), icon: "file-chart-column", href: "/admin/delivery/reports", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "health", label: L("Integration health", "इंटीग्रेशन स्थिति", "इंटिग्रेशन स्थिती"), icon: "chart-line", href: "/admin/delivery/health", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
      { key: "webhooks", label: L("Webhook logs", "वेबहुक लॉग", "वेबहुक लॉग"), icon: "history", href: "/admin/delivery/webhooks", permission: [PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY, PERMISSIONS.SYSTEM_CONFIG] },
    ],
  },
  {
    key: "reports", label: L("Reports", "रिपोर्ट", "अहवाल"), icon: "file-chart-column", tone: "pink", href: "/admin/dashboard", opens: "hub",
    items: [
      { key: "dashboard", label: L("Dashboard", "डैशबोर्ड", "डॅशबोर्ड"), icon: "chart-line", href: "/admin/dashboard", permission: REPORTS },
      { key: "analytics", label: L("Analytics", "विश्लेषण", "विश्लेषण"), icon: "file-chart-column", href: "/admin/analytics", permission: REPORTS },
      // docs/smart-shopping-2026-11: list scans, AI match accuracy and cost, products added by photo, WhatsApp delivery.
      { key: "smartShopping", label: L("Smart shopping", "स्मार्ट शॉपिंग", "स्मार्ट खरेदी"), icon: "sparkles", href: "/admin/smart-shopping", permission: REPORTS },
      { key: "orders", label: L("Orders", "ऑर्डर", "ऑर्डर"), icon: "package", href: "/admin/orders", count: "liveOrders", permission: PERMISSIONS.ORDER_VIEW_ANY },
      { key: "history", label: L("History", "इतिहास", "इतिहास"), icon: "history", href: "/admin/status-changes", permission: AUDIT },
      { key: "risk", label: L("Risk", "जोखिम", "धोका"), icon: "triangle-alert", href: "/admin/risk", count: "openRisk", permission: PERMISSIONS.RISK_REVIEW },
    ],
    more: [
      { key: "figures", label: L("Key figures", "मुख्य आँकड़े", "मुख्य आकडे"), icon: "chart-line", href: "/admin/console/overview", permission: STAFF },
      { key: "maps", label: L("Maps usage", "मैप उपयोग", "नकाशा वापर"), icon: "map", href: "/admin/console/maps", permission: PERMISSIONS.MAPS_USAGE_VIEW },
    ],
  },
  {
    key: "settings", label: L("Settings", "सेटिंग्स", "सेटिंग्ज"), icon: "settings", tone: "blue", href: "/admin/settings", opens: "hub",
    items: [
      { key: "rules", label: L("Rules", "नियम", "नियम"), icon: "sliders-horizontal", href: "/admin/settings", permission: ADMIN_ONLY },
      { key: "slots", label: L("Slots", "स्लॉट", "स्लॉट"), icon: "clock", href: "/admin/delivery-slots", permission: ADMIN_ONLY },
      { key: "coupons", label: L("Coupons", "कूपन", "कूपन"), icon: "badge-percent", href: "/admin/coupons", permission: ADMIN_ONLY },
      { key: "campaigns", label: L("Campaigns", "अभियान", "मोहिमा"), icon: "megaphone", href: "/admin/campaigns", count: "submittedCampaigns", permission: PERMISSIONS.MARKETING_APPROVE },
      { key: "alerts", label: L("Alerts", "अलर्ट", "सूचना"), icon: "triangle-alert", href: "/admin/exceptions", count: "opsExceptions", urgent: true, permission: PERMISSIONS.ORDER_VIEW_ANY },
      { key: "consent", label: L("Consent", "सहमति", "संमती"), icon: "file-check", href: "/admin/consents", permission: PERMISSIONS.CONSENT_VIEW },
      // docs/sms-2fa-2026-11: SMS sign-in code per audience and the checkout code — admin only.
      { key: "signInSecurity", label: L("Sign-in security", "साइन-इन सुरक्षा", "साइन-इन सुरक्षा"), icon: "lock", href: "/admin/sign-in-security", permission: ADMIN_ONLY },
    ],
    more: [
      // docs/delivery-groups-2026-12: the customer delivery fee per shop group.
      { key: "delivery-groups", label: L("Delivery groups", "डिलीवरी समूह", "डिलिव्हरी गट"), icon: "truck", href: "/admin/delivery-groups", permission: ADMIN_ONLY },
      // docs/policy-reconsent-2026-11: policy versions and acceptance counts.
      { key: "policyVersions", label: L("Policy versions", "नीति संस्करण", "धोरण आवृत्त्या"), icon: "file-text", href: "/admin/policy-versions", permission: PERMISSIONS.CONSENT_VIEW },
      { key: "vouchers", label: L("Vouchers", "वाउचर", "व्हाउचर"), icon: "ticket", href: "/admin/console/vouchers", count: "activeVouchers", permission: PERMISSIONS.VOUCHER_VIEW },
      { key: "gst", label: L("GST settings", "जीएसटी सेटिंग", "जीएसटी सेटिंग्ज"), icon: "file-text", href: "/admin/gst-config", permission: PERMISSIONS.GST_CONFIG_MANAGE },
      { key: "productGst", label: L("Product GST rates", "उत्पाद जीएसटी दरें", "उत्पाद जीएसटी दर"), icon: "receipt", href: "/admin/product-gst", permission: PERMISSIONS.GST_CONFIG_MANAGE },
      { key: "integrations", label: L("Accounting sync", "अकाउंटिंग सिंक", "अकाउंटिंग सिंक"), icon: "database", href: "/admin/integrations", permission: PERMISSIONS.INTEGRATION_VIEW_ANY },
      { key: "testMessages", label: L("Test messages", "टेस्ट संदेश", "चाचणी संदेश"), icon: "message-square", href: "/admin/test-messages", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      // docs/smart-shopping-2026-11 (feature 3): the WhatsApp message log and delivery figures. Only while the flag is on.
      { key: "whatsappMessages", label: L("WhatsApp messages", "व्हाट्सऐप संदेश", "व्हॉट्सॲप संदेश"), icon: "message-square", href: "/admin/whatsapp-messages", permission: PERMISSIONS.ORDER_VIEW_ANY, feature: "whatsapp_shop_orders_enabled" },
      // docs/nearby-referral-2026-10, feature 2: Mandatory / Optional referral code — admin only.
      { key: "referralSettings", label: L("Referral settings", "रेफ़रल सेटिंग", "रेफरल सेटिंग्ज"), icon: "toggle-right", href: "/admin/referral-settings", permission: ADMIN_ONLY },
      // docs/dealer-programme: the programme's on/off switches, per district — admin only.
      { key: "featureFlags", label: L("Feature flags", "फ़ीचर फ़्लैग", "फीचर फ्लॅग"), icon: "toggle-right", href: "/admin/feature-flags", permission: ADMIN_ONLY },
      // docs/identity-verification-2026-11: switches (customers / shop owners), review queue and counts — admin only.
      { key: "identityVerification", label: L("Identity verification", "पहचान सत्यापन", "ओळख पडताळणी"), icon: "user-check", href: "/admin/identity-verification", permission: ADMIN_ONLY },
      // docs/rbac: the two-admin approval queue (roles, suspensions, reactivations, flags).
      { key: "approvals", label: L("Approvals", "स्वीकृतियाँ", "मंजुरी"), icon: "badge-check", href: "/admin/approvals", permission: PERMISSIONS.APPROVAL_VIEW_ANY },
      { key: "staffTeams", label: L("Staff teams", "स्टाफ टीमें", "कर्मचारी टीम"), icon: "users", href: "/admin/staff-teams", permission: PERMISSIONS.APPROVAL_VIEW_ANY },
      { key: "broadcasts", label: L("Broadcasts", "प्रसारण संदेश", "प्रसारण संदेश"), icon: "megaphone", href: "/admin/broadcasts", permission: PERMISSIONS.BROADCAST_MANAGE }, // batch-2026-10 WS-F
      { key: "homeBanners", label: L("Home banners", "होम बैनर", "होम बॅनर"), icon: "images", href: "/admin/home-banners", permission: PERMISSIONS.HOME_BANNER_MANAGE }, // docs/homepage-uiux-2026-10
    ],
  },
];

/* ---------------------------------------------------------------- operator */

export const OPERATOR_DO_NOW: readonly BoardItem[] = [
  { key: "exceptions", label: L("Late orders", "देर वाले ऑर्डर", "उशिराच्या ऑर्डर"), icon: "timer", href: "/admin/exceptions", count: "opsExceptions", urgent: true, permission: PERMISSIONS.ORDER_VIEW_ANY },
  { key: "applications", label: L("Shop applications", "दुकान आवेदन", "दुकान अर्ज"), icon: "store", href: "/admin/console/shops", count: "pendingShops", permission: PERMISSIONS.SHOP_APPROVE },
  { key: "tickets", label: L("Open tickets", "खुले टिकट", "उघडी तिकिटे"), icon: "life-buoy", href: "/admin/disputes?status=OPEN", count: "openDisputes", urgent: true, permission: PERMISSIONS.DISPUTE_MANAGE },
  { key: "riderApps", label: L("Rider applications", "राइडर आवेदन", "रायडर अर्ज"), icon: "bike", href: "/admin/console/riders", count: "riderApplications", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
];

export const OPERATOR_MENUS: readonly BoardMenu[] = [
  {
    key: "onboarding", label: L("Shop onboarding", "दुकान ऑनबोर्डिंग", "दुकान नोंदणी"), short: L("Shops", "दुकानें", "नोंदणी"), icon: "clipboard-check", tone: "kesari", href: "/admin/console/shops", count: "pendingShops", opens: "hub",
    items: [
      { key: "applications", label: L("Applications", "आवेदन", "अर्ज"), icon: "user-plus", href: "/admin/console/shops", count: "pendingShops", permission: PERMISSIONS.SHOP_APPROVE },
      { key: "documents", label: L("Documents", "दस्तावेज़", "कागदपत्रे"), icon: "file-check", href: "/admin/legal-documents", count: "legalDocsToReview", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      { key: "photoChecks", label: L("Photo checks", "फ़ोटो जाँच", "फोटो तपासणी"), icon: "images", href: "/admin/image-moderation", count: "pendingImages", permission: PERMISSIONS.PRODUCT_MANAGE },
      { key: "grade", label: L("Quality grade", "गुणवत्ता ग्रेड", "गुणवत्ता श्रेणी"), icon: "shield-check", href: "/admin/console/shops#approved-shops", permission: PERMISSIONS.SHOP_SET_CLASSIFICATION },
    ],
    more: [
      { key: "verification", label: L("Verification", "सत्यापन", "पडताळणी"), icon: "badge-check", href: "/admin/seller-verification", count: "sellerReviews", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      { key: "uploads", label: L("Document uploads", "दस्तावेज़ अपलोड", "कागदपत्र अपलोड"), icon: "file-text", href: "/admin/document-uploads", permission: PERMISSIONS.SHOP_GST_PAN_VERIFY },
      { key: "allShops", label: L("All shops", "सभी दुकानें", "सर्व दुकाने"), icon: "store", href: "/admin/shops", count: "allShops", permission: PERMISSIONS.SHOP_PRODUCT_MANAGE_ANY },
      { key: "suspensions", label: L("Suspensions", "निलंबन", "निलंबन"), icon: "lock", href: "/admin/suspensions", count: "activeSuspensions", permission: PERMISSIONS.SHOP_SUSPEND },
      { key: "compliance", label: L("Compliance & GST/PAN", "अनुपालन व जीएसटी/पैन", "अनुपालन व जीएसटी/पॅन"), icon: "scroll-text", href: "/admin/console/compliance", permission: COMPLIANCE },
      { key: "welcomeKit", label: L("Send welcome kit / banners", "वेलकम किट / बैनर भेजें", "वेलकम किट / बॅनर पाठवा"), icon: "megaphone", href: "/admin/shops/welcome-kit", permission: PERMISSIONS.SHOP_WELCOME_KIT_SEND, feature: "shop_welcome_kit_admin_send_enabled" },
      { key: "registrations", label: L("Registrations", "पंजीकरण", "नोंदण्या"), icon: "user-plus", href: "/admin/shop-registrations", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "autoApproved", label: L("Auto-approved", "स्वतः मंज़ूर", "स्वयं मंजूर"), icon: "circle-check", href: "/admin/shops/auto-approved", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      // docs/dealer-programme (GKS-SH-004): instant approvals on GST/PAN + payment, with evidence. Only while that flag is on.
      { key: "instantApprovals", label: L("Instant approvals", "तुरंत मंज़ूरी", "तात्काळ मंजुरी"), icon: "circle-check", href: "/admin/shops/instant-approvals", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "selfRegistration", label: L("Self-registration", "स्व-पंजीकरण", "स्व-नोंदणी"), icon: "sliders-horizontal", href: "/admin/self-registration", permission: PERMISSIONS.REFERRAL_MANAGE },
      { key: "fees", label: L("Registration fees", "पंजीकरण शुल्क", "नोंदणी शुल्क"), icon: "receipt", href: "/admin/console/registration-fees", permission: STAFF },
      { key: "referralCodes", label: L("Referral codes", "रेफ़रल कोड", "रेफरल कोड"), icon: "ticket", href: "/admin/console/referral-codes", permission: PERMISSIONS.REFERRAL_MANAGE },
      { key: "referralRequests", label: L("Referral requests", "रेफ़रल अनुरोध", "रेफरल विनंत्या"), icon: "message-square", href: "/admin/referral-requests", permission: PERMISSIONS.REFERRAL_MANAGE },
      // docs/dealer-programme: dealer approval queue and dealers (admin decides; operator reads). Only while the programme is on.
      { key: "dealers", label: L("Dealers", "डीलर", "डीलर"), icon: "users", href: "/admin/dealers", permission: PERMISSIONS.REFERRAL_MANAGE, feature: "dealer_programme_enabled" },
      { key: "missingLocation", label: L("Shops without location", "बिना लोकेशन दुकानें", "लोकेशन नसलेली दुकाने"), icon: "map-pin", href: "/admin/shops/missing-location", permission: PERMISSIONS.SHOP_APPROVE },
      { key: "onboardingFunnel", label: L("Onboarding funnel", "ऑनबोर्डिंग फ़नल", "ऑनबोर्डिंग फनेल"), icon: "chart-line", href: "/admin/onboarding-funnel", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "unfinishedRegistrations", label: L("Unfinished registrations", "अधूरे पंजीकरण", "अपूर्ण नोंदण्या"), icon: "user-plus", href: "/admin/shop-registrations/unfinished", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      // docs/shop-documents-2026-10: shops missing documents, reminders on the 1st / 15th, suspension after the 3rd.
      { key: "missingDocuments", label: L("Shops missing documents", "दस्तावेज़ बाकी दुकानें", "कागदपत्रे बाकी दुकाने"), icon: "file-check", href: "/admin/shops/missing-documents", permission: PERMISSIONS.SHOP_APPROVE },
      // docs/shop-membership-renewal-2026-11: shops by yearly membership state and end date, CSV, exemptions (admin).
      { key: "registration-subscriptions", label: L("Unpaid & expiring registrations", "अवैतनिक और समाप्त होते पंजीकरण", "न भरलेल्या व संपणाऱ्या नोंदण्या"), icon: "calendar-clock", href: "/admin/shops/registrations", permission: PERMISSIONS.SHOP_REGISTRATION_SUBSCRIPTION_MANAGE },
      // docs/fee-pay-later-2026-11 (0229): owners asking to pay the registration fee later; recovered from payouts.
      { key: "feePayLater", label: L("Pay-later requests", "बाद में भुगतान अनुरोध", "नंतर भरण्याच्या विनंत्या"), icon: "calendar-clock", href: "/admin/shops/pay-later", permission: PERMISSIONS.REGISTRATION_FEE_MANAGE, feature: "shop_fee_pay_later_enabled" },
      // 0232 (owner, 28-Nov-2026): held v2 / v3 shops, pay-later requests, shops not selling — franchisee → operator → admin.
      { key: "supportEscalations", label: L("Escalations", "एस्केलेशन", "एस्कलेशन"), icon: "file-check", href: "/admin/shops/escalations", permission: PERMISSIONS.SHOP_APPROVE },
      { key: "memberships", label: L("Shop memberships", "दुकान सदस्यता", "दुकान सदस्यत्व"), icon: "calendar-clock", href: "/admin/shops/memberships", permission: PERMISSIONS.PAYMENT_VIEW_ANY },
    ],
  },
  {
    key: "orderSupport", label: L("Order support", "ऑर्डर सहायता", "ऑर्डर मदत"), icon: "headset", tone: "teal", href: "/admin/exceptions", count: "opsExceptions", urgent: true, opens: "hub",
    items: [
      { key: "liveOrders", label: L("Live orders", "चालू ऑर्डर", "चालू ऑर्डर"), icon: "package", href: "/admin/orders", count: "liveOrders", permission: PERMISSIONS.ORDER_VIEW_ANY },
      { key: "exceptions", label: L("Exceptions", "अपवाद", "अडचणी"), icon: "triangle-alert", href: "/admin/exceptions", count: "opsExceptions", urgent: true, permission: PERMISSIONS.ORDER_VIEW_ANY },
      { key: "returns", label: L("Returns", "वापसी", "परतावा"), icon: "undo-2", href: "/admin/returns", count: "openReturnsAll", permission: PERMISSIONS.ORDER_VIEW_ANY },
      { key: "cod", label: L("COD cash", "COD नकद", "COD रोख"), icon: "banknote", href: "/admin/cod", permission: PERMISSIONS.COD_CASH_MANAGE },
    ],
    more: [
      { key: "dashboard", label: L("Dashboard", "डैशबोर्ड", "डॅशबोर्ड"), icon: "chart-line", href: "/admin/dashboard", permission: REPORTS },
      { key: "analytics", label: L("Analytics", "विश्लेषण", "विश्लेषण"), icon: "file-chart-column", href: "/admin/analytics", permission: REPORTS },
      // docs/smart-shopping-2026-11: list scans, AI match accuracy and cost, products added by photo, WhatsApp delivery.
      { key: "smartShopping", label: L("Smart shopping", "स्मार्ट शॉपिंग", "स्मार्ट खरेदी"), icon: "sparkles", href: "/admin/smart-shopping", permission: REPORTS },
      { key: "history", label: L("Status history", "स्थिति इतिहास", "स्थिती इतिहास"), icon: "history", href: "/admin/status-changes", permission: AUDIT },
      { key: "risk", label: L("Risk", "जोखिम", "धोका"), icon: "triangle-alert", href: "/admin/risk", count: "openRisk", permission: PERMISSIONS.RISK_REVIEW },
      { key: "ratings", label: L("Ratings", "रेटिंग", "रेटिंग"), icon: "star", href: "/admin/ratings", permission: PERMISSIONS.RATING_MODERATE },
      { key: "campaigns", label: L("Campaigns", "अभियान", "मोहिमा"), icon: "megaphone", href: "/admin/campaigns", count: "submittedCampaigns", permission: PERMISSIONS.MARKETING_APPROVE },
      { key: "integrations", label: L("Accounting sync", "अकाउंटिंग सिंक", "अकाउंटिंग सिंक"), icon: "database", href: "/admin/integrations", permission: PERMISSIONS.INTEGRATION_VIEW_ANY },
      { key: "testMessages", label: L("Test messages", "टेस्ट संदेश", "चाचणी संदेश"), icon: "message-square", href: "/admin/test-messages", permission: PERMISSIONS.SHOP_REGISTRATION_MANAGE },
      { key: "whatsappMessages", label: L("WhatsApp messages", "व्हाट्सऐप संदेश", "व्हॉट्सॲप संदेश"), icon: "message-square", href: "/admin/whatsapp-messages", permission: PERMISSIONS.ORDER_VIEW_ANY, feature: "whatsapp_shop_orders_enabled" },
      { key: "figures", label: L("Key figures", "मुख्य आँकड़े", "मुख्य आकडे"), icon: "chart-line", href: "/admin/console/overview", permission: STAFF },
      { key: "broadcasts", label: L("Broadcasts", "प्रसारण संदेश", "प्रसारण संदेश"), icon: "megaphone", href: "/admin/broadcasts", permission: PERMISSIONS.BROADCAST_MANAGE }, // batch-2026-10 WS-F
      { key: "homeBanners", label: L("Home banners", "होम बैनर", "होम बॅनर"), icon: "images", href: "/admin/home-banners", permission: PERMISSIONS.HOME_BANNER_MANAGE }, // docs/homepage-uiux-2026-10
    ],
  },
  {
    key: "riders", label: L("Riders", "राइडर", "रायडर"), icon: "bike", tone: "kesari", href: "/admin/console/riders", count: "ridersOnDuty", opens: "hub",
    items: [
      { key: "onDuty", label: L("On duty", "ड्यूटी पर", "ड्युटीवर"), icon: "bike", href: "/admin/console/riders", count: "ridersOnDuty", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      { key: "applications", label: L("Applications", "आवेदन", "अर्ज"), icon: "user-plus", href: "/admin/console/riders#applications", count: "riderApplications", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      { key: "profileChanges", label: L("Profile changes", "प्रोफ़ाइल बदलाव", "प्रोफाइल बदल"), icon: "user-check", href: "/admin/rider-changes", count: "riderChanges", permission: PERMISSIONS.DELIVERY_PARTNER_MANAGE },
      // Rider earnings rules are admin-only; operators work the money exceptions (missing rider earnings among them).
      { key: "earnings", label: L("Pay issues", "भुगतान समस्याएँ", "पेमेंट अडचणी"), icon: "indian-rupee", href: "/admin/finance/exceptions", permission: PERMISSIONS.FINANCE_EXCEPTIONS_VIEW },
      // docs/hdms-2026-11: deliveries handed to Shadowfax / Pidge / Porter / Borzo, zones, allocation.
      { key: "partnerDeliveries", label: L("Delivery management", "डिलीवरी प्रबंधन", "डिलिव्हरी व्यवस्थापन"), short: { en: "Delivery mgmt" }, icon: "truck", href: "/admin/delivery", permission: PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY },
    ],
  },
  {
    key: "societies", label: L("Societies", "सोसाइटी", "सोसायट्या"), icon: "building-2", tone: "teal", href: "/admin/societies", count: "societies", opens: "hub",
    items: [
      { key: "societies", label: L("Societies", "सोसाइटी", "सोसायट्या"), icon: "building-2", href: "/admin/societies", count: "societiesApplied", permission: PERMISSIONS.SOCIETY_MANAGE_ANY },
      { key: "members", label: L("Members", "सदस्य", "सदस्य"), icon: "users", href: "/admin/societies?status=VERIFIED", count: "societyMembers", permission: PERMISSIONS.SOCIETY_MANAGE_ANY },
      { key: "societyRiders", label: L("Society riders", "सोसाइटी राइडर", "सोसायटी रायडर"), icon: "bike", href: "/admin/societies?status=VERIFIED", count: "societyRiders", permission: PERMISSIONS.SOCIETY_MANAGE_ANY },
    ],
  },
  {
    key: "vouchers", label: L("Vouchers", "वाउचर", "व्हाउचर"), icon: "ticket", tone: "violet", href: "/admin/console/vouchers", count: "activeVouchers", opens: "hub",
    items: [
      { key: "vouchers", label: L("Vouchers", "वाउचर", "व्हाउचर"), icon: "ticket", href: "/admin/console/vouchers", count: "activeVouchers", permission: PERMISSIONS.VOUCHER_VIEW },
      { key: "bulkUpload", label: L("Bulk upload", "बल्क अपलोड", "एकत्र अपलोड"), icon: "upload", href: "/admin/console/vouchers#voucher-upload", permission: PERMISSIONS.VOUCHER_UPLOAD },
      { key: "redemptions", label: L("Redemptions", "रिडेम्पशन", "वापर"), icon: "receipt", href: "/admin/console/vouchers#redemptions", count: "voucherRedemptions", permission: PERMISSIONS.VOUCHER_VIEW },
    ],
  },
  {
    key: "tickets", label: L("Tickets", "टिकट", "तिकिटे"), icon: "life-buoy", tone: "violet", href: "/admin/disputes", count: "liveDisputes", urgent: true, opens: "hub",
    items: [
      { key: "open", label: L("Open", "खुले", "उघडे"), icon: "circle-alert", href: "/admin/disputes?status=OPEN", count: "openDisputes", urgent: true, permission: PERMISSIONS.DISPUTE_MANAGE },
      { key: "escalated", label: L("Escalated", "एस्केलेटेड", "एस्केलेट"), icon: "triangle-alert", href: "/admin/disputes?status=ESCALATED", count: "escalatedDisputes", urgent: true, permission: PERMISSIONS.DISPUTE_MANAGE },
      { key: "grievances", label: L("Grievances", "शिकायतें", "तक्रारी"), icon: "message-square", href: "/admin/console/grievances", count: "openGrievances", permission: PERMISSIONS.GRIEVANCE_MANAGE },
      { key: "disputes", label: L("Disputes", "विवाद", "वाद"), icon: "scale", href: "/admin/disputes", count: "liveDisputes", permission: PERMISSIONS.DISPUTE_MANAGE },
    ],
    more: [
      { key: "consent", label: L("Consent records", "सहमति रिकॉर्ड", "संमती नोंदी"), icon: "file-check", href: "/admin/consents", permission: PERMISSIONS.CONSENT_VIEW },
      { key: "policyVersions", label: L("Policy versions", "नीति संस्करण", "धोरण आवृत्त्या"), icon: "file-text", href: "/admin/policy-versions", permission: PERMISSIONS.CONSENT_VIEW },
      { key: "helpdesk", label: L("Help desk", "हेल्प डेस्क", "मदत कक्ष"), icon: "life-buoy", href: "/admin/support", permission: PERMISSIONS.SUPPORT_TICKET_MANAGE }, // batch-2026-10 WS-C
      // docs/dealer-programme (GKS-SP-001): paid support services — charges, requests, refunds. Only while that flag is on.
      { key: "supportServices", label: L("Support services", "सहायता सेवाएँ", "मदत सेवा"), icon: "headset", href: "/admin/support-services", permission: PERMISSIONS.SUPPORT_TICKET_MANAGE, feature: "paid_support_services_enabled" },
    ],
  },
  {
    // Not in the six operator menus of the brief: the catalogue tools operators already had in the old menu need one home.
    key: "catalogue", label: L("Catalogue", "कैटलॉग", "कॅटलॉग"), icon: "database", tone: "teal", href: "/admin/product-master", count: "pendingProducts", opens: "hub",
    items: [
      { key: "products", label: L("Products", "उत्पाद", "उत्पादने"), icon: "database", href: "/admin/product-master", count: "products", permission: PERMISSIONS.PMD_VIEW },
      { key: "review", label: L("Review", "समीक्षा", "पुनरावलोकन"), icon: "clipboard-check", href: "/admin/console/product-approvals", count: "pendingProducts", permission: PERMISSIONS.PRODUCT_APPROVE },
      { key: "mrp", label: L("MRP", "एमआरपी", "एमआरपी"), icon: "tag", href: "/admin/mrp", count: "mrpCorrections", permission: PERMISSIONS.PRODUCT_MRP_MANAGE },
      // docs/ux-audit-2026-11: proposed corrections to shop records and the product master.
      { key: "fixData", label: L("Fix data", "डेटा सुधारें", "डेटा दुरुस्त करा"), icon: "clipboard-check", href: "/admin/fix-data", permission: PERMISSIONS.SHOP_UPDATE_ANY },
      // batch-2026-10 WS-A: "Ref. prices" removed — F1.4.3 dropped.
      { key: "bulkUpload", label: L("Bulk upload (Excel/CSV)", "बल्क अपलोड (एक्सेल/CSV)", "एकत्र अपलोड (एक्सेल/CSV)"), short: L("Bulk upload", "बल्क अपलोड", "एकत्र अपलोड"), icon: "file-spreadsheet", href: "/admin/product-import", permission: PERMISSIONS.EXCEL_UPLOAD_ANY },
      // Owner, 21-Nov-2026: as on the admin Categories hub, Shop and Product categories are on the board and
      // Puja Samagri, Consultants and Health open from the Shop categories page (SHOP_TYPE_MODULES).
      { key: "shopCategories", label: L("Shop categories", "दुकान श्रेणियाँ", "दुकान वर्ग"), icon: "store", href: "/admin/shop-categories", permission: PERMISSIONS.CATEGORY_MANAGE },
      { key: "productCategories", label: L("Product categories", "उत्पाद श्रेणियाँ", "उत्पादन वर्ग"), icon: "list-tree", href: "/product-categories", permission: PERMISSIONS.CATALOGUE_BROWSE },
    ],
    more: [
      { key: "priceApprovals", label: L("Price approvals", "दाम मंज़ूरी", "दर मंजुरी"), icon: "badge-check", href: "/admin/console/price-approvals", permission: PERMISSIONS.PRICE_REQUEST_DECIDE_ANY },
      { key: "shopTypes", label: L("Shop types", "दुकान के प्रकार", "दुकानाचे प्रकार"), icon: "store", href: "/admin/shop-types", permission: PERMISSIONS.CATEGORY_MANAGE },
      { key: "productBrowser", label: L("Product browser", "प्रोडक्ट ब्राउज़र", "उत्पादन ब्राउझर"), icon: "search", href: "/admin/product-browser", permission: PERMISSIONS.PMD_VIEW }, // batch-2026-10 WS-D
    ],
  },
];

/**
 * Shop types that come with their own admin page (owner, 21-Nov-2026). They are kinds of shop, so they
 * open from the Shop categories page (Categories → Shop), not as separate tiles; their product categories
 * already sit in the one product category list. Each page checks access again.
 */
export const SHOP_TYPE_MODULES: readonly (BoardItem & { note: Text })[] = [
  // docs/puja-samagri-2026-11: puja master catalogue, review queue, festivals, configuration.
  {
    key: "puja", label: L("Puja Samagri", "पूजा सामग्री", "पूजा साहित्य"), icon: "sparkles", href: "/admin/puja", permission: PERMISSIONS.PRODUCT_MANAGE,
    note: L("Catalogue, review queue, festivals, settings", "कैटलॉग, समीक्षा कतार, त्योहार, सेटिंग्स", "कॅटलॉग, पुनरावलोकन रांग, सण, सेटिंग्ज"),
  },
  // docs/consult-booking-2026-11: consultant verification, bookings, categories and commission, policies, reports.
  {
    key: "consultants", label: L("Consultants", "सलाहकार", "सल्लागार"), icon: "calendar-days", href: "/admin/consult", permission: PERMISSIONS.CONSULT_MANAGE,
    note: L("Verification, bookings, categories and commission, reports", "सत्यापन, बुकिंग, श्रेणियाँ व कमीशन, रिपोर्ट", "पडताळणी, बुकिंग, वर्ग व कमिशन, अहवाल"),
  },
  // GoKesari Health (docs/health/): provider verification, drug master, lists, Prime plans, reports, access logs (metadata only).
  {
    // Opens on Specialties: every medical practitioner by Health group (owner, 21-Nov-2026; 0161).
    key: "health", label: L("Health", "स्वास्थ्य", "आरोग्य"), icon: "shield-check", href: "/admin/health?tab=specialties", permission: PERMISSIONS.HEALTH_MANAGE,
    note: L("All doctor specialties by group, verification, medicine lists, Prime, reports", "समूह अनुसार सभी डॉक्टर विशेषज्ञता, सत्यापन, दवा सूची, प्राइम, रिपोर्ट", "गटानुसार सर्व डॉक्टर विशेषज्ञता, पडताळणी, औषध यादी, प्राइम, अहवाल"),
  },
];

export const MENUS: Readonly<Record<BoardRole, readonly BoardMenu[]>> = {
  customer: CUSTOMER_MENUS,
  shop: SHOP_MENUS,
  admin: ADMIN_MENUS,
  operator: OPERATOR_MENUS,
};

export const DO_NOW: Readonly<Record<Exclude<BoardRole, "customer">, readonly BoardItem[]>> = {
  shop: SHOP_DO_NOW,
  admin: ADMIN_DO_NOW,
  operator: OPERATOR_DO_NOW,
};

/** The menu page of a hub tile: /shop/menu/{key} or /admin/menu/{key}. */
export function hubHref(role: BoardRole, key: string): string | null {
  if (role === "shop") return `/shop/menu/${key}`;
  if (role === "admin" || role === "operator") return `/admin/menu/${key}`;
  return null;
}

/** The board a role works from — its home screen. */
export function boardRoleFor(role: UserRole | string | null | undefined): BoardRole {
  if (role === "SHOP_OWNER") return "shop";
  if (role === "ADMIN") return "admin";
  if (role === "OPERATOR") return "operator";
  return "customer";
}

/** Home screen (board) of each role. */
export const BOARD_HOME: Readonly<Record<BoardRole, string>> = {
  customer: "/",
  shop: "/shop",
  admin: "/admin",
  operator: "/admin",
};

/* --------------------------------------------------------------- functions */

/** May this role see this entry? No permission listed means everyone may. */
export function isPermitted(entry: Pick<BoardItem, "permission">, role: UserRole): boolean {
  if (!entry.permission) return true;
  const needed: readonly Permission[] = typeof entry.permission === "string" ? [entry.permission] : entry.permission;
  return needed.some((p) => can(role, p));
}

/**
 * Fills `{placeholders}` in a link. Returns the fallback when a value is
 * missing or empty, and null when there is no fallback either (the entry is
 * then hidden). Values are URL-encoded so a slug or number cannot change the
 * path.
 */
export function resolveHref(href: string, params: LinkParams, fallbackHref?: string): string | null {
  let missing = false;
  const resolved = href.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name as Exclude<keyof LinkParams, "features">];
    if (!value) {
      missing = true;
      return "";
    }
    return encodeURIComponent(value);
  });
  if (!missing) return resolved;
  return fallbackHref ?? null;
}

/** A menu or item ready to render: permitted, with its link resolved. */
export type Resolved<T extends BoardItem> = Omit<T, "href"> & { href: string };
export type ResolvedMenu = Resolved<Omit<BoardMenu, "items" | "more">> & { items: Resolved<BoardItem>[]; more: Resolved<BoardItem>[] };

/**
 * The menus a role sees: entries it is not permitted to open are dropped, as
 * are entries whose link cannot be resolved. A tile with no entries left is
 * dropped too.
 *
 * A hub tile opens its menu page when `board` is given (the hub lists only
 * what the role may open). A page tile links to its own page only when that
 * page is one of its permitted submenus, or none of its entries needs a
 * permission — so it is never a way round a hidden entry; otherwise it opens
 * its first remaining submenu.
 */
export function visibleMenus(menus: readonly BoardMenu[], role: UserRole, params: LinkParams = {}, board?: BoardRole): ResolvedMenu[] {
  const out: ResolvedMenu[] = [];
  for (const menu of menus) {
    if (menu.permission && !isPermitted(menu, role)) continue;
    if (menu.feature && !params.features?.includes(menu.feature)) continue;
    const items = visibleItems(menu.items, role, params);
    const more = visibleItems(menu.more ?? [], role, params);
    if (items.length === 0 && more.length === 0) continue;
    const hub = menu.opens === "hub" && board ? hubHref(board, menu.key) : null;
    const ownHref = resolveHref(menu.href, params, menu.fallbackHref);
    const page = (href: string) => href.split(/[?#]/)[0];
    // A tile none of whose entries needs a permission (e.g. the customer's Profile) keeps its own page.
    const open = [...menu.items, ...(menu.more ?? [])].every((item) => !item.permission);
    const reachable = ownHref != null && (open || [...items, ...more].some((item) => page(item.href) === page(ownHref)));
    const href = hub ?? (reachable ? ownHref : (items[0] ?? more[0]).href);
    const { more: _more, ...rest } = menu;
    void _more;
    out.push({ ...rest, href, items, more });
  }
  return out;
}

/** Permitted, resolvable items (a "Do now" strip or one tile's submenus). */
export function visibleItems(items: readonly BoardItem[], role: UserRole, params: LinkParams = {}): Resolved<BoardItem>[] {
  return items.flatMap((item) => {
    if (!isPermitted(item, role)) return [];
    if (item.feature && !params.features?.includes(item.feature)) return [];
    const href = resolveHref(item.href, params, item.fallbackHref);
    return href ? [{ ...item, href }] : [];
  });
}

/** Every link written in the definitions, placeholders and fallbacks included (for the route test). */
export function allDefinedHrefs(): string[] {
  const items: BoardItem[] = [
    ...Object.values(MENUS).flatMap((menus) => menus.flatMap((m) => [m, ...m.items, ...(m.more ?? [])])),
    ...Object.values(DO_NOW).flat(),
    ...SHOP_TYPE_MODULES,
  ];
  return [
    ...items.flatMap((i) => [i.href, ...(i.fallbackHref ? [i.fallbackHref] : [])]),
    ...CUSTOMER_CATEGORIES.map((c) => c.href),
  ];
}
