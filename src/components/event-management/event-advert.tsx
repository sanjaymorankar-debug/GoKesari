import { Icon } from "@/components/board/icons";
import { Card } from "@/components/ui";
import { L, tr, type Lang } from "@/lib/board/i18n";

/**
 * Event Management advertisement (owner, 13-Dec-2026): shown on /category/EVENT_MANAGEMENT. Small photos of
 * the events the owner's pamphlets show, the occasions an event manager handles, and "contact the owner" for
 * every charge — the numbers are the ones printed on the pamphlets.
 */

/** From the Saptagiri Events / Giri Mandap Decorators pamphlets. */
export const EVENT_OWNER_PHONES = ["9822567413", "9850537244", "9096522525", "7744999973"] as const;
/** The Giri Mandap pamphlet shows WhatsApp on this number. */
export const EVENT_WHATSAPP = "9822567413";

const IMG = "/images/events";

interface Occasion {
  key: string;
  emoji: string;
  title: ReturnType<typeof L>;
  note: ReturnType<typeof L>;
  photo: string;
  alt: string;
}

const OCCASIONS: Occasion[] = [
  { key: "wedding", emoji: "💍", title: L("Weddings", "विवाह", "लग्न समारंभ"), note: L("Mandap, stage, entry and full decoration", "मंडप, स्टेज, प्रवेश द्वार और पूरी सजावट", "मंडप, स्टेज, प्रवेशद्वार आणि संपूर्ण सजावट"), photo: "tile-02", alt: "Wedding walkway with pink and teal drapes" },
  { key: "haldi", emoji: "🌼", title: L("Haldi & Sangeet", "हल्दी और संगीत", "हळद आणि संगीत"), note: L("Flower swing, colourful ceilings and seating", "फूलों का झूला, रंगीन छत और बैठक", "फुलांचा झोका, रंगीत छत आणि बैठक व्यवस्था"), photo: "giri-swing", alt: "Flower swing for a haldi function" },
  { key: "birthday", emoji: "🎂", title: L("Birthdays", "जन्मदिन", "वाढदिवस"), note: L("Stage, balloon decoration, chairs and tables", "स्टेज, बलून सजावट, कुर्सी और टेबल", "स्टेज, बलून सजावट, खुर्च्या आणि टेबल"), photo: "tile-04", alt: "Stage with steps and a white backdrop for a birthday programme" },
  { key: "anniversary", emoji: "🥂", title: L("Wedding anniversaries", "शादी की सालगिरह", "लग्नाचा वाढदिवस"), note: L("Stage, thrones, lights and flowers", "स्टेज, सिंहासन, लाइट और फूल", "स्टेज, सिंहासन, लाईट आणि फुले"), photo: "giri-thrones", alt: "Decorated thrones on a stage" },
  { key: "engagement", emoji: "💐", title: L("Engagement & Sagai", "सगाई", "साखरपुडा"), note: L("Stage backdrop, carpet and seating", "स्टेज बैकड्रॉप, कारपेट और बैठक", "स्टेज बॅकड्रॉप, कार्पेट आणि बैठक"), photo: "tile-07", alt: "Golden backdrop stage" },
  { key: "puja", emoji: "🪔", title: L("Puja & festivals", "पूजा और त्योहार", "पूजा आणि उत्सव"), note: L("Ganpati, Navratri, satyanarayan and jayanti set-ups", "गणपति, नवरात्रि, सत्यनारायण और जयंती की सजावट", "गणपती, नवरात्र, सत्यनारायण आणि जयंतीची सजावट"), photo: "tile-11", alt: "Festival stage with an idol" },
  { key: "opening", emoji: "🎀", title: L("Shop & office openings", "दुकान और ऑफिस उद्घाटन", "दुकान आणि कार्यालय उद्घाटन"), note: L("Balloon arch, entrance and red carpet", "बलून आर्च, प्रवेश और रेड कारपेट", "बलून आर्च, प्रवेशद्वार आणि रेड कार्पेट"), photo: "tile-09", alt: "Balloon arch at a shop entrance" },
  { key: "corporate", emoji: "🏢", title: L("Corporate events & seminars", "कॉर्पोरेट कार्यक्रम और सेमिनार", "कॉर्पोरेट कार्यक्रम आणि सेमिनार"), note: L("Chairs, stage, canopies and sound", "कुर्सियाँ, स्टेज, कैनोपी और साउंड", "खुर्च्या, स्टेज, कॅनोपी आणि साउंड"), photo: "tile-01", alt: "Rows of covered chairs facing a stage" },
  { key: "reception", emoji: "🍽️", title: L("Receptions & catering counters", "रिसेप्शन और कैटरिंग काउंटर", "रिसेप्शन आणि केटरिंग काउंटर"), note: L("Buffet counters and table covers", "बुफे काउंटर और टेबल कवर", "बुफे काउंटर आणि टेबल कव्हर"), photo: "tile-12", alt: "Lit buffet counters" },
];

