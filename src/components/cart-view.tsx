"use client";

import Link from "next/link";
import { PICKUP_ASAP, pickupSlotGroups } from "@/lib/pickup-slots";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import {
  Alert,
  Badge,
  Button,
  Card,
  ClassificationBadge,
  EmptyState,
  Field,
  LinkButton,
  Money,
  inputClass,
} from "@/components/ui";
import { EmptyIllustration } from "@/components/empty-illustrations";
import { SafeImage } from "@/components/safe-image";
import { errorText } from "@/lib/board/error-text";
import { L, tr, type Lang, type Text } from "@/lib/board/i18n";
import { payButtonLabel } from "@/lib/checkout-payment";
import { HOME } from "@/lib/home-i18n";
import { formatQuantity } from "@/lib/money";
import { looseLabel, quantityToMilli, stepCartQuantity } from "@/lib/stock-quantity";
import { deliveryHoursSummary, formatShopTime, isDeliveryOpenNow, isShopOpenNow, nextDeliveryAt, nextOpeningAt } from "@/lib/shop-hours";
import type { CartSummary } from "@/server/services/cart";
import type { CartFees, CartIssue, ShopCartCheck } from "@/server/services/cart-validation";
import { ConfirmButton } from "@/components/confirm-button";
import { CheckoutOtpStep, isCheckoutStepUp, type CheckoutStepUpDetails } from "@/components/checkout-otp-step";
import { useLoginSheet } from "@/components/onboarding-v2/login-sheet-context";

type DeliveryWindowKey = "EXPRESS_30" | "STANDARD_60" | "SCHEDULED";

interface Feasibility {
  EXPRESS_30: boolean;
  STANDARD_60: boolean;
  SCHEDULED: boolean;
  /** F5: windows whose current slot is full (slot capacity on). */
  full?: Partial<Record<DeliveryWindowKey, boolean>>;
}

/** GS-027: a delivery time the customer can choose for a scheduled delivery. */
interface SlotOption {
  key: string;
  date: string;
  start: string;
  end: string;
  label: string;
  remaining: number | null;
}

const WINDOW_LABEL: Record<DeliveryWindowKey, Text> = {
  EXPRESS_30: L("Express (30 min)", "एक्सप्रेस (30 मिनट)", "एक्सप्रेस (30 मिनिटे)"),
  STANDARD_60: L("Standard (60 min)", "सामान्य (60 मिनट)", "साधारण (60 मिनिटे)"),
  SCHEDULED: L("Scheduled", "तय समय पर", "ठरलेल्या वेळी"),
};

