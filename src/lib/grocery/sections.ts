/**
 * Grocery & Supermarket sections (owner, 05-Dec-2026; docs/grocery-supermarket-2026-12).
 *
 * The 33 sections of the owner's item list ("Supermarket Grocery Items English-1 Hindi
 * Marathi.xlsx"), each a product category seeded by migration 0247 (slug `grocery-…`), grouped
 * into six store zones the way a shopper walks a supermarket: staples, fresh, packaged food,
 * personal care, home, and the rest. Customers browse /grocery zone by zone, section by
 * section, and search in English, Hindi, Marathi or the everyday words they type in Roman
 * letters ("chawal", "atta", "kanda").
 *
 * Pure data and string helpers: no server imports, safe in client components and tests.
 */
import type { Lang, Text } from "@/lib/board/i18n";

/** Shop types whose shops the /grocery storefront lists, and whose shops carry all 33 sections. */
export const GROCERY_SHOP_TYPES = ["GROCERY_KIRANA", "SUPERMARKET"] as const;

export type GroceryZoneKey = "staples" | "fresh" | "packaged" | "care" | "home" | "more";

export interface GroceryZone {
  key: GroceryZoneKey;
  emoji: string;
  name: Text;
}

export const GROCERY_ZONES: readonly GroceryZone[] = [
  { key: "staples", emoji: "🌾", name: { en: "Staples: atta, rice, dal, masala", hi: "राशन: आटा, चावल, दाल, मसाले", mr: "किराणा: पीठ, तांदूळ, डाळ, मसाले" } },
  { key: "fresh", emoji: "🥬", name: { en: "Fresh: vegetables, fruits, dairy", hi: "ताज़ा: सब्ज़ी, फल, डेयरी", mr: "ताजे: भाज्या, फळे, दूध" } },
  { key: "packaged", emoji: "🍪", name: { en: "Snacks, drinks and packaged food", hi: "स्नैक्स, पेय और पैकेज्ड फूड", mr: "स्नॅक्स, पेये व पॅकेज्ड अन्न" } },
  { key: "care", emoji: "🧴", name: { en: "Personal care and baby", hi: "व्यक्तिगत देखभाल और शिशु", mr: "वैयक्तिक काळजी व बाळ" } },
  { key: "home", emoji: "🧹", name: { en: "Home, cleaning and kitchen", hi: "घर, सफ़ाई और रसोई", mr: "घर, स्वच्छता व स्वयंपाकघर" } },
  { key: "more", emoji: "🪔", name: { en: "Pooja, pets and more", hi: "पूजा, पालतू और अन्य", mr: "पूजा, पाळीव प्राणी व इतर" } },
];

export interface GrocerySection {
  /** product_categories.slug seeded by migration 0247. */
  slug: string;
  /** The section's English name as in the owner's sheet (also the category name 0247 seeds). */
  en: string;
  hi: string;
  mr: string;
  emoji: string;
  zone: GroceryZoneKey;
  /** A few items shown under the tile so a shopper knows what is inside. */
  examples: Text;
}

const S = (slug: string, en: string, hi: string, mr: string, emoji: string, zone: GroceryZoneKey, examples: Text): GrocerySection => ({
  slug: `grocery-${slug}`,
  en,
  hi,
  mr,
  emoji,
  zone,
  examples,
});

