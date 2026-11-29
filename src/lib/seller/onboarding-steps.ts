/**
 * docs/ux-audit-2026-11 (B-onboarding): the one list of steps a shop goes through, used on the
 * "Sell on GoKesari" page, Seller Central and the registration wizard (rule uxAudit2026.onboardingSevenSteps).
 */
import { L } from "@/lib/board/i18n";

export const SELLER_STEPS = [
  { key: "verify", label: L("Verify your mobile (SMS) and e-mail", "मोबाइल (SMS) और ई-मेल सत्यापित करें", "मोबाइल (SMS) आणि ई-मेल पडताळा") },
  { key: "identity", label: L("GST or PAN", "GST या PAN", "GST किंवा PAN") },
  { key: "fee", label: L("Registration fee", "पंजीकरण शुल्क", "नोंदणी शुल्क") },
  { key: "licences", label: L("Shop type and licences (or upload later)", "दुकान का प्रकार और लाइसेंस (या बाद में अपलोड करें)", "दुकानाचा प्रकार आणि परवाने (किंवा नंतर अपलोड करा)") },
  { key: "address", label: L("Address, map pin, hours and a shop photo", "पता, नक्शे पर पिन, समय और दुकान की फ़ोटो", "पत्ता, नकाशावर पिन, वेळ आणि दुकानाचा फोटो") },
  { key: "products", label: L("Add your first products", "पहले उत्पाद जोड़ें", "पहिली उत्पादने जोडा") },
  { key: "live", label: L("Live — customers can order", "लाइव — ग्राहक ऑर्डर कर सकते हैं", "लाइव्ह — ग्राहक ऑर्डर करू शकतात") },
] as const;

export const SELLER_STEPS_TAGLINE = L(
  "Live once your first products are added",
  "पहले उत्पाद जुड़ते ही लाइव",
  "पहिली उत्पादने जोडताच लाइव्ह",
);