/** Module 6 (docs/hindi-marathi-2026-11): the cart and checkout wording. */
const T = {
  changeAddress: L("Change address", "पता बदलें", "पत्ता बदला"),
  removeTheseItems: L("Remove these items", "ये चीज़ें हटाएँ", "या वस्तू काढा"),
  removeUnavailable: L("Remove unavailable items", "न मिलने वाली चीज़ें हटाएँ", "उपलब्ध नसलेल्या वस्तू काढा"),
  addItems: L("Add items", "चीज़ें जोड़ें", "वस्तू जोडा"),
  perUnit: L("per unit", "प्रति यूनिट", "प्रति युनिट"),
  decrease: L("Decrease {name}", "{name} कम करें", "{name} कमी करा"),
  increase: L("Increase {name}", "{name} बढ़ाएँ", "{name} वाढवा"),
  subtotal: L("Subtotal", "उप-योग", "उप-एकूण"),
  delivery: L("Delivery", "डिलीवरी", "डिलिव्हरी"),
  platformFee: L("Platform fee", "प्लेटफ़ॉर्म शुल्क", "प्लॅटफॉर्म शुल्क"),
  taxes: L("Taxes", "टैक्स", "कर"),
  free: L("Free", "मुफ़्त", "मोफत"),
  deliveryPending: L("Set by your address", "पते के अनुसार तय होगा", "पत्त्यानुसार ठरेल"),
  ownDeliveryRefundNote: L(
    "If the shop delivers your order itself, these delivery charges are refunded to you (only the delivery charges you paid).",
    "अगर दुकान खुद आपका ऑर्डर पहुँचाती है, तो यह डिलीवरी शुल्क आपको लौटा दिया जाएगा (केवल आपके द्वारा दिया गया डिलीवरी शुल्क)।",
    "दुकानाने स्वतः तुमची ऑर्डर पोहोचवली तर हे डिलिव्हरी शुल्क तुम्हाला परत केले जाईल (फक्त तुम्ही दिलेले डिलिव्हरी शुल्क).",
  ),
  actualCostNote: L(
    "Delivery is priced by distance to your address. On orders of ₹200 or more the shop pays part of it.",
    "डिलीवरी शुल्क आपके पते की दूरी से तय होता है। ₹200 या उससे बड़े ऑर्डर पर दुकान इसका कुछ हिस्सा देती है।",
    "डिलिव्हरी शुल्क तुमच्या पत्त्याच्या अंतरावरून ठरते. ₹200 किंवा त्याहून मोठ्या ऑर्डरवर दुकान त्याचा काही भाग देते.",
  ),
  deliveryTime: L("Delivery time", "डिलीवरी का समय", "डिलिव्हरीची वेळ"),
  deliveryClosedBook: L(
    "{shop} is not delivering right now (delivery {hours}, next {next}). You can still order: choose a delivery day and time below, and the shop will get your order on that day.",
    "{shop} अभी डिलीवरी नहीं कर रही (डिलीवरी {hours}, अगली {next})। फिर भी ऑर्डर कर सकते हैं: नीचे डिलीवरी का दिन और समय चुनें, दुकान को उसी दिन आपका ऑर्डर मिलेगा।",
    "{shop} आत्ता डिलिव्हरी करत नाही (डिलिव्हरी {hours}, पुढची {next}). तरीही ऑर्डर करता येतो: खाली डिलिव्हरीचा दिवस आणि वेळ निवडा, दुकानाला त्या दिवशी तुमची ऑर्डर मिळेल.",
  ),
  full: L("Full", "भर गया", "भरले"),
  orderSummary: L("Order summary", "ऑर्डर सारांश", "ऑर्डर सारांश"),
  coupon: L("Coupon", "कूपन", "कूपन"),
  grandTotal: L("Grand total", "कुल योग", "एकूण रक्कम"),
  couponCode: L("Coupon code", "कूपन कोड", "कूपन कोड"),
  remove: L("Remove", "हटाएँ", "काढा"),
  apply: L("Apply", "लगाएँ", "लावा"),
  walletBalance: L("Wallet balance", "वॉलेट बैलेंस", "वॉलेट शिल्लक"),
  noAddress: L("No saved delivery address.", "कोई डिलीवरी पता सहेजा नहीं है।", "डिलिव्हरीचा पत्ता जतन केलेला नाही."),
  addOne: L("Add one", "एक जोड़ें", "एक जोडा"),
  beforeCheckout: L("before checking out.", "ऑर्डर करने से पहले।", "ऑर्डर देण्यापूर्वी."),
  deliverTo: L("Deliver to", "डिलीवरी का पता", "डिलिव्हरीचा पत्ता"),
  orderingFor: L("Ordering for", "किसके लिए ऑर्डर", "कोणासाठी ऑर्डर"),
  myself: L("Myself (personal order)", "खुद के लिए (निजी ऑर्डर)", "स्वतःसाठी (वैयक्तिक ऑर्डर)"),
  businessOrder: L("(business order)", "(व्यापार ऑर्डर)", "(व्यवसाय ऑर्डर)"),
  businessSeparate: L(
    "Business orders are kept separate from your personal orders.",
    "व्यापार ऑर्डर आपके निजी ऑर्डर से अलग रखे जाते हैं।",
    "व्यवसाय ऑर्डर तुमच्या वैयक्तिक ऑर्डरपासून वेगळ्या ठेवल्या जातात.",
  ),
  payWith: L("Pay with", "भुगतान का तरीका", "पेमेंटची पद्धत"),
  wallet: L("Wallet", "वॉलेट", "वॉलेट"),
  cod: L("Cash on delivery", "कैश ऑन डिलीवरी", "कॅश ऑन डिलिव्हरी"),
  /** Owner 02-Dec-2026: a pickup-only cart pays cash at the shop's counter, so it is not "on delivery". */
  codAtShop: L("Pay cash at the shop", "दुकान पर नकद भुगतान करें", "दुकानात रोख पैसे द्या"),
  payOnline: L("Pay online (UPI / card / netbanking)", "ऑनलाइन भुगतान (UPI / कार्ड / नेटबैंकिंग)", "ऑनलाइन पेमेंट (UPI / कार्ड / नेटबँकिंग)"),
  businessWallet: L("Business orders are paid from the wallet.", "व्यापार ऑर्डर का भुगतान वॉलेट से होता है।", "व्यवसाय ऑर्डरचे पेमेंट वॉलेटमधून होते."),
  chooseAddressCod: L(
    "Choose a delivery address for cash on delivery.",
    "कैश ऑन डिलीवरी के लिए डिलीवरी का पता चुनें।",
    "कॅश ऑन डिलिव्हरीसाठी डिलिव्हरीचा पत्ता निवडा.",
  ),
  codPickup: L(
    "I will pick up the order from the shop (no delivery address)",
    "मैं दुकान से ऑर्डर ले लूँगा (डिलीवरी का पता नहीं)",
    "मी दुकानातून ऑर्डर घेईन (डिलिव्हरीचा पत्ता नाही)",
  ),
  codNeedsAddressOrPickup: L(
    "For cash on delivery, choose a delivery address or tick that you will pick up from the shop.",
    "कैश ऑन डिलीवरी के लिए डिलीवरी का पता चुनें या दुकान से लेने का विकल्प चुनें।",
    "कॅश ऑन डिलिव्हरीसाठी डिलिव्हरीचा पत्ता निवडा किंवा दुकानातून घेण्याचा पर्याय निवडा.",
  ),
  noteForShop: L("Note for the shop (optional)", "दुकान के लिए संदेश (वैकल्पिक)", "दुकानासाठी सूचना (ऐच्छिक)"),
  notePlaceholder: L(
    "e.g. ring the bell twice, leave at the gate",
    "जैसे: घंटी दो बार बजाएँ, गेट पर छोड़ दें",
    "उदा. बेल दोनदा वाजवा, गेटवर ठेवा",
  ),
  someUnavailable: L(
    "Some items cannot be ordered online and will not be charged.",
    "कुछ चीज़ें ऑनलाइन ऑर्डर नहीं हो सकतीं; उनका पैसा नहीं लिया जाएगा।",
    "काही वस्तू ऑनलाइन ऑर्डर करता येत नाहीत; त्यांचे पैसे घेतले जाणार नाहीत.",
  ),
  insufficient: L("Insufficient wallet balance", "वॉलेट में पर्याप्त बैलेंस नहीं", "वॉलेटमध्ये पुरेशी शिल्लक नाही"),
  addAtLeast: L("Add at least", "कम से कम", "किमान"),
  toPlace: L("to place this order.", "जोड़ें, तभी यह ऑर्डर होगा।", "भरा, तरच ही ऑर्डर होईल."),
  openOrderTitle: L("You already have an open order", "आपका एक ऑर्डर पहले से चालू है", "तुमची एक ऑर्डर आधीच सुरू आहे"),
  yesCancel: L("Yes, cancel it", "हाँ, रद्द करें", "हो, रद्द करा"),
  keepOrder: L("Keep order", "ऑर्डर रखें", "ऑर्डर ठेवा"),
  cancelling: L("Cancelling…", "रद्द हो रहा है…", "रद्द होत आहे…"),
  cancelThis: L("Cancel this order", "यह ऑर्डर रद्द करें", "ही ऑर्डर रद्द करा"),
  beingPrepared: L(
    "Being prepared — contact the shop to cancel it.",
    "तैयार हो रहा है — रद्द करने के लिए दुकान से संपर्क करें।",
    "तयार होत आहे — रद्द करण्यासाठी दुकानाशी संपर्क करा.",
  ),
  onItsWay: L(
    "Already on its way: cancelling refunds the goods, not the delivery fee.",
    "ऑर्डर रास्ते में है: रद्द करने पर सामान का पैसा लौटेगा, डिलीवरी शुल्क नहीं।",
    "ऑर्डर वाटेत आहे: रद्द केल्यास वस्तूंचे पैसे परत मिळतील, डिलिव्हरी शुल्क नाही.",
  ),
  ignoreContinue: L("Ignore and continue", "अनदेखा कर आगे बढ़ें", "दुर्लक्ष करून पुढे जा"),
  goBack: L("Go back", "वापस जाएँ", "मागे जा"),
  opens: L("opens", "खुलेगी", "उघडेल"),
  closedNow: L(
    "might be closed now. Your order may be processed once the shop opens. The shop is alerted immediately and again when it opens. Do you want to continue?",
    "अभी बंद हो सकती है। दुकान खुलने पर आपका ऑर्डर आगे बढ़ेगा। दुकान को अभी और खुलने पर फिर सूचना दी जाएगी। क्या आप आगे बढ़ना चाहते हैं?",
    "सध्या बंद असू शकते. दुकान उघडल्यावर तुमची ऑर्डर पुढे जाईल. दुकानाला आत्ता आणि उघडल्यावर पुन्हा सूचना दिली जाईल. तुम्हाला पुढे जायचे आहे का?",
  ),
  yesContinue: L("Yes, continue", "हाँ, आगे बढ़ें", "हो, पुढे जा"),
  noGoBack: L("No, go back", "नहीं, वापस जाएँ", "नाही, मागे जा"),
  addMobileFirst: L(
    "Add your mobile number before ordering — the delivery partner needs it to reach you.",
    "ऑर्डर से पहले अपना मोबाइल नंबर जोड़ें — डिलीवरी पार्टनर को आपसे संपर्क करना होता है।",
    "ऑर्डर देण्यापूर्वी तुमचा मोबाइल नंबर जोडा — डिलिव्हरी पार्टनरला तुमच्याशी संपर्क करावा लागतो.",
  ),
  addMobile: L("Add mobile number", "मोबाइल नंबर जोड़ें", "मोबाइल नंबर जोडा"),
  addAddressFirst: L("Add a delivery address before ordering.", "ऑर्डर से पहले डिलीवरी का पता जोड़ें।", "ऑर्डर देण्यापूर्वी डिलिव्हरीचा पत्ता जोडा."),
  addAddress: L("Add address", "पता जोड़ें", "पत्ता जोडा"),
  chooseTimeTitle: L(
    "Choose a delivery time for your scheduled delivery",
    "तय डिलीवरी के लिए समय चुनें",
    "ठरलेल्या डिलिव्हरीसाठी वेळ निवडा",
  ),
  addMoneyWallet: L("Add money to wallet", "वॉलेट में पैसे जोड़ें", "वॉलेटमध्ये पैसे भरा"),
  walletShort: L(
    "Wallet balance is short by {amount} for this order.",
    "इस ऑर्डर के लिए वॉलेट में {amount} कम हैं।",
    "या ऑर्डरसाठी वॉलेटमध्ये {amount} कमी आहेत.",
  ),
  continueShopping: L("Continue shopping", "खरीदारी जारी रखें", "खरेदी सुरू ठेवा"),
  noSlots: L(
    "No delivery times are left in the coming days — choose another delivery option.",
    "आने वाले दिनों में डिलीवरी का कोई समय खाली नहीं है — दूसरा डिलीवरी विकल्प चुनें।",
    "पुढील दिवसांत डिलिव्हरीची वेळ उपलब्ध नाही — दुसरा डिलिव्हरी पर्याय निवडा.",
  ),
  chooseDay: L("Choose a day", "दिन चुनें", "दिवस निवडा"),
  chooseTime: L("Choose a time", "समय चुनें", "वेळ निवडा"),
  left: L("left", "बाकी", "शिल्लक"),
  pickTime: L("Pick a delivery time to place the order.", "ऑर्डर के लिए डिलीवरी का समय चुनें।", "ऑर्डरसाठी डिलिव्हरीची वेळ निवडा."),
  orderCancelled: L(
    "Order {n} cancelled. Any refund goes to your wallet.",
    "ऑर्डर {n} रद्द हो गया। रिफंड आपके वॉलेट में जाएगा।",
    "ऑर्डर {n} रद्द झाली. परतावा तुमच्या वॉलेटमध्ये जाईल.",
  ),
  placing: L("Placing order…", "ऑर्डर हो रहा है…", "ऑर्डर देत आहे…"),
  // docs/shop-order-choice-2026-12 (flag shop_order_choice_enabled)
  whenTitle: L("When do you want it?", "आपको कब चाहिए?", "तुम्हाला केव्हा हवे?"),
  now: L("Now", "अभी", "आता"),
  nowSub: L("Delivered within 1 hour", "1 घंटे के अंदर डिलीवरी", "1 तासाच्या आत डिलिव्हरी"),
  schedule: L("Schedule", "समय तय करें", "वेळ ठरवा"),
  scheduleSub: L("Pick up or delivery, at a time you choose", "पिकअप या डिलीवरी, आपके चुने समय पर", "पिकअप किंवा डिलिव्हरी, तुम्ही निवडलेल्या वेळी"),
  nowNote: L(
    "The shop delivers within 1 hour of accepting your order.",
    "ऑर्डर स्वीकार होने के 1 घंटे के अंदर दुकान डिलीवरी करती है।",
    "ऑर्डर स्वीकारल्यानंतर 1 तासाच्या आत दुकान डिलिव्हरी करते.",
  ),
  nowUnavailable: L(
    "Delivery within 1 hour isn't available right now. Schedule it for later, or pick it up.",
    "अभी 1 घंटे में डिलीवरी उपलब्ध नहीं है। बाद का समय चुनें या पिकअप करें।",
    "आता 1 तासात डिलिव्हरी उपलब्ध नाही. नंतरची वेळ निवडा किंवा पिकअप करा.",
  ),
  nextDeliveryFrom: L("Delivery starts at {time}.", "डिलीवरी {time} से शुरू होगी।", "डिलिव्हरी {time} पासून सुरू होईल."),
  howTitle: L("How do you want to get it?", "आप इसे कैसे लेंगे?", "तुम्ही ते कसे घ्याल?"),
  shopDelivers: L("Shop delivers", "दुकान डिलीवर करे", "दुकान डिलिव्हर करेल"),
  shopDeliversSub: L("To your address, at your time", "आपके पते पर, आपके समय पर", "तुमच्या पत्त्यावर, तुमच्या वेळी"),
  selfPickup: L("I'll pick up", "मैं खुद लूँगा", "मी स्वतः घेईन"),
  selfPickupSub: L("From the shop, no delivery charge", "दुकान से, कोई डिलीवरी शुल्क नहीं", "दुकानातून, डिलिव्हरी शुल्क नाही"),
  noBookedDelivery: L(
    "This shop doesn't take booked deliveries — pick it up instead.",
    "यह दुकान तय समय की डिलीवरी नहीं लेती — पिकअप चुनें।",
    "हे दुकान ठरलेल्या वेळी डिलिव्हरी घेत नाही — पिकअप निवडा.",
  ),
  deliveryTimeFor: L("Delivery time — {shop}", "डिलीवरी का समय — {shop}", "डिलिव्हरीची वेळ — {shop}"),
  pickupNoCharge: L("Pickup — no delivery charge", "पिकअप — कोई डिलीवरी शुल्क नहीं", "पिकअप — डिलिव्हरी शुल्क नाही"),
  pickupPayHint: L(
    "Pick-up orders are paid online or in cash at the shop.",
    "पिकअप ऑर्डर का भुगतान ऑनलाइन या दुकान पर नकद होता है।",
    "पिकअप ऑर्डरचे पैसे ऑनलाइन किंवा दुकानात रोख दिले जातात.",
  ),
} as const;