/** In the sheet's order (its "Sr No" order), which is also the categories' sort order. */
export const GROCERY_SECTIONS: readonly GrocerySection[] = [
  S("grains-and-cereals", "Grains & Cereals", "अनाज", "धान्य", "🌾", "staples", { en: "Rice, wheat, jowar, bajri", hi: "चावल, गेहूँ, ज्वार, बाजरा", mr: "तांदूळ, गहू, ज्वारी, बाजरी" }),
  S("flours", "Flours", "आटा", "पीठ", "🫓", "staples", { en: "Atta, besan, maida, rava", hi: "आटा, बेसन, मैदा, रवा", mr: "कणीक, बेसन, मैदा, रवा" }),
  S("pulses-and-lentils", "Pulses & Lentils", "दालें", "डाळी व कडधान्ये", "🫘", "staples", { en: "Toor dal, moong, chana, masoor", hi: "तूर दाल, मूंग, चना, मसूर", mr: "तूर डाळ, मूग, हरभरा, मसूर" }),
  S("whole-spices", "Whole Spices", "साबुत मसाले", "अख्खे मसाले", "🌶️", "staples", { en: "Jeera, rai, elaichi, laung", hi: "जीरा, राई, इलायची, लौंग", mr: "जिरे, मोहरी, वेलची, लवंग" }),
  S("powdered-spices-and-masalas", "Powdered Spices & Masalas", "पिसे मसाले", "मसाले पूड", "🥘", "staples", { en: "Haldi, mirchi, garam masala", hi: "हल्दी, मिर्च, गरम मसाला", mr: "हळद, तिखट, गरम मसाला" }),
  S("edible-oils-and-ghee", "Edible Oils & Ghee", "खाद्य तेल और घी", "खाद्यतेल व तूप", "🫙", "staples", { en: "Sunflower, groundnut oil, ghee", hi: "सूरजमुखी, मूंगफली तेल, घी", mr: "सूर्यफूल, शेंगदाणा तेल, तूप" }),
  S("dry-fruits-nuts-and-seeds", "Dry Fruits, Nuts & Seeds", "सूखे मेवे और बीज", "सुकामेवा व बिया", "🥜", "staples", { en: "Badam, kaju, kishmish", hi: "बादाम, काजू, किशमिश", mr: "बदाम, काजू, बेदाणे" }),
  S("sugar-salt-and-sweeteners", "Sugar, Salt & Sweeteners", "चीनी, नमक और मिठास", "साखर, मीठ व गोडवा", "🧂", "staples", { en: "Sugar, salt, jaggery, honey", hi: "चीनी, नमक, गुड़, शहद", mr: "साखर, मीठ, गूळ, मध" }),
  S("vegetables", "Vegetables", "सब्ज़ियाँ", "भाज्या", "🥕", "fresh", { en: "Onion, potato, tomato", hi: "प्याज़, आलू, टमाटर", mr: "कांदा, बटाटा, टोमॅटो" }),
  S("leafy-vegetables-and-herbs", "Leafy Vegetables & Herbs", "पत्तेदार सब्ज़ियाँ", "पालेभाज्या", "🥬", "fresh", { en: "Palak, methi, coriander", hi: "पालक, मेथी, धनिया", mr: "पालक, मेथी, कोथिंबीर" }),
  S("fruits", "Fruits", "फल", "फळे", "🍎", "fresh", { en: "Banana, apple, mango", hi: "केला, सेब, आम", mr: "केळी, सफरचंद, आंबा" }),
  S("dairy-and-eggs", "Dairy & Eggs", "डेयरी और अंडे", "दुग्धजन्य पदार्थ व अंडी", "🥛", "fresh", { en: "Milk, curd, paneer, eggs", hi: "दूध, दही, पनीर, अंडे", mr: "दूध, दही, पनीर, अंडी" }),
  S("bakery", "Bakery", "बेकरी", "बेकरी", "🍞", "fresh", { en: "Bread, pav, rusk, cake", hi: "ब्रेड, पाव, रस्क, केक", mr: "ब्रेड, पाव, टोस्ट, केक" }),
  S("meat-fish-and-poultry", "Meat, Fish & Poultry", "मांस, मछली और चिकन", "मांस, मासे व चिकन", "🍗", "fresh", { en: "Chicken, mutton, fish", hi: "चिकन, मटन, मछली", mr: "चिकन, मटण, मासे" }),
  S("frozen-food", "Frozen Food", "फ्रोज़न फूड", "फ्रोझन अन्न", "🧊", "fresh", { en: "Peas, fries, ice cream", hi: "मटर, फ्राइज़, आइसक्रीम", mr: "मटार, फ्राईज, आईस्क्रीम" }),
  S("breakfast-and-ready-to-cook", "Breakfast & Ready-to-cook", "नाश्ता और रेडी-टू-कुक", "नाश्ता व रेडी-टू-कुक", "🥣", "packaged", { en: "Poha, oats, cornflakes", hi: "पोहा, ओट्स, कॉर्नफ्लेक्स", mr: "पोहे, ओट्स, कॉर्नफ्लेक्स" }),
  S("snacks-and-namkeen", "Snacks & Namkeen", "स्नैक्स और नमकीन", "स्नॅक्स व फरसाण", "🍿", "packaged", { en: "Chips, chivda, bhujia", hi: "चिप्स, चिवड़ा, भुजिया", mr: "चिप्स, चिवडा, शेव" }),
  S("biscuits-chocolates-and-sweets", "Biscuits, Chocolates & Sweets", "बिस्कुट, चॉकलेट और मिठाई", "बिस्किटे, चॉकलेट व मिठाई", "🍪", "packaged", { en: "Biscuits, chocolates, mithai", hi: "बिस्कुट, चॉकलेट, मिठाई", mr: "बिस्किटे, चॉकलेट, मिठाई" }),
  S("baking-needs", "Baking Needs", "बेकिंग सामग्री", "बेकिंग साहित्य", "🧁", "packaged", { en: "Baking soda, cocoa, yeast", hi: "बेकिंग सोडा, कोको, यीस्ट", mr: "खाण्याचा सोडा, कोको, यीस्ट" }),
  S("beverages", "Beverages", "पेय पदार्थ", "पेये", "☕", "packaged", { en: "Tea, coffee, juice, water", hi: "चाय, कॉफ़ी, जूस, पानी", mr: "चहा, कॉफी, ज्यूस, पाणी" }),
  S("sauces-pickles-and-spreads", "Sauces, Pickles & Spreads", "सॉस, अचार और स्प्रेड", "सॉस, लोणची व स्प्रेड", "🥫", "packaged", { en: "Ketchup, achar, jam", hi: "केचप, अचार, जैम", mr: "केचप, लोणचे, जॅम" }),
  S("instant-and-packaged-food", "Instant & Packaged Food", "इंस्टेंट और पैकेज्ड फूड", "इन्स्टंट व पॅकेज्ड अन्न", "🍜", "packaged", { en: "Noodles, pasta, soup", hi: "नूडल्स, पास्ता, सूप", mr: "नूडल्स, पास्ता, सूप" }),
  S("baby-care", "Baby Care", "शिशु देखभाल", "बाळाची काळजी", "🍼", "care", { en: "Diapers, baby food, wipes", hi: "डायपर, बेबी फूड, वाइप्स", mr: "डायपर, बेबी फूड, वाइप्स" }),
  S("personal-care", "Personal Care", "व्यक्तिगत देखभाल", "वैयक्तिक काळजी", "🧼", "care", { en: "Soap, cream, deo", hi: "साबुन, क्रीम, डियो", mr: "साबण, क्रीम, डिओ" }),
  S("oral-care", "Oral Care", "दंत देखभाल", "दंत आरोग्य", "🪥", "care", { en: "Toothpaste, brush", hi: "टूथपेस्ट, ब्रश", mr: "टूथपेस्ट, ब्रश" }),
  S("hair-care", "Hair Care", "बालों की देखभाल", "केसांची निगा", "💇", "care", { en: "Shampoo, hair oil", hi: "शैम्पू, बालों का तेल", mr: "शॅम्पू, केसांचे तेल" }),
  S("health-and-wellness", "Health & Wellness", "स्वास्थ्य और वेलनेस", "आरोग्य व वेलनेस", "💊", "care", { en: "Chyawanprash, ORS, balm", hi: "च्यवनप्राश, ओआरएस, बाम", mr: "च्यवनप्राश, ओआरएस, बाम" }),
  S("household-cleaning", "Household Cleaning", "घरेलू सफ़ाई", "घर स्वच्छता", "🧽", "home", { en: "Floor cleaner, dishwash", hi: "फ़र्श क्लीनर, डिशवॉश", mr: "फरशी क्लीनर, भांडी साबण" }),
  S("laundry", "Laundry", "कपड़े धुलाई", "कपडे धुलाई", "🧺", "home", { en: "Detergent, bar soap", hi: "डिटर्जेंट, कपड़े का साबुन", mr: "डिटर्जंट, कपड्यांचा साबण" }),
  S("kitchen-and-disposables", "Kitchen & Disposables", "रसोई और डिस्पोज़ेबल", "स्वयंपाकघर व डिस्पोजेबल", "🍽️", "home", { en: "Foil, garbage bags, matchbox", hi: "फ़ॉयल, कचरा बैग, माचिस", mr: "फॉइल, कचरा पिशव्या, काडेपेटी" }),
  S("pooja-items", "Pooja Items", "पूजा सामग्री", "पूजा साहित्य", "🪔", "more", { en: "Agarbatti, kapur, diya", hi: "अगरबत्ती, कपूर, दीया", mr: "अगरबत्ती, कापूर, पणती" }),
  S("pet-care", "Pet Care", "पालतू देखभाल", "पाळीव प्राणी निगा", "🐾", "more", { en: "Dog and cat food", hi: "कुत्ते-बिल्ली का खाना", mr: "कुत्रा-मांजर खाद्य" }),
  S("stationery-and-misc", "Stationery & Misc", "स्टेशनरी और अन्य", "स्टेशनरी व इतर", "✏️", "more", { en: "Pens, notebooks, batteries", hi: "पेन, कॉपी, बैटरी", mr: "पेन, वह्या, बॅटरी" }),
];

