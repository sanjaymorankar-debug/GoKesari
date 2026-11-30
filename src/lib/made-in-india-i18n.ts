/**
 * Wording for the "Made in India" search filter (docs/made-in-india-filter-2026-11),
 * in English, Hindi and Marathi. Pure data, shared by server and client components.
 */
import { L } from "@/lib/board/i18n";

export const MII = {
  chip: L("🇮🇳 Made in India", "🇮🇳 भारत में बना", "🇮🇳 भारतात बनलेले"),
  chipOn: L("🇮🇳 Made in India only ✓", "🇮🇳 केवल भारत में बने ✓", "🇮🇳 फक्त भारतात बनलेले ✓"),
  title: L("Made in India products", "भारत में बने उत्पाद", "भारतात बनलेली उत्पादने"),
  browse: L("Browse Made in India products", "भारत में बने उत्पाद देखें", "भारतात बनलेली उत्पादने पाहा"),
  hint: L(
    "Showing only products whose pack says Country of origin: India.",
    "केवल वे उत्पाद जिनके पैक पर मूल देश: भारत लिखा है।",
    "फक्त ज्यांच्या पाकिटावर मूळ देश: भारत लिहिले आहे अशी उत्पादने.",
  ),
  empty: L(
    "No Made in India products found here yet. Try another word, or switch the filter off.",
    "यहाँ अभी भारत में बना कोई उत्पाद नहीं मिला। दूसरा शब्द आज़माएँ या फ़िल्टर बंद करें।",
    "येथे अजून भारतात बनलेले उत्पादन सापडले नाही. दुसरा शब्द वापरा किंवा फिल्टर बंद करा.",
  ),
};