/** The pay button's words (lib/checkout-payment.ts) in each language. */
const PAY_LABEL: Record<"WALLET" | "COD" | "COD_PICKUP" | "ONLINE", Text> = {
  WALLET: L("Pay from wallet", "वॉलेट से भुगतान करें", "वॉलेटमधून पैसे द्या"),
  COD: L("Place order — pay cash on delivery", "ऑर्डर करें — डिलीवरी पर नकद दें", "ऑर्डर द्या — डिलिव्हरीवेळी रोख द्या"),
  /** D-182: cash paid at the shop's counter for a pickup order. */
  COD_PICKUP: L("Place order — pay cash at the shop", "ऑर्डर करें — दुकान पर नकद दें", "ऑर्डर द्या — दुकानात रोख द्या"),
  ONLINE: L("Pay online", "ऑनलाइन भुगतान करें", "ऑनलाइन पेमेंट करा"),
};

/** C3: an open order shown before paying for a new one (rule openOrderCheck). */
export interface OpenOrderNotice {
  id: string;
  orderNumber: string;
  shopName: string;
  orderType: "PERSONAL" | "B2B";
  status: string;
  statusLabel: string;
  totalPaise: number;
  customerMayCancel: boolean;
}

export interface CheckoutAddress {
  id: string;
  label: string | null;
  line1: string;
  area: string | null;
  city: string;
  pincode: string;
  isDefault: boolean;
}

/**
 * Cart and checkout (§17, §22, §23).
 *
 * The checkout request id is generated once per mount, so a double-click or a
 * retry after a network blip reuses the same id and cannot place two orders.
 */