const BY_SLUG = new Map(GROCERY_SECTIONS.map((s) => [s.slug, s]));
const BY_NAME = new Map(GROCERY_SECTIONS.map((s) => [s.en.toLowerCase(), s]));

export function grocerySectionBySlug(slug: string | null | undefined): GrocerySection | null {
  return slug ? (BY_SLUG.get(slug) ?? null) : null;
}

/**
 * The section a product category stands for: by its seeded slug, else by name. 0247 reuses an
 * active category that already had the section's name ("Fruits", "Bakery") and names a clash
 * with a retired one "<name> (Grocery)", so both spellings resolve.
 */
export function grocerySectionForCategory(category: { slug?: string | null; name: string }): GrocerySection | null {
  const bySlug = grocerySectionBySlug(category.slug);
  if (bySlug) return bySlug;
  const name = category.name.toLowerCase().replace(/\s*\(grocery\)\s*$/, "");
  return BY_NAME.get(name) ?? null;
}

export function sectionName(section: Pick<GrocerySection, "en" | "hi" | "mr">, lang: Lang): string {
  return lang === "hi" ? section.hi : lang === "mr" ? section.mr : section.en;
}

export function sectionsInZone(zone: GroceryZoneKey): GrocerySection[] {
  return GROCERY_SECTIONS.filter((s) => s.zone === zone);
}

