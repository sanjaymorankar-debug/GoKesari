/**
 * GoKesari Seller Central — how the shop owner's sixteen menus
 * (SHOP_MENUS in src/lib/board/menus.ts, still the single source of every
 * link, label, icon, badge and permission) are grouped in the seller
 * portal's sidebar and on its home page.
 *
 * Grouped the way sellers think about their business (the model Amazon
 * Seller Central uses: Orders, Catalogue, Payments, Growth, Account), so a
 * function is found by the job it does rather than by scanning sixteen tiles.
 *
 * Pure data: no server or database imports, so unit tests can check that
 * every shop menu sits in exactly one group.
 */
import { L, type Text } from "@/lib/board/i18n";
import type { ResolvedMenu } from "@/lib/board/menus";

export interface SellerNavGroup {
  key: string;
  label: Text;
  /** Keys into SHOP_MENUS, in the order they show. */
  menus: readonly string[];
}

export const SELLER_NAV_GROUPS: readonly SellerNavGroup[] = [
  { key: "orders", label: L("Orders", "ऑर्डर", "ऑर्डर"), menus: ["orders", "returns", "disputes", "delivery"] },
  { key: "catalogue", label: L("Catalogue", "कैटलॉग", "कॅटलॉग"), menus: ["inventory", "prices", "photos", "productCategories"] },
  { key: "payments", label: L("Payments", "भुगतान", "पेमेंट"), menus: ["finance", "wallet", "payout"] },
  { key: "growth", label: L("Growth", "बढ़त", "वाढ"), menus: ["marketing", "offers", "analytics"] },
  { key: "account", label: L("Account", "खाता", "खाते"), menus: ["myShop", "legal"] },
];

export interface ResolvedSellerGroup {
  key: string;
  label: Text;
  menus: ResolvedMenu[];
}

/** The groups with the menus this user may see; a group left empty is dropped. */
export function groupSellerMenus(menus: readonly ResolvedMenu[]): ResolvedSellerGroup[] {
  const byKey = new Map(menus.map((m) => [m.key, m]));
  return SELLER_NAV_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    menus: g.menus.map((k) => byKey.get(k)).filter((m): m is ResolvedMenu => m !== undefined),
  })).filter((g) => g.menus.length > 0);
}