export function CartView({
  cart: pageCart,
  walletBalancePaise,
  addresses,
  buyerShops = [],
  initialChecks = [],
  preferredAddressId = null,
  codUnavailableReason = null,
  hasMobile = true,
  couponsEnabled = false,
  openOrders = [],
  onlinePaymentsEnabled = false,
  lang = "en",
  onboardingV2 = null,
  explicitPayment = false,
  orderChoice = false,
  ux = null,
  pickupShops = {},
}: {
  /** docs/ux-audit-2026-11: the switches of rule uxAudit2026 the cart reads (null = all off). */
  ux?: { hideInternalLabels: boolean; checkoutPayments: boolean } | null;
  /** docs/ux-audit-2026-11 (A3): each pickup-only shop's address and map link, for the pickup panel. */
  pickupShops?: Record<string, { address: string; mapsUrl: string | null }>;
  cart: CartSummary;
  walletBalancePaise: number;
  addresses: CheckoutAddress[];
  /** Approved shops the user may buy for (B2B). Empty = personal orders only. */
  buyerShops?: { id: string; name: string }[];
  /** Per-shop validation of the cart against the chosen delivery location. */
  initialChecks?: ShopCartCheck[];
  /** The saved address the customer picked as their location, if any. */
  preferredAddressId?: string | null;
  /** GS-030: null when cash on delivery is available for this cart; otherwise why not. */
  codUnavailableReason?: string | null;
  /** Orders need a mobile number on the account so the delivery partner can call. */
  hasMobile?: boolean;
  /** F7: show the coupon box (rule "coupons"). */
  couponsEnabled?: boolean;
  /** C3: the customer's open orders; empty when rule openOrderCheck is off. */
  openOrders?: OpenOrderNotice[];
  /** batch-2026-10 WS-A: offer "Pay online" (rule onlinePayments). */
  onlinePaymentsEnabled?: boolean;
  /** docs/homepage-uiux-2026-10: the empty cart's wording. */
  lang?: Lang;
  /**
   * docs/onboarding-v2-2026-11 (flag onboarding_v2; null when off — the cart is unchanged): "Place order" opens the
   * login sheet while `sheetPending`; online or cash on delivery is chosen explicitly (nothing preselected); the
   * delivery address may be given after payment.
   */
  onboardingV2?: { sheetPending: boolean } | null;
  /** docs/flows-v3/wave2.md (flag flow_f2): online or cash on delivery is chosen explicitly (nothing preselected). */
  explicitPayment?: boolean;
  /**
   * docs/shop-order-choice-2026-12 (flag shop_order_choice_enabled; the page passes true only when every shop in the
   * cart sells goods and delivers): Now (within 1 hour) or Schedule → shop delivers / pick up → time.
   */
  orderChoice?: boolean;
}) {
  const router = useRouter();
  const openLoginSheet = useLoginSheet();
  const v2 = onboardingV2 != null;
  // docs/flows-v3/wave2.md (flag flow_f2): the payment choice works as in v2 — explicit, wallet only when it covers the total.
  const explicitPay = v2 || explicitPayment;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** docs/sms-2fa-2026-11: the order needs an SMS code first (rule checkoutOtp); the closed shops it was confirmed for. */
  const [stepUp, setStepUp] = useState<{ details: CheckoutStepUpDetails; ack: string[] } | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const [addressId, setAddressId] = useState<string | null>(
    preferredAddressId ?? addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id ?? null,
  );
  // "" = a personal order; otherwise the id of the shop buying for its business.
  const [buyerShopId, setBuyerShopId] = useState("");
  const [feasibility, setFeasibility] = useState<Record<string, Feasibility>>({});
  const [deliveryWindows, setDeliveryWindows] = useState<Record<string, DeliveryWindowKey>>({});
  // GS-027: delivery times offered per shop (null until loaded / when the feature is off) and the one chosen.
  const [slotOptions, setSlotOptions] = useState<Record<string, SlotOption[] | null>>({});
  const [scheduledSlots, setScheduledSlots] = useState<Record<string, string>>({});
  const [slotDay, setSlotDay] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState<"WALLET" | "COD" | "ONLINE" | null>(explicitPay ? null : "WALLET");
  const [codPickup, setCodPickup] = useState(false);
  // F7: an applied coupon is a server-priced preview; checkout re-validates it.
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<{ code: string; discountPaise: number; forTotal: number } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  // TC-CART-017: an optional note for the shop (gate code, "ring twice"); the checkout API takes up to 500 characters.
  const [notes, setNotes] = useState("");
  const [pickupTime, setPickupTime] = useState(PICKUP_ASAP);
  // docs/shop-order-choice-2026-12: null until the customer picks (then the default follows what is possible).
  const [orderWhen, setOrderWhen] = useState<"NOW" | "LATER" | null>(null);
  const [orderHow, setOrderHow] = useState<"DELIVER" | "PICKUP">("DELIVER");
  // Schedule → Shop delivers where the site's delivery time slots are off: the time chosen goes to the shop as a note.
  const [laterDeliveryTime, setLaterDeliveryTime] = useState("");

  // docs/delivery-groups-2026-12: the amounts for the address chosen here (a small order pays its actual delivery
  // cost); until they arrive, or once the cart itself changes, the page's own amounts.
  const [placeFees, setPlaceFees] = useState<{ cart: CartSummary; addressId: string; fees: CartFees } | null>(null);
  const cart = useMemo(
    () => (placeFees && placeFees.cart === pageCart && placeFees.addressId === addressId ? withFees(pageCart, placeFees.fees) : pageCart),
    [pageCart, placeFees, addressId],
  );
  const [checks, setChecks] = useState<ShopCartCheck[]>(initialChecks);
  // Adopt fresh server data when the prop changes (render-time sync, not an effect).
  const [prevInitialChecks, setPrevInitialChecks] = useState(initialChecks);
  if (prevInitialChecks !== initialChecks) {
    setPrevInitialChecks(initialChecks);
    setChecks(initialChecks);
  }
  // Changing the delivery address re-validates the whole cart against it.
  useEffect(() => {
    if (!addressId) return;
    let cancelled = false;
    fetch(`/api/cart/validate?addressId=${addressId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { shops: ShopCartCheck[]; fees?: CartFees } | null) => {
        if (cancelled || !data) return;
        setChecks(data.shops);
        if (data.fees) setPlaceFees({ cart: pageCart, addressId, fees: data.fees });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [addressId, pageCart]);
  const checkFor = (shopId: string) => checks.find((c) => c.shopId === shopId);
  // Shops that look closed right now: the customer must confirm before ordering from them.
  const closedGroups = cart.groups.filter(
    (g) => g.lines.some((l) => l.purchasable) && !isShopOpenNow(g.shop),
  );
  const [confirmingClosed, setConfirmingClosed] = useState(false);
  // C3: an existing open order must be acknowledged (or cancelled) before paying.
  const relevantOpenOrders = openOrders.filter((o) => o.orderType === (buyerShopId ? "B2B" : "PERSONAL"));
  const [confirmingOpenOrders, setConfirmingOpenOrders] = useState(false);
  const [openOrdersAcknowledged, setOpenOrdersAcknowledged] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [openOrderMessage, setOpenOrderMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const hasBlockingIssue = checks.some((c) => c.issues.some((i) => i.blocking));
  // Checkout enforces both server-side; shown here so the customer can fix them first.
  // v2: the mobile comes from the login sheet and the delivery address may follow payment.

  async function removeShop(shopId: string) {
    setBusy(true);
    await fetch(`/api/cart/validate?shopId=${shopId}`, { method: "DELETE" });
    setBusy(false);
    router.refresh();
  }

  function runAction(issue: CartIssue, group: CartSummary["groups"][number]) {
    if (issue.action === "CHANGE_ADDRESS") {
      document.getElementById("deliver-to")?.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (issue.action === "REMOVE_SHOP_ITEMS") {
      void removeShop(group.shop.id);
    } else if (issue.action === "REMOVE_UNAVAILABLE_ITEMS") {
      group.lines.filter((l) => !l.purchasable).forEach((l) => void updateQuantity(l.cartItemId, 0));
    } else if (issue.action === "ADD_ITEMS") {
      router.push(`/shops/${group.shop.slug}`);
    }
  }

  const shopIds = cart.groups.map((g) => g.shop.id).join(",");
  // Owner 14-Dec-2026: shops that deliver, but not right now. They still take the order — for a booked delivery
  // time (Scheduled) — and the shop is reminded on the day.
  const deliveryClosedIds = cart.groups.filter((g) => g.shop.deliveryAvailable && !isDeliveryOpenNow(g.shop)).map((g) => g.shop.id);
  useEffect(() => {
    let cancelled = false;
    for (const shopId of shopIds ? shopIds.split(",") : []) {
      fetch(`/api/checkout/delivery-windows?shopId=${shopId}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: Feasibility | null) => {
          if (cancelled || !data) return;
          setFeasibility((prev) => ({ ...prev, [shopId]: data }));
          setDeliveryWindows((prev) => {
            if (prev[shopId]) return prev;
            // Owner 14-Dec-2026: a shop outside its delivery hours takes orders for a booked delivery time.
            if (deliveryClosedIds.includes(shopId) && data.SCHEDULED) return { ...prev, [shopId]: "SCHEDULED" };
            if (data.EXPRESS_30) return { ...prev, [shopId]: "EXPRESS_30" };
            if (data.STANDARD_60) return { ...prev, [shopId]: "STANDARD_60" };
            if (data.SCHEDULED) return { ...prev, [shopId]: "SCHEDULED" };
            return prev;
          });
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [shopIds]);

  // docs/shop-order-choice-2026-12: one choice for the whole order — Now (the 60- or 30-minute window), or
  // Schedule: the shop delivers at a booked time (SCHEDULED + a slot) or the customer picks it up at a chosen time.
  const choiceOn = orderChoice && !buyerShopId && cart.groups.length > 0 && cart.groups.every((g) => g.shop.deliveryAvailable);
  const choiceLoaded = cart.groups.every((g) => feasibility[g.shop.id]);
  const nowPossible = cart.groups.every((g) => {
    const f = feasibility[g.shop.id];
    return f != null && !deliveryClosedIds.includes(g.shop.id) && (f.STANDARD_60 || f.EXPRESS_30);
  });
  const bookedDeliveryPossible = cart.groups.every((g) => feasibility[g.shop.id]?.SCHEDULED);
  const orderWhenShown: "NOW" | "LATER" = orderWhen ?? (choiceLoaded && !nowPossible ? "LATER" : "NOW");
  const orderHowShown: "DELIVER" | "PICKUP" = orderHow === "DELIVER" && choiceLoaded && !bookedDeliveryPossible ? "PICKUP" : orderHow;
  const choosingPickup = choiceOn && orderWhenShown === "LATER" && orderHowShown === "PICKUP";
  const deliverLater = choiceOn && orderWhenShown === "LATER" && orderHowShown === "DELIVER";
  const effectiveWindows: Record<string, DeliveryWindowKey> = choiceOn
    ? Object.fromEntries(
        cart.groups.flatMap((g): [string, DeliveryWindowKey][] => {
          const f = feasibility[g.shop.id];
          if (!f || choosingPickup) return [];
          if (orderWhenShown === "NOW") {
            const key = f.STANDARD_60 ? "STANDARD_60" : f.EXPRESS_30 ? "EXPRESS_30" : null;
            return key ? [[g.shop.id, key]] : [];
          }
          return f.SCHEDULED ? [[g.shop.id, "SCHEDULED"]] : [];
        }),
      )
    : deliveryWindows;
  const needsAddress = !v2 && !buyerShopId && !addressId && !choosingPickup && cart.groups.some((g) => g.shop.deliveryAvailable);
  const missingDetails = (!v2 && !hasMobile) || needsAddress;

  // GS-027: load the delivery times of a shop the first time "Scheduled" is picked for it.
  const scheduledShops = Object.entries(effectiveWindows)
    .filter(([, w]) => w === "SCHEDULED")
    .map(([id]) => id)
    .join(",");
  useEffect(() => {
    let cancelled = false;
    for (const shopId of scheduledShops ? scheduledShops.split(",") : []) {
      fetch(`/api/checkout/scheduled-slots?shopId=${shopId}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { enabled: boolean; slots: SlotOption[] } | null) => {
          if (cancelled || !data) return;
          setSlotOptions((prev) => ({ ...prev, [shopId]: data.enabled ? data.slots : null }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [scheduledShops]);
  // A shop on "Scheduled" with delivery times on must have one chosen before paying.
  // Schedule → Shop delivers with the slot setting off (the slots API answered "not enabled"): a time from the chips.
  const needsDeliveryTimeNote = deliverLater && cart.groups.some((g) => slotOptions[g.shop.id] === null);
  const missingSlot =
    Object.entries(effectiveWindows).some(
      ([shopId, w]) => w === "SCHEDULED" && Array.isArray(slotOptions[shopId]) && !scheduledSlots[shopId],
    ) ||
    (needsDeliveryTimeNote && !laterDeliveryTime);

  // Cash on delivery (owner 27-Nov-2026): personal orders to a saved address, or picked up from the shop by the
  // customer; never "address later".
  const codPossible = codUnavailableReason == null && !buyerShopId;
  const payingCod = paymentMethod === "COD" && codPossible;
  // docs/ux-audit-2026-11 (A3): every shop in the cart is pickup-only — no address, no delivery note, a pickup time.
  // Owner 14-Dec-2026: only a shop that does not deliver at all is pickup-only. A shop outside its delivery hours
  // still takes delivery orders, for a booked time (see deliveryClosedIds).
  const pickupOnlyShops = Boolean(ux?.checkoutPayments) && !buyerShopId && cart.groups.length > 0 && cart.groups.every((g) => !g.shop.deliveryAvailable);
  // docs/shop-order-choice-2026-12: "Schedule → I'll pick up" is a pickup order too (no address, a pickup time).
  const pickupOnly = pickupOnlyShops || choosingPickup;
  const codPickupChosen = payingCod && (pickupOnly || (!addressId && codPickup));
  const codNeedsAddress = payingCod && !pickupOnly && !addressId && !codPickup;
  // batch-2026-10 WS-A: personal orders only, like cash on delivery. A chosen pickup is paid online only where
  // checkout accepts online pickup (rule uxAudit2026.checkoutPayments).
  const payingOnline = paymentMethod === "ONLINE" && onlinePaymentsEnabled && !buyerShopId && (!choosingPickup || Boolean(ux?.checkoutPayments));
  // A coupon priced for a different cart is dropped (the customer re-applies it).
  const couponDiscountPaise = coupon && coupon.forTotal === cart.subtotalPaise ? coupon.discountPaise : 0;
  // A chosen pickup pays no delivery charge (checkout prices it without one).
  const pickupSavingPaise = choosingPickup ? cart.deliveryFeePaise : 0;
  const payablePaise = cart.grandTotalPaise - couponDiscountPaise - pickupSavingPaise;
  // DEFAULT – confirm with Sanjay: v2 offers online and cash on delivery, plus the wallet only when it covers the total.
  const walletOffered = !explicitPay || walletBalancePaise >= payablePaise || Boolean(buyerShopId);
  // Checkout takes a pickup only with cash at the shop or online, so the wallet is not offered for one.
  const payingWallet = !choosingPickup && (explicitPay ? paymentMethod === "WALLET" || Boolean(buyerShopId) : !payingCod && !payingOnline);
  const choiceMissing = (explicitPay || choosingPickup) && !payingCod && !payingOnline && !payingWallet;
  const affordable = payingCod || payingOnline || choiceMissing || walletBalancePaise >= payablePaise;
  const shortfall = Math.max(0, payablePaise - walletBalancePaise);

  async function updateQuantity(cartItemId: string, quantity: number) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/cart/items/${cartItemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(errorText(payload?.error?.message ?? "Could not update the cart.", lang, payload?.error?.code));
    }
    setBusy(false);
    router.refresh();
  }

  async function applyCoupon() {
    setCouponError(null);
    const response = await fetch("/api/checkout/coupon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: couponInput, requestId }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      setCoupon(null);
      setCouponError(errorText(payload?.error?.message ?? "That coupon can't be used.", lang, payload?.error?.code));
      return;
    }
    setCoupon({ code: payload.code, discountPaise: payload.discountPaise, forTotal: cart.subtotalPaise });
  }

  /** Next step of "Pay": the closed-shop confirmation, or the order itself. */
  function proceedToPay() {
    if (closedGroups.length > 0) setConfirmingClosed(true);
    else void checkout();
  }

  function startPay() {
    // docs/onboarding-v2-2026-11: Terms, e-mail and mobile first; the cart stays as it is.
    if (v2 && onboardingV2?.sheetPending && !buyerShopId && openLoginSheet) {
      openLoginSheet({ returnTo: "/cart" });
      return;
    }
    if (relevantOpenOrders.length > 0 && !openOrdersAcknowledged) {
      setOpenOrderMessage(null);
      setConfirmingOpenOrders(true);
      return;
    }
    proceedToPay();
  }

  async function cancelOpenOrder(order: OpenOrderNotice) {
    setCancellingOrderId(order.id);
    setOpenOrderMessage(null);
    const response = await fetch(`/api/orders/${order.id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "CANCELLED", note: "Cancelled by the customer before placing a new order" }),
    });
    const payload = await response.json().catch(() => null);
    setCancellingOrderId(null);
    if (!response.ok) {
      setOpenOrderMessage({ tone: "danger", text: errorText(payload?.error?.message ?? "Could not cancel that order.", lang, payload?.error?.code) });
      return;
    }
    setOpenOrderMessage({ tone: "success", text: tr(T.orderCancelled, lang).replace("{n}", order.orderNumber) });
    router.refresh();
  }

  async function checkout(acknowledgeClosedShopIds: string[] = []) {
    setConfirmingClosed(false);
    setBusy(true);
    setError(null);
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId,
        addressId: pickupOnly ? null : addressId,
        deliveryWindows: effectiveWindows,
        // GS-027: only for shops still on "Scheduled".
        scheduledSlots: Object.fromEntries(
          Object.entries(scheduledSlots).filter(([shopId]) => effectiveWindows[shopId] === "SCHEDULED"),
        ),
        paymentMethod: payingCod ? "COD" : payingOnline ? "ONLINE" : payingWallet ? "WALLET" : undefined,
        ...(codPickupChosen || (pickupOnly && payingOnline) ? { pickupAtShop: true } : {}),
        acknowledgeClosedShopIds,
        expectedCartTotalPaise: cart.grandTotalPaise,
        ...(couponDiscountPaise > 0 && coupon ? { couponCode: coupon.code } : {}),
        ...(pickupOnly
          ? { notes: [`Pickup: ${pickupTime}`, notes.trim()].filter(Boolean).join(" · ").slice(0, 500) }
          : needsDeliveryTimeNote && laterDeliveryTime
            ? { notes: [`Deliver: ${laterDeliveryTime}`, notes.trim()].filter(Boolean).join(" · ").slice(0, 500) }
            : notes.trim()
              ? { notes: notes.trim() }
              : {}),
        ...(buyerShopId ? { orderType: "B2B", buyerShopId } : { orderType: "PERSONAL" }),
      }),
    });
    const payload = await response.json().catch(() => null);
    setBusy(false);

    if (!response.ok) {
      if (v2 && payload?.error?.details?.loginSheet && openLoginSheet) {
        openLoginSheet({ returnTo: "/cart" });
        return;
      }
      // docs/onboarding-v2-2026-11: no location known, or the shop does not deliver there — the header's chooser opens.
      if (v2 && payload?.error?.details?.missing === "location") window.dispatchEvent(new Event("gk:open-location"));
      if (isCheckoutStepUp(payload?.error?.details)) {
        setStepUp({ details: payload.error.details, ack: acknowledgeClosedShopIds });
        return;
      }
      // docs/identity-verification-2026-11: the one-time identity check first, then back to the cart.
      const verifyUrl = payload?.error?.details?.needsIdentityVerification ? payload.error.details.verifyUrl : null;
      if (typeof verifyUrl === "string" && verifyUrl.startsWith("/")) {
        router.push(verifyUrl);
        return;
      }
      // docs/delivery-groups-2026-12: the delivery charge moved — show the new total, the customer places it again.
      if (payload?.error?.details?.priceChanged) {
        setPlaceFees(null);
        router.refresh();
      }
      setError(errorText(payload?.error?.message ?? "Checkout failed. Please try again.", lang, payload?.error?.code));
      return;
    }
    setStepUp(null);
    // batch-2026-10 WS-A: an online payment continues on the gateway's page (kept in-app by the mobile WebView).
    if (payload?.payment?.redirectUrl) {
      window.location.assign(payload.payment.redirectUrl);
      return;
    }
    if (payload?.payment?.intentId) {
      router.push(`/orders/payment-return?intent=${payload.payment.intentId}`);
      return;
    }
    // docs/onboarding-v2-2026-11: delivery orders placed before the address — ask for the location straight away.
    if (v2 && Array.isArray(payload?.orders) && payload.orders.some((o: { addressPending?: boolean }) => o.addressPending)) {
      router.push("/orders/delivery-location?placed=1");
      router.refresh();
      return;
    }
    // F6: a multi-shop order with one parent reference opens that reference.
    router.push(
      payload?.parentReference
        ? `/orders/group/${encodeURIComponent(payload.parentReference)}?placed=1`
        : "/orders?placed=1",
    );
    router.refresh();
  }

  if (cart.groups.length === 0) {
    return (
      <EmptyState
        illustration={<EmptyIllustration name="basket" />}
        title={tr(HOME.cartEmptyTitle, lang)}
        description={tr(HOME.cartEmptyText, lang)}
        action={
          <LinkButton href="/" className="h-12 px-5 text-base font-bold">
            {tr(HOME.startShopping, lang)}
          </LinkButton>
        }
        secondaryAction={
          <LinkButton href="/#popular" variant="secondary" className="h-12 px-5 text-base">
            {tr(HOME.exploreBestsellers, lang)}
          </LinkButton>
        }
        testId="cart-empty"
      />
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      {/* docs/ux-audit-2026-11: min-w-0, so a long notice or the stepper never pushes the column past a 390 px phone. */}
      <div className="min-w-0 space-y-4">
        {cart.groups.map((group) => (
          <Card key={group.shop.id} className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-200 bg-cream-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <Link prefetch={false}
                  href={`/shops/${group.shop.slug}`}
                  className="font-medium text-ink-900 hover:underline"
                >
                  {group.shop.name}
                </Link>
                {ux?.hideInternalLabels ? null : <ClassificationBadge value={group.shop.classification} lang={lang} />}
              </div>
              <span className="text-sm text-ink-500">
                <Money paise={choosingPickup ? group.totalPaise - group.deliveryFeePaise : group.totalPaise} />
              </span>
            </div>

            {checkFor(group.shop.id)?.issues.length ? (
              <div className="space-y-2 px-4 pt-3" data-testid="delivery-warning">
                {checkFor(group.shop.id)!.issues.map((issue) => (
                  <Alert key={issue.code} tone={issue.blocking ? "warning" : "info"}>
                    <span>{errorText(issue.message, lang)}</span>
                    {issue.action !== "NONE" ? (
                      <button
                        type="button"
                        className="ml-2 underline"
                        disabled={busy}
                        onClick={() => runAction(issue, group)}
                      >
                        {issue.action === "CHANGE_ADDRESS"
                          ? tr(T.changeAddress, lang)
                          : issue.action === "REMOVE_SHOP_ITEMS"
                            ? tr(T.removeTheseItems, lang)
                            : issue.action === "REMOVE_UNAVAILABLE_ITEMS"
                              ? tr(T.removeUnavailable, lang)
                              : tr(T.addItems, lang)}
                      </button>
                    ) : null}
                  </Alert>
                ))}
              </div>
            ) : null}

            <ul className="divide-y divide-cream-200">
              {group.lines.map((line) => (
                <li key={line.cartItemId} className="flex gap-3 p-4">
                  <SafeImage
                    src={line.imageUrl}
                    alt={line.productName}
                    className="h-14 w-14 shrink-0 rounded-lg bg-cream-100 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink-900">
                      {line.productName}
                    </p>
                    {line.localNames ? <p className="text-xs text-ink-700" lang="mr">{line.localNames}</p> : null}
                    <p className="text-xs text-ink-500">
                      {line.categoryName} ·{" "}
                      {formatQuantity(line.unitSizeMilli, line.unit)} {tr(T.perUnit, lang)}
                    </p>

                    {line.purchasable ? (
                      <p className="mt-1 text-sm text-ink-600">
                        {line.listUnitPricePaise ? (
                          <span className="mr-1 text-ink-500 line-through">
                            <Money paise={line.listUnitPricePaise} />
                          </span>
                        ) : null}
                        <Money paise={line.unitPricePaise} /> × {lineQuantity(line)}
                        {line.offerTitle ? (
                          <span className="ml-2" data-testid="cart-offer">
                            <Badge tone="success">{line.offerTitle}</Badge>
                          </span>
                        ) : null}
                      </p>
                    ) : (
                      <p className="mt-1">
                        <Badge tone="danger">{errorText(line.unavailableReason, lang)}</Badge>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-end justify-between gap-2">
                    <span className="font-medium text-ink-900">
                      {line.purchasable ? (
                        <Money paise={line.lineTotalPaise} />
                      ) : (
                        <span className="text-sm text-ink-500">—</span>
                      )}
                    </span>

                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        aria-label={tr(T.decrease, lang).replace("{name}", line.productName)}
                        onClick={() =>
                          updateQuantity(line.cartItemId, stepCartQuantity(line.quantity, -1, line))
                        }
                      >
                        −
                      </Button>
                      <span className={`${line.kind === "LOOSE" ? "min-w-8 px-1" : "w-8"} text-center text-sm tabular-nums`}>
                        {lineQuantity(line)}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        aria-label={tr(T.increase, lang).replace("{name}", line.productName)}
                        onClick={() =>
                          updateQuantity(line.cartItemId, stepCartQuantity(line.quantity, 1, line))
                        }
                      >
                        +
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-1 border-t border-cream-200 px-4 py-3 text-sm">
              <Row label={tr(T.subtotal, lang)} paise={group.subtotalPaise} free={tr(T.free, lang)} />
              {pickupOnly ? (
                <div className="flex justify-between text-ink-600" data-testid="pickup-row">
                  <span>Pickup at the shop</span>
                  <span>No delivery charge</span>
                </div>
              ) : (
                <Row label={tr(T.delivery, lang)} paise={group.deliveryFeePaise} free={tr(group.deliveryFeePending ? T.deliveryPending : T.free, lang)} />
              )}
              {!pickupOnly && group.deliveryRefundIfShopDelivers && (group.deliveryFeePaise > 0 || group.deliveryFeePending) ? (
                <p className="text-xs text-leaf-700" data-testid="own-delivery-refund-note">{tr(T.ownDeliveryRefundNote, lang)}</p>
              ) : null}
              {group.platformFeePaise > 0 ? (
                <Row label={tr(T.platformFee, lang)} paise={group.platformFeePaise} free={tr(T.free, lang)} />
              ) : null}
              {group.taxPaise > 0 ? (
                <Row label={tr(T.taxes, lang)} paise={group.taxPaise} free={tr(T.free, lang)} />
              ) : null}
            </div>

            {feasibility[group.shop.id] && !choiceOn ? (
              <div className="border-t border-cream-200 px-4 py-3">
                <p className="mb-2 text-xs font-medium text-ink-500">{tr(T.deliveryTime, lang)}</p>
                {deliveryClosedIds.includes(group.shop.id) ? (
                  <p className="mb-2 rounded-lg bg-kesari-50 px-3 py-2 text-xs text-kesari-800" data-testid="delivery-closed-note">
                    {tr(T.deliveryClosedBook, lang)
                      .replace("{shop}", group.shop.name)
                      .replace("{hours}", deliveryHoursSummary(group.shop) ?? "")
                      .replace("{next}", (() => {
                        const next = nextDeliveryAt(group.shop);
                        return next ? formatShopTime(next) : "";
                      })())}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {(["EXPRESS_30", "STANDARD_60", "SCHEDULED"] as const)
                    .filter((key) => feasibility[group.shop.id][key] || feasibility[group.shop.id].full?.[key])
                    .filter((key) => key === "SCHEDULED" || !deliveryClosedIds.includes(group.shop.id))
                    .map((key) =>
                      feasibility[group.shop.id].full?.[key] ? (
                        <span
                          key={key}
                          aria-disabled="true"
                          data-testid={`slot-full-${key}`}
                          className="cursor-not-allowed rounded-full border border-cream-200 px-3 py-1.5 text-xs font-medium text-ink-500 line-through"
                        >
                          {tr(WINDOW_LABEL[key], lang)} · {tr(T.full, lang)}
                        </span>
                      ) : (
                      <button
                        key={key}
                        type="button"
                        onClick={() =>
                          setDeliveryWindows((prev) => ({ ...prev, [group.shop.id]: key }))
                        }
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                          deliveryWindows[group.shop.id] === key
                            ? "border-kesari-500 bg-kesari-50 text-kesari-700"
                            : "border-cream-200 text-ink-600 hover:border-kesari-300"
                        }`}
                      >
                        {tr(WINDOW_LABEL[key], lang)}
                      </button>
                      ),
                    )}
                </div>
                {deliveryWindows[group.shop.id] === "SCHEDULED" && Array.isArray(slotOptions[group.shop.id]) ? (
                  <SlotPicker
                    slots={slotOptions[group.shop.id]!}
                    day={slotDay[group.shop.id]}
                    chosen={scheduledSlots[group.shop.id]}
                    onDay={(d) => setSlotDay((prev) => ({ ...prev, [group.shop.id]: d }))}
                    onChoose={(key) => setScheduledSlots((prev) => ({ ...prev, [group.shop.id]: key }))}
                    lang={lang}
                  />
                ) : null}
              </div>
            ) : null}
          </Card>
        ))}
      </div>

      <div className="lg:sticky lg:top-24 lg:self-start">
        <Card className="p-4">
          <h2 className="text-base font-semibold text-ink-900">{tr(T.orderSummary, lang)}</h2>

          <div className="mt-3 space-y-1 text-sm">
            <Row label={tr(T.subtotal, lang)} paise={cart.subtotalPaise} free={tr(T.free, lang)} />
            {choosingPickup ? (
              <div className="flex justify-between text-ink-600" data-testid="pickup-summary-row">
                <span>{tr(T.pickupNoCharge, lang)}</span>
                <span>₹0</span>
              </div>
            ) : pickupOnly ? null : (
              <Row label={tr(T.delivery, lang)} paise={cart.deliveryFeePaise} free={tr(cart.groups.some((g) => g.deliveryFeePending) ? T.deliveryPending : T.free, lang)} />
            )}
            {!pickupOnly && cart.groups.some((g) => g.deliveryRefundIfShopDelivers && (g.deliveryFeePaise > 0 || g.deliveryFeePending)) ? (
              <p className="text-xs text-leaf-700" data-testid="own-delivery-refund-note-summary">{tr(T.ownDeliveryRefundNote, lang)}</p>
            ) : null}
            {cart.groups.some((g) => g.deliveryAtActualCost) ? (
              <p className="text-xs text-ink-600" data-testid="actual-cost-note">{tr(T.actualCostNote, lang)}</p>
            ) : null}
            {cart.platformFeePaise > 0 ? <Row label={tr(T.platformFee, lang)} paise={cart.platformFeePaise} free={tr(T.free, lang)} /> : null}
            {cart.taxPaise > 0 ? <Row label={tr(T.taxes, lang)} paise={cart.taxPaise} free={tr(T.free, lang)} /> : null}
            {couponDiscountPaise > 0 && coupon ? (
              <div className="flex justify-between text-leaf-700" data-testid="coupon-discount">
                <span>{tr(T.coupon, lang)} {coupon.code}</span>
                <span>
                  −<Money paise={couponDiscountPaise} />
                </span>
              </div>
            ) : null}
            <div className="mt-2 flex justify-between border-t border-cream-200 pt-2 text-base font-semibold text-ink-900">
              <span>{tr(T.grandTotal, lang)}</span>
              <Money paise={payablePaise} />
            </div>
          </div>

          {couponsEnabled ? (
            <div className="mt-3 space-y-1">
              <div className="flex gap-2">
                <input
                  className={inputClass}
                  placeholder={tr(T.couponCode, lang)}
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  data-testid="coupon-input"
                />
                {couponDiscountPaise > 0 ? (
                  <Button variant="secondary" onClick={() => { setCoupon(null); setCouponInput(""); }}>
                    {tr(T.remove, lang)}
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => void applyCoupon()} disabled={!couponInput.trim()}>
                    {tr(T.apply, lang)}
                  </Button>
                )}
              </div>
              {couponError ? <p className="text-xs text-red-700">{couponError}</p> : null}
            </div>
          ) : null}

          <div className="mt-4 rounded-lg bg-cream-50 p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-ink-600">{tr(T.walletBalance, lang)}</span>
              <Money paise={walletBalancePaise} className="font-medium" />
            </div>
          </div>

          {choiceOn ? (
            <div className="mt-4 space-y-3" data-testid="order-choice">
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-ink-900">{tr(T.whenTitle, lang)}</legend>
                <div className="grid grid-cols-2 gap-2">
                  <ChoiceButton
                    pressed={orderWhenShown === "NOW" && (choiceLoaded || orderWhen === "NOW")}
                    unavailable={choiceLoaded && !nowPossible}
                    onClick={() => setOrderWhen("NOW")}
                    title={tr(T.now, lang)}
                    sub={tr(T.nowSub, lang)}
                    testId="choice-now"
                  />
                  <ChoiceButton
                    pressed={orderWhenShown === "LATER"}
                    onClick={() => setOrderWhen("LATER")}
                    title={tr(T.schedule, lang)}
                    sub={tr(T.scheduleSub, lang)}
                    testId="choice-schedule"
                  />
                </div>
                {choiceLoaded && !nowPossible ? (
                  <p className="mt-2 text-xs text-kesari-800" data-testid="choice-now-unavailable">
                    {tr(T.nowUnavailable, lang)}
                    {(() => {
                      const next = cart.groups.map((g) => (deliveryClosedIds.includes(g.shop.id) ? nextDeliveryAt(g.shop) : null)).find(Boolean);
                      return next ? ` ${tr(T.nextDeliveryFrom, lang).replace("{time}", formatShopTime(next))}` : "";
                    })()}
                  </p>
                ) : orderWhenShown === "NOW" && choiceLoaded ? (
                  <p className="mt-2 text-xs text-leaf-700" data-testid="choice-now-note">{tr(T.nowNote, lang)}</p>
                ) : null}
              </fieldset>
              {orderWhenShown === "LATER" ? (
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold text-ink-900">{tr(T.howTitle, lang)}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    <ChoiceButton
                      pressed={orderHowShown === "DELIVER"}
                      unavailable={choiceLoaded && !bookedDeliveryPossible}
                      onClick={() => setOrderHow("DELIVER")}
                      title={tr(T.shopDelivers, lang)}
                      sub={tr(T.shopDeliversSub, lang)}
                      testId="choice-deliver"
                    />
                    <ChoiceButton
                      pressed={orderHowShown === "PICKUP"}
                      onClick={() => {
                        setOrderHow("PICKUP");
                        if (paymentMethod === "WALLET") setPaymentMethod(null);
                      }}
                      title={tr(T.selfPickup, lang)}
                      sub={tr(T.selfPickupSub, lang)}
                      testId="choice-pickup"
                    />
                  </div>
                  {choiceLoaded && !bookedDeliveryPossible ? (
                    <p className="mt-2 text-xs text-kesari-800">{tr(T.noBookedDelivery, lang)}</p>
                  ) : null}
                </fieldset>
              ) : null}
              {deliverLater
                ? cart.groups.map((g) =>
                    Array.isArray(slotOptions[g.shop.id]) ? (
                      <div key={g.shop.id} data-testid="choice-delivery-time">
                        {cart.groups.length > 1 ? (
                          <p className="text-sm font-medium text-ink-700">{tr(T.deliveryTimeFor, lang).replace("{shop}", g.shop.name)}</p>
                        ) : null}
                        <SlotPicker
                          slots={slotOptions[g.shop.id]!}
                          day={slotDay[g.shop.id]}
                          chosen={scheduledSlots[g.shop.id]}
                          onDay={(d) => setSlotDay((prev) => ({ ...prev, [g.shop.id]: d }))}
                          onChoose={(key) => setScheduledSlots((prev) => ({ ...prev, [g.shop.id]: key }))}
                          lang={lang}
                        />
                      </div>
                    ) : null,
                  )
                : null}
              {needsDeliveryTimeNote ? (
                <fieldset data-testid="choice-delivery-time-note">
                  <legend className="mb-1 text-sm font-medium text-ink-700">{tr(T.chooseTime, lang)}</legend>
                  {pickupSlotGroups().map((group) => {
                    const slots = group.slots.filter((slot) => slot !== PICKUP_ASAP);
                    return slots.length === 0 ? null : (
                      <div key={group.day} className="mt-1">
                        <p className="text-xs font-semibold text-ink-600">{group.day}</p>
                        <div className="flex gap-2 overflow-x-auto pb-1">
                          {slots.map((slot) => (
                            <button
                              key={slot}
                              type="button"
                              aria-pressed={laterDeliveryTime === slot}
                              onClick={() => setLaterDeliveryTime(slot)}
                              className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${laterDeliveryTime === slot ? "border-kesari-600 bg-kesari-600 text-white" : "border-cream-200 bg-white text-ink-900"}`}
                            >
                              {group.day === "Today" ? slot : slot.slice(group.day.length + 2).replace(/^a/, "A")}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {!laterDeliveryTime ? <p className="mt-1 text-xs text-ink-500">{tr(T.pickTime, lang)}</p> : null}
                </fieldset>
              ) : null}
            </div>
          ) : null}

          {pickupOnly ? (
            <div className="mt-4 space-y-3" data-testid="pickup-panel">
              {cart.groups.map((g) => (
                <div key={g.shop.id} className="rounded-[14px] border border-[#DBEAFE] bg-[#DBEAFE]/40 p-3">
                  <p className="text-sm font-bold text-[#1E40AF]">Pick up from {g.shop.name}</p>
                  {pickupShops[g.shop.id]?.address ? <p className="mt-0.5 text-sm text-[#1C1917]">{pickupShops[g.shop.id].address}</p> : null}
                  {pickupShops[g.shop.id]?.mapsUrl ? (
                    <a href={pickupShops[g.shop.id].mapsUrl!} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-bold text-[#C2410C] hover:underline" data-testid="pickup-directions">
                      Directions
                    </a>
                  ) : null}
                </div>
              ))}
              <fieldset data-testid="pickup-time">
                <legend className="mb-1 text-sm font-medium text-ink-700">When will you pick it up?</legend>
                {pickupSlotGroups().map((group) => (
                  <div key={group.day} className="mt-1" data-testid="pickup-day">
                    <p className="text-xs font-semibold text-ink-600">{group.day}</p>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {group.slots.map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          aria-pressed={pickupTime === slot}
                          onClick={() => setPickupTime(slot)}
                          className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${pickupTime === slot ? "border-[#C2410C] bg-[#C2410C] text-white" : "border-[#F1E4D6] bg-white text-[#1C1917]"}`}
                        >
                          {group.day === "Today" ? slot : slot.slice(group.day.length + 2).replace(/^a/, "A")}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </fieldset>
            </div>
          ) : null}

          <div className={pickupOnly ? "hidden" : "mt-4"}>
            {v2 && addresses.length === 0 ? (
              <Alert tone="info">You set the delivery location (GPS or map pin) right after paying. Pickup orders need no address.</Alert>
            ) : addresses.length === 0 ? (
              <Alert tone="info">
                {tr(T.noAddress, lang)}{" "}
                <a href="/profile/addresses" className="underline">
                  {tr(T.addOne, lang)}
                </a>{" "}
                {tr(T.beforeCheckout, lang)}
              </Alert>
            ) : (
              <Field label={tr(T.deliverTo, lang)}>
                <select
                  id="deliver-to"
                  className={inputClass}
                  value={addressId ?? ""}
                  onChange={(e) => setAddressId(e.target.value || null)}
                >
                  {v2 ? <option value="">Set the location after paying (GPS or map pin)</option> : null}
                  {addresses.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label ? `${a.label} — ` : ""}
                      {a.line1}, {[a.area, a.city].filter(Boolean).join(", ")} — {a.pincode}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>

          {buyerShops.length > 0 ? (
            <div className="mt-3">
              <Field label={tr(T.orderingFor, lang)}>
                <select
                  className={inputClass}
                  value={buyerShopId}
                  onChange={(e) => setBuyerShopId(e.target.value)}
                  data-testid="order-for"
                >
                  <option value="">{tr(T.myself, lang)}</option>
                  {buyerShops.map((shop) => (
                    <option key={shop.id} value={shop.id}>
                      {shop.name} {tr(T.businessOrder, lang)}
                    </option>
                  ))}
                </select>
              </Field>
              {buyerShopId ? (
                <p className="mt-1 text-xs text-ink-500">
                  {tr(T.businessSeparate, lang)}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* A fieldset, not a <label>: each radio is named by its own text, not by all three. */}
          <fieldset className="mt-3" data-testid="payment-method">
            <legend className="mb-1 block text-sm font-medium text-ink-700">{tr(T.payWith, lang)}</legend>
            <div className="space-y-1 text-sm">
              {choosingPickup ? (
                <p className="text-xs text-ink-500" data-testid="pickup-pay-hint">{tr(T.pickupPayHint, lang)}</p>
              ) : walletOffered ? (
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="payment-method"
                    checked={payingWallet}
                    onChange={() => setPaymentMethod("WALLET")}
                  />
                  {tr(T.wallet, lang)}
                </label>
              ) : (
                // The wallet does not cover this order: show it greyed out with a way to top it up, instead of
                // hiding it (a customer whose shop takes no cash and with online payment off had no way to pay).
                <div data-testid="wallet-short-option">
                  <label className="flex items-center gap-2 text-ink-500">
                    <input type="radio" name="payment-method" disabled checked={false} onChange={() => {}} />
                    {tr(T.wallet, lang)}
                  </label>
                  <p className="ml-6 text-xs text-ink-500">
                    {tr(T.walletShort, lang).replace("{amount}", `₹${(shortfall / 100).toFixed(shortfall % 100 === 0 ? 0 : 2)}`)}{" "}
                    <Link href="/wallet" className="font-medium text-kesari-700 underline" data-testid="wallet-topup-link">
                      {tr(T.addMoneyWallet, lang)}
                    </Link>
                  </p>
                </div>
              )}
              <label className={`flex items-center gap-2 ${codPossible ? "" : "text-ink-500"}`}>
                <input
                  type="radio"
                  name="payment-method"
                  disabled={!codPossible}
                  checked={payingCod}
                  onChange={() => setPaymentMethod("COD")}
                />
                {tr(pickupOnly ? T.codAtShop : T.cod, lang)}
              </label>
              {payingCod && !addressId && !pickupOnly ? (
                <label className="ml-6 flex items-center gap-2 text-sm" data-testid="cod-pickup-option">
                  <input type="checkbox" checked={codPickup} onChange={(e) => setCodPickup(e.target.checked)} />
                  {tr(T.codPickup, lang)}
                </label>
              ) : null}
              {codNeedsAddress ? <p className="ml-6 text-xs text-ink-500">{tr(T.codNeedsAddressOrPickup, lang)}</p> : null}
              {onlinePaymentsEnabled && !buyerShopId && (!choosingPickup || ux?.checkoutPayments) ? (
                <label className="flex items-center gap-2" data-testid="pay-online-option">
                  <input
                    type="radio"
                    name="payment-method"
                    checked={payingOnline}
                    onChange={() => setPaymentMethod("ONLINE")}
                  />
                  {tr(T.payOnline, lang)}
                </label>
              ) : null}
              {!codPossible ? (
                <p className="text-xs text-ink-500">
                  {codUnavailableReason != null
                    ? errorText(codUnavailableReason, lang)
                    : buyerShopId
                      ? tr(T.businessWallet, lang)
                      : tr(T.chooseAddressCod, lang)}
                </p>
              ) : null}
            </div>
          </fieldset>

          <div className="mt-3">
            <Field label={tr(T.noteForShop, lang)}>
              <textarea
                className={inputClass}
                rows={2}
                maxLength={500}
                placeholder={pickupOnly ? "e.g. please keep it packed" : tr(T.notePlaceholder, lang)}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                data-testid="order-notes"
              />
            </Field>
          </div>

          {cart.hasUnavailableItems ? (
            <div className="mt-3">
              <Alert tone="warning">
                {tr(T.someUnavailable, lang)}
              </Alert>
            </div>
          ) : null}

          {!affordable ? (
            <div className="mt-3">
              <Alert tone="danger" title={tr(T.insufficient, lang)}>
                {tr(T.addAtLeast, lang)} <Money paise={shortfall} /> {tr(T.toPlace, lang)}
              </Alert>
            </div>
          ) : null}

          {error ? (
            <div className="mt-3">
              <Alert tone="danger">{error}</Alert>
            </div>
          ) : null}

          {stepUp ? (
            <div className="mt-3">
              <CheckoutOtpStep
                details={stepUp.details}
                onVerified={() => {
                  const ack = stepUp.ack;
                  setStepUp(null);
                  void checkout(ack);
                }}
                onCancel={() => setStepUp(null)}
              />
            </div>
          ) : null}

          <div className="mt-4 space-y-2">
            {openOrderMessage && !(confirmingOpenOrders && relevantOpenOrders.length > 0) ? (
              <Alert tone={openOrderMessage.tone}>{openOrderMessage.text}</Alert>
            ) : null}
            {affordable && confirmingOpenOrders && relevantOpenOrders.length > 0 ? (
              <div className="space-y-2" data-testid="open-order-confirm">
                <Alert tone="warning" title={tr(T.openOrderTitle, lang)}>
                  <ul className="mt-1 space-y-2">
                    {relevantOpenOrders.map((o) => (
                      <li key={o.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="open-order">
                        <span>
                          <Link prefetch={false} href="/orders" className="font-medium underline">
                            {o.orderNumber}
                          </Link>{" "}
                          · {o.shopName} — <strong>{o.statusLabel}</strong> · <Money paise={o.totalPaise} />
                        </span>
                        {o.customerMayCancel ? (
                          <ConfirmButton
                            disabled={busy || cancellingOrderId !== null}
                            onConfirm={() => cancelOpenOrder(o)}
                            confirmLabel={tr(T.yesCancel, lang)}
                            keepLabel={tr(T.keepOrder, lang)}
                          >
                            {cancellingOrderId === o.id ? tr(T.cancelling, lang) : tr(T.cancelThis, lang)}
                          </ConfirmButton>
                        ) : (
                          <span className="text-xs">{tr(T.beingPrepared, lang)}</span>
                        )}
                        {o.customerMayCancel && (o.status === "PICKED_UP" || o.status === "OUT_FOR_DELIVERY") ? (
                          <span className="w-full text-xs">
                            {tr(T.onItsWay, lang)}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Alert>
                {openOrderMessage ? <Alert tone={openOrderMessage.tone}>{openOrderMessage.text}</Alert> : null}
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    disabled={busy || cancellingOrderId !== null}
                    onClick={() => {
                      setOpenOrdersAcknowledged(true);
                      setConfirmingOpenOrders(false);
                      proceedToPay();
                    }}
                  >
                    {tr(T.ignoreContinue, lang)}
                  </Button>
                  <Button
                    className="flex-1"
                    variant="secondary"
                    disabled={busy || cancellingOrderId !== null}
                    onClick={() => setConfirmingOpenOrders(false)}
                  >
                    {tr(T.goBack, lang)}
                  </Button>
                </div>
              </div>
            ) : affordable && confirmingClosed ? (
              <div className="space-y-2" data-testid="shop-closed-confirm">
                <Alert tone="warning">
                  <span>
                    {closedGroups
                      .map((g) => {
                        const opens = nextOpeningAt(g.shop);
                        return `${g.shop.name}${opens ? ` (${tr(T.opens, lang)} ${formatShopTime(opens)})` : ""}`;
                      })
                      .join(", ")}{" "}
                    {tr(T.closedNow, lang)}
                  </span>
                </Alert>
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    disabled={busy}
                    onClick={() => checkout(closedGroups.map((g) => g.shop.id))}
                  >
                    {tr(T.yesContinue, lang)}
                  </Button>
                  <Button className="flex-1" variant="secondary" disabled={busy} onClick={() => setConfirmingClosed(false)}>
                    {tr(T.noGoBack, lang)}
                  </Button>
                </div>
              </div>
            ) : missingDetails ? (
              <div className="grid gap-2" data-testid="checkout-missing-details">
                {!hasMobile ? (
                  <Alert tone="warning">
                    {tr(T.addMobileFirst, lang)}{" "}
                    <a href="/profile" className="font-medium underline">
                      {tr(T.addMobile, lang)}
                    </a>
                  </Alert>
                ) : null}
                {needsAddress ? (
                  <Alert tone="warning">
                    {tr(T.addAddressFirst, lang)}{" "}
                    <a href="/profile/addresses" className="font-medium underline">
                      {tr(T.addAddress, lang)}
                    </a>
                  </Alert>
                ) : null}
              </div>
            ) : affordable ? (
              <Button
                className="w-full"
                size="lg"
                disabled={busy || cart.grandTotalPaise === 0 || hasBlockingIssue || missingSlot || choiceMissing || codNeedsAddress}
                title={missingSlot ? tr(T.chooseTimeTitle, lang) : undefined}
                onClick={startPay}
                data-testid={v2 ? "checkout-place-order-v2" : undefined}
              >
                {choiceMissing
                  ? "Choose how to pay"
                  : lang === "en"
                  ? payButtonLabel(payingCod ? "COD" : payingOnline ? "ONLINE" : "WALLET", busy, codPickupChosen)
                  : busy
                    ? tr(T.placing, lang)
                    : tr(PAY_LABEL[payingCod ? (codPickupChosen ? "COD_PICKUP" : "COD") : payingOnline ? "ONLINE" : "WALLET"], lang)}
              </Button>
            ) : (
              <LinkButton href="/wallet" className="w-full justify-center">
                {tr(T.addMoneyWallet, lang)}
              </LinkButton>
            )}
            <LinkButton
              href="/"
              variant="secondary"
              className="w-full justify-center"
            >
              {tr(T.continueShopping, lang)}
            </LinkButton>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** The cart with the amounts for one delivery address. Lines and prices are the same. */
function withFees(cart: CartSummary, fees: CartFees): CartSummary {
  const byShop = new Map(fees.groups.map((g) => [g.shopId, g]));
  return {
    ...cart,
    groups: cart.groups.map((g) => {
      const f = byShop.get(g.shop.id);
      return f ? { ...g, deliveryFeePaise: f.deliveryFeePaise, deliveryFeePending: f.deliveryFeePending, platformFeePaise: f.platformFeePaise, totalPaise: f.totalPaise } : g;
    }),
    deliveryFeePaise: fees.deliveryFeePaise,
    platformFeePaise: fees.platformFeePaise,
    grandTotalPaise: fees.grandTotalPaise,
  };
}

function Row({ label, paise, free = "Free" }: { label: string; paise: number; free?: string }) {
  return (
    <div className="flex justify-between text-ink-600">
      <span>{label}</span>
      {paise === 0 ? <span>{free}</span> : <Money paise={paise} />}
    </div>
  );
}

/**
 * GS-027: choose a day, then a delivery time on that day. Only times with a
 * place left are listed (the server re-checks when the order is placed).
 */
/** docs/shop-order-choice-2026-12: one big option of the Now / Schedule and Deliver / Pick up choices. */
function ChoiceButton({
  pressed,
  unavailable = false,
  onClick,
  title,
  sub,
  testId,
}: {
  pressed: boolean;
  unavailable?: boolean;
  onClick: () => void;
  title: string;
  sub: string;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? undefined : onClick}
      data-testid={testId}
      className={`min-h-16 rounded-xl border px-3 py-2 text-left ${
        unavailable
          ? "cursor-not-allowed border-cream-200 bg-cream-50 text-ink-500"
          : pressed
            ? "border-kesari-600 bg-kesari-50 text-kesari-900 ring-1 ring-kesari-600"
            : "border-cream-200 bg-white text-ink-900 hover:border-kesari-300"
      }`}
    >
      <span className="block text-sm font-semibold">{title}</span>
      <span className="block text-xs leading-snug text-ink-600">{sub}</span>
    </button>
  );
}

function SlotPicker({
  slots,
  day,
  chosen,
  onDay,
  onChoose,
  lang = "en",
}: {
  slots: SlotOption[];
  day: string | undefined;
  chosen: string | undefined;
  onDay: (day: string) => void;
  onChoose: (key: string) => void;
  lang?: Lang;
}) {
  if (slots.length === 0) {
    return (
      <p className="mt-2 text-xs text-ink-500" data-testid="no-slots">
        {tr(T.noSlots, lang)}
      </p>
    );
  }
  const days = [...new Set(slots.map((s) => s.date))];
  const activeDay = day && days.includes(day) ? day : (slots.find((s) => s.key === chosen)?.date ?? days[0]);
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-xs font-medium ${
      on ? "border-kesari-500 bg-kesari-50 text-kesari-700" : "border-cream-200 text-ink-600 hover:border-kesari-300"
    }`;
  return (
    <div className="mt-3 space-y-2" data-testid="slot-picker">
      <p className="text-xs font-medium text-ink-500">{tr(T.chooseDay, lang)}</p>
      <div className="flex flex-wrap gap-2">
        {days.map((d) => (
          <button key={d} type="button" className={chip(d === activeDay)} onClick={() => onDay(d)}>
            {slots.find((s) => s.date === d)!.label.split(", ")[0]}
          </button>
        ))}
      </div>
      <p className="text-xs font-medium text-ink-500">{tr(T.chooseTime, lang)}</p>
      <div className="flex flex-wrap gap-2">
        {slots
          .filter((s) => s.date === activeDay)
          .map((s) => (
            <button
              key={s.key}
              type="button"
              data-testid={`slot-${s.key}`}
              className={chip(s.key === chosen)}
              onClick={() => onChoose(s.key)}
            >
              {s.label.split(", ")[1]}
              {s.remaining != null && s.remaining <= 3 ? ` · ${s.remaining} ${tr(T.left, lang)}` : ""}
            </button>
          ))}
      </div>
      {!chosen ? <p className="text-xs text-amber-700">{tr(T.pickTime, lang)}</p> : null}
    </div>
  );
}

/** A cart line's quantity as the customer reads it: "2", or "250 g" / "1.5 kg" of a loose good (D-95). */
function lineQuantity(line: CartSummary["groups"][number]["lines"][number]): string | number {
  return line.kind === "LOOSE" ? looseLabel(line.quantity, line) ?? formatQuantity(quantityToMilli(line.quantity, line.unitSizeMilli), line.unit) : line.quantity;
}