/** The remaining photos, shown as a small-photo strip. */
const STRIP: { photo: string; alt: string }[] = [
  { photo: "tile-03", alt: "Folding canopies and stalls" },
  { photo: "tile-05", alt: "Pink and gold draped ceiling with a chandelier" },
  { photo: "tile-06", alt: "Lotus-pattern ceiling" },
  { photo: "tile-10", alt: "Colourful draped ceiling with a chandelier" },
];

const SERVICES: ReturnType<typeof L>[] = [
  L("Mandap", "मंडप", "मंडप"),
  L("Stage", "स्टेज", "स्टेज"),
  L("Balloon decoration", "बलून सजावट", "बलून डेकोरेशन"),
  L("Chairs & tables", "कुर्सी / टेबल", "खुर्ची / टेबल"),
  L("Lights", "लाइट", "लाईट"),
  L("Pandal shed", "पंडाल शेड", "पत्रा शेड"),
  L("Flower decoration", "फूलों की सजावट", "फ्लॉवर डेकोरेशन"),
  L("Generator & speakers", "जनरेटर और स्पीकर", "जनरेटर, स्पीकर्स"),
];

const T = {
  badge: L("Event management", "इवेंट मैनेजमेंट", "इव्हेंट मॅनेजमेंट"),
  title: L("Saptagiri Events Pvt. Ltd.", "सप्तगिरी इवेंट्स प्रा. लि.", "सप्तगिरी इव्हेंट्स प्रा. लि."),
  tagline: L(
    "One call for every occasion in your family: from a birthday at home to a wedding with hundreds of guests.",
    "आपके परिवार के हर अवसर के लिए एक ही फोन: घर के जन्मदिन से सैकड़ों मेहमानों की शादी तक।",
    "तुमच्या कुटुंबातील प्रत्येक प्रसंगासाठी एकच फोन: घरच्या वाढदिवसापासून शेकडो पाहुण्यांच्या लग्नापर्यंत.",
  ),
  servicesTitle: L("What we set up", "हम क्या लगाते हैं", "आम्ही काय उभारतो"),
  occasionsTitle: L("Occasions we handle", "हम किन अवसरों को संभालते हैं", "आम्ही कोणते प्रसंग सांभाळतो"),
  occasionsNote: L("And any other function where you need an event manager.", "और कोई भी दूसरा कार्यक्रम जहाँ आपको इवेंट मैनेजर चाहिए।", "आणि इतर कोणताही कार्यक्रम जिथे तुम्हाला इव्हेंट मॅनेजर हवा आहे."),
  photosTitle: L("From our events", "हमारे कार्यक्रमों से", "आमच्या कार्यक्रमांमधून"),
  chargesTitle: L("Charges: contact the owner", "शुल्क: मालिक से संपर्क करें", "दर: मालकांशी संपर्क साधा"),
  chargesNote: L(
    "The charge depends on your date, place and what you need. Call or message the owner for a quote.",
    "शुल्क आपकी तारीख, जगह और ज़रूरत पर निर्भर करता है। कोटेशन के लिए मालिक को फोन या मैसेज करें।",
    "दर तुमच्या तारखेवर, ठिकाणावर आणि गरजेवर अवलंबून असतो. दरासाठी मालकांना फोन किंवा मेसेज करा.",
  ),
  call: L("Call", "फोन करें", "फोन करा"),
  whatsapp: L("WhatsApp", "व्हाट्सऐप", "व्हॉट्सॲप"),
} as const;