/** Seller Central wording, in the three board languages. */
export const SELLER_TEXT = {
  sellerCentral: L("Seller Central", "सेलर सेंट्रल", "सेलर सेंट्रल"),
  home: L("Home", "होम", "होम"),
  openMenu: L("Open menu", "मेनू खोलें", "मेनू उघडा"),
  closeMenu: L("Close menu", "मेनू बंद करें", "मेनू बंद करा"),
  sellerMenu: L("Seller menu", "सेलर मेनू", "सेलर मेनू"),
  findTool: L("Find a tool…", "टूल खोजें…", "साधन शोधा…"),
  findToolLabel: L("Find a Seller Central tool", "सेलर सेंट्रल टूल खोजें", "सेलर सेंट्रल साधन शोधा"),
  noToolFound: L("No tool matches", "कोई टूल नहीं मिला", "कोणतेही साधन सापडले नाही"),
  visitStore: L("View my store", "मेरी दुकान देखें", "माझे दुकान पहा"),
  switchShop: L("Switch shop", "दुकान बदलें", "दुकान बदला"),
  yourShops: L("Your shops", "आपकी दुकानें", "तुमची दुकाने"),
  shopOnGoKesari: L("Shop on GoKesari", "GoKesari पर खरीदें", "GoKesari वर खरेदी करा"),
  help: L("Seller help", "सेलर सहायता", "सेलर मदत"),
  sellerTerms: L("Seller terms", "विक्रेता शर्तें", "विक्रेता अटी"),
  // Shop status pill
  live: L("Live", "चालू", "चालू"),
  pending: L("Pending approval", "मंज़ूरी बाकी", "मंजुरी बाकी"),
  paymentDue: L("Payment pending", "भुगतान बाकी", "पेमेंट बाकी"),
  suspended: L("Suspended", "निलंबित", "निलंबित"),
  rejected: L("Rejected", "अस्वीकृत", "नाकारले"),
  inactive: L("Inactive", "निष्क्रिय", "निष्क्रिय"),
  // Home page
  greeting: L("Welcome back", "फिर से स्वागत है", "पुन्हा स्वागत"),
  actionRequired: L("Action required", "ज़रूरी काम", "आवश्यक कृती"),
  allCaughtUp: L("All caught up — nothing needs your attention.", "सब ठीक है — कुछ बाकी नहीं।", "सर्व ठीक — काहीही बाकी नाही."),
  todaysOrders: L("Orders to work on", "काम वाले ऑर्डर", "कामाच्या ऑर्डर"),
  newOrders: L("New", "नए", "नवीन"),
  packing: L("Packing", "पैकिंग", "पॅकिंग"),
  ready: L("Ready", "तैयार", "तयार"),
  out: L("Out for delivery", "रास्ते में", "रवाना"),
  viewAll: L("View all", "सभी देखें", "सर्व पहा"),
  attention: L("Needs a look", "ध्यान दें", "लक्ष द्या"),
  walletBalance: L("Shop wallet", "दुकान वॉलेट", "दुकान वॉलेट"),
  lowStock: L("Low stock", "कम स्टॉक", "कमी साठा"),
  needsStock: L("Needs stock", "स्टॉक भरना है", "साठा भरायचा आहे"),
  returnRequests: L("Return requests", "वापसी अनुरोध", "परतावा विनंत्या"),
  openDisputes: L("Open disputes", "खुले विवाद", "उघडे वाद"),
  priceRequests: L("Price requests", "दाम अनुरोध", "दर विनंत्या"),
  performance: L("Performance — last 30 days", "प्रदर्शन — पिछले 30 दिन", "कामगिरी — मागील 30 दिवस"),
  sales: L("Sales", "बिक्री", "विक्री"),
  ordersPlaced: L("Orders", "ऑर्डर", "ऑर्डर"),
  delivered: L("Delivered", "डिलीवर", "पोहोचले"),
  fillRate: L("Fill rate", "पूर्ति दर", "पूर्तता दर"),
  onTime: L("On time", "समय पर", "वेळेवर"),
  cancelled: L("Cancelled", "रद्द", "रद्द"),
  repeatCustomers: L("Repeat customers", "दोबारा ग्राहक", "पुन्हा येणारे ग्राहक"),
  fullAnalytics: L("Full analytics", "पूरा विश्लेषण", "संपूर्ण विश्लेषण"),
  accountHealth: L("Account health", "खाते की सेहत", "खात्याचे आरोग्य"),
  shopVerified: L("Shop verification", "दुकान सत्यापन", "दुकान पडताळणी"),
  bankVerified: L("Payout bank", "पेआउट बैंक", "पेआउट बँक"),
  legalDocs: L("Legal documents", "कानूनी दस्तावेज़", "कायदेशीर कागदपत्रे"),
  ok: L("Good", "ठीक", "ठीक"),
  needsAction: L("Needs action", "काम बाकी", "कृती आवश्यक"),
  // Home (docs/seller-dashboard-2026-12)
  snapshot: L("Today at a glance", "आज एक नज़र में", "आज एका नजरेत"),
  toPack: L("To pack", "पैक करने हैं", "पॅक करायच्या"),
  salesToday: L("Sales today", "आज की बिक्री", "आजची विक्री"),
  nOrders: L("{n} orders", "{n} ऑर्डर", "{n} ऑर्डर"),
  oneOrder: L("1 order", "1 ऑर्डर", "1 ऑर्डर"),
  acceptNow: L("Accept now", "अभी स्वीकारें", "आता स्वीकारा"),
  outForDelivery: L("{n} out for delivery", "{n} रास्ते में", "{n} रवाना"),
  cannotSell: L("Not on sale", "बिक्री में नहीं", "विक्रीत नाही"),
  cannotSellNote: L("need price or stock", "कीमत या स्टॉक चाहिए", "किंमत किंवा साठा हवा"),
  allOnSale: L("every product is ready", "सभी उत्पाद तैयार", "सर्व उत्पादने तयार"),
  seeStatement: L("See statement", "हिसाब देखें", "हिशेब पहा"),
  needsPrice: L("Products without a price", "बिना कीमत वाले उत्पाद", "किंमत नसलेली उत्पादने"),
  needsStockTask: L("Products without stock", "बिना स्टॉक वाले उत्पाद", "साठा नसलेली उत्पादने"),
  lowStockTask: L("Products running low", "कम हो रहे उत्पाद", "साठा कमी होत असलेली उत्पादने"),
  photosPending: L("Photos waiting for approval", "मंज़ूरी के इंतज़ार में फ़ोटो", "मंजुरीच्या प्रतीक्षेतील फोटो"),
  fix: L("Fix", "ठीक करें", "दुरुस्त करा"),
  open: L("Open", "खोलें", "उघडा"),
  quickActions: L("Quick actions", "तुरंत काम", "झटपट कामे"),
  addProduct: L("Add product", "उत्पाद जोड़ें", "उत्पादन जोडा"),
  priceStock: L("Price & stock", "कीमत और स्टॉक", "किंमत आणि साठा"),
  addPhotos: L("Add photos", "फ़ोटो जोड़ें", "फोटो जोडा"),
  makeOffer: L("Make an offer", "ऑफ़र बनाएँ", "ऑफर तयार करा"),
  sales7: L("Sales, last 7 days", "बिक्री, पिछले 7 दिन", "विक्री, मागील 7 दिवस"),
  vsBefore: L("{p} vs the 7 days before", "उससे पहले के 7 दिनों से {p}", "त्याआधीच्या 7 दिवसांपेक्षा {p}"),
  noSales7: L("No sales in these 7 days yet. Offers and sharing your shop bring customers.", "इन 7 दिनों में अभी बिक्री नहीं। ऑफ़र दें और दुकान शेयर करें।", "या 7 दिवसांत अजून विक्री नाही. ऑफर द्या आणि दुकान शेअर करा."),
  today: L("Today", "आज", "आज"),
  day: L("Day", "दिन", "दिवस"),
  allTools: L("All seller tools", "सभी सेलर टूल", "सर्व सेलर साधने"),
} as const satisfies Record<string, Text>;

/** Status pill text and colours for the shop's current status; `feeDue`: its registration fee is still unpaid. */
export function shopStatusPill(status: string, feeDue = false): { label: Text; className: string } {
  switch (status) {
    case "APPROVED":
      return { label: SELLER_TEXT.live, className: "bg-leaf-100 text-leaf-700" };
    case "PENDING_APPROVAL":
      return { label: feeDue ? SELLER_TEXT.paymentDue : SELLER_TEXT.pending, className: "bg-amber-100 text-amber-800" };
    case "SUSPENDED":
      return { label: SELLER_TEXT.suspended, className: "bg-red-100 text-red-800" };
    case "REJECTED":
      return { label: SELLER_TEXT.rejected, className: "bg-red-100 text-red-800" };
    default:
      return { label: SELLER_TEXT.inactive, className: "bg-slate-100 text-slate-700" };
  }
}