export function isGroceryShopType(type: string | null | undefined): boolean {
  return (GROCERY_SHOP_TYPES as readonly string[]).includes(type ?? "");
}

/**
 * Everyday words shoppers type in Roman letters, and the English item name the catalogue uses.
 * The product search already matches English, Hindi and Marathi names (product_local_names);
 * these fill the gap for transliterated Hindi / Marathi ("chawal" → rice).
 */
const ROMAN_WORDS: Readonly<Record<string, string>> = {
  chawal: "rice", chaval: "rice", tandul: "rice",
  atta: "atta", aata: "atta", kanik: "atta", gehu: "wheat", gahu: "wheat",
  jowar: "jowar", jwari: "jowar", bajra: "bajra", bajri: "bajra", nachni: "ragi",
  besan: "besan", maida: "maida", rava: "rava", sooji: "rava", suji: "rava",
  dal: "dal", daal: "dal", toor: "toor", tur: "toor", arhar: "toor", moong: "moong", mung: "moong", masoor: "masoor",
  chana: "chana", harbhara: "chana", rajma: "rajma", chole: "chickpea", kabuli: "chickpea",
  jeera: "cumin", jira: "cumin", jire: "cumin", rai: "mustard", mohri: "mustard", elaichi: "cardamom", velchi: "cardamom",
  laung: "clove", lavang: "clove", dalchini: "cinnamon", kalimirch: "black pepper", miri: "black pepper", tejpatta: "bay leaf", hing: "asafoetida",
  haldi: "turmeric", halad: "turmeric", mirchi: "chilli", tikhat: "chilli", dhania: "coriander", dhaniya: "coriander", kothimbir: "coriander",
  tel: "oil", tael: "oil", ghee: "ghee", tup: "ghee", toop: "ghee",
  badam: "almond", kaju: "cashew", kishmish: "raisin", manuka: "raisin", akhrot: "walnut", pista: "pistachio", khajur: "dates",
  chini: "sugar", cheeni: "sugar", sakhar: "sugar", namak: "salt", meeth: "salt", mith: "salt", gud: "jaggery", gul: "jaggery", shahad: "honey", madh: "honey",
  pyaz: "onion", pyaaz: "onion", kanda: "onion", aloo: "potato", alu: "potato", batata: "potato", tamatar: "tomato",
  bhindi: "okra", bhendi: "okra", baingan: "brinjal", vangi: "brinjal", gobi: "cauliflower", kobi: "cabbage", lauki: "bottle gourd", dudhi: "bottle gourd",
  karela: "bitter gourd", karle: "bitter gourd", matar: "peas", vatana: "peas", gajar: "carrot", adrak: "ginger", aale: "ginger", lahsun: "garlic", lasun: "garlic",
  palak: "spinach", methi: "fenugreek", pudina: "mint", kadipatta: "curry leaves", kadhipatta: "curry leaves",
  kela: "banana", keli: "banana", seb: "apple", aam: "mango", amba: "mango", santra: "orange", mosambi: "sweet lime", angoor: "grapes", draksh: "grapes", papita: "papaya", anar: "pomegranate", dalimb: "pomegranate",
  doodh: "milk", dudh: "milk", dahi: "curd", chaas: "buttermilk", taak: "buttermilk", makhan: "butter", loni: "butter", anda: "egg", ande: "egg", andi: "egg",
  pav: "pav", double_roti: "bread", khari: "khari",
  murgi: "chicken", machli: "fish", mase: "fish", gosht: "mutton",
  poha: "poha", pohe: "poha", chai: "tea", chaha: "tea", sharbat: "sharbat", pani: "water",
  achar: "pickle", lonche: "pickle", namkeen: "namkeen", farsan: "namkeen", chivda: "chivda", bhujia: "bhujia",
  sabun: "soap", saban: "soap", manjan: "toothpaste", kanghi: "comb",
  jhadu: "broom", jhaadu: "broom", kerosin: "kerosene", machis: "matchbox", kadepeti: "matchbox",
  agarbatti: "agarbatti", kapur: "camphor", kapoor: "camphor", diya: "diya", panti: "diya", vati: "wicks",
};

function normaliseWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * The words the product search should look for: the shopper's own words, each Roman-letter
 * everyday word replaced by the catalogue's English word ("kanda batata" → "onion potato").
 * Words not in the list (English, Hindi, Marathi, brands) pass through unchanged.
 */
export function expandGroceryQuery(query: string): string {
  return query
    .split(/\s+/)
    .map((w) => {
      const key = normaliseWord(w);
      return ROMAN_WORDS[key] ?? w;
    })
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** Sections whose name (any language) or example items contain the query — "Sections" chips on a search. */
export function matchSections(query: string, limit = 4): GrocerySection[] {
  // Each typed word counts if it, or its English form ("kanda" → onion), is in the section's text.
  const words = query
    .split(/\s+/)
    .map((w) => w.toLowerCase().trim())
    .filter((w) => w.length >= 2)
    .map((w) => [w, expandGroceryQuery(w).toLowerCase()]);
  if (!words.length) return [];
  const hay = (s: GrocerySection) =>
    [s.en, s.hi, s.mr, s.examples.en, s.examples.hi, s.examples.mr].join(" | ").toLowerCase();
  return GROCERY_SECTIONS.filter((s) => words.every((forms) => forms.some((f) => hay(s).includes(f)))).slice(0, limit);
}