function Photo({ name, alt, className }: { name: string; alt: string; className?: string }) {
  return <img src={`${IMG}/${name}.webp`} alt={alt} width={480} height={330} loading="lazy" className={className ?? "h-full w-full object-cover"} />;
}

/** The Event Management advertisement: services, occasions, small photos and who to call. */
export function EventAdvert({ lang = "en" }: { lang?: Lang }) {
  return (
    <div className="space-y-6" data-testid="event-advert">
      <section className="overflow-hidden rounded-3xl border border-kesari-300 bg-gradient-to-br from-kesari-50 via-white to-kesari-100 p-5 sm:p-7">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-kesari-700 px-3 py-1 text-xs font-semibold text-white">
          <Icon name="sparkles" size={14} /> {tr(T.badge, lang)}
        </span>
        <h2 className="mt-3 text-2xl font-extrabold text-ink-900 sm:text-3xl">{tr(T.title, lang)}</h2>
        <p className="mt-2 max-w-2xl text-base text-ink-800">{tr(T.tagline, lang)}</p>
        <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-ink-700">{tr(T.servicesTitle, lang)}</h3>
        <ul className="mt-2 flex flex-wrap gap-2">
          {SERVICES.map((s) => (
            <li key={s.en} className="rounded-full border border-kesari-300 bg-white px-3 py-1.5 text-sm font-medium text-ink-900">
              {tr(s, lang)}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="event-occasions">
        <h2 id="event-occasions" className="text-lg font-bold text-ink-900">
          {tr(T.occasionsTitle, lang)}
        </h2>
        <p className="mb-3 text-sm text-ink-700">{tr(T.occasionsNote, lang)}</p>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {OCCASIONS.map((o) => (
            <li key={o.key} data-testid="event-occasion" data-key={o.key} className="overflow-hidden rounded-2xl border border-[var(--gk-line)] bg-white">
              <div className="aspect-[4/3] w-full bg-cream-100">
                <Photo name={o.photo} alt={o.alt} />
              </div>
              <div className="p-3">
                <p className="text-base font-semibold leading-tight text-ink-900">
                  <span aria-hidden="true">{o.emoji} </span>
                  {tr(o.title, lang)}
                </p>
                <p className="mt-1 text-xs leading-snug text-ink-700">{tr(o.note, lang)}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="event-photos">
        <h2 id="event-photos" className="mb-2 text-lg font-bold text-ink-900">
          {tr(T.photosTitle, lang)}
        </h2>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STRIP.map((p) => (
            <li key={p.photo} className="aspect-square overflow-hidden rounded-xl border border-[var(--gk-line)] bg-cream-100">
              <Photo name={p.photo} alt={p.alt} />
            </li>
          ))}
        </ul>
      </section>

      <Card className="p-5" data-testid="event-contact">
        <h2 className="text-lg font-bold text-ink-900">{tr(T.chargesTitle, lang)}</h2>
        <p className="mt-1 text-sm text-ink-800">{tr(T.chargesNote, lang)}</p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {EVENT_OWNER_PHONES.map((n) => (
            <li key={n}>
              <a
                href={`tel:+91${n}`}
                data-testid="event-phone"
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-kesari-700 px-4 text-base font-bold text-white hover:bg-kesari-800"
              >
                <Icon name="phone" size={18} /> {tr(T.call, lang)} {n}
              </a>
            </li>
          ))}
        </ul>
        <a
          href={`https://wa.me/91${EVENT_WHATSAPP}`}
          data-testid="event-whatsapp"
          className="mt-2 flex min-h-12 items-center justify-center rounded-xl border-2 border-green-700 px-4 text-base font-bold text-green-800 hover:bg-green-50"
        >
          {tr(T.whatsapp, lang)} {EVENT_WHATSAPP}
        </a>
      </Card>
    </div>
  );
}
