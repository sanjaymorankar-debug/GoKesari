/**
 * docs/service-booking-2026-12 (flag service_booking_enabled): "Book an appointment" at the top of a service or
 * consultant shop's page. Each service opens the existing time-slot booking (/consult/<slug>?service=<id>).
 * A shop that has not set up appointments yet is booked by phone / WhatsApp.
 */
import Link from "next/link";

import { Icon } from "@/components/board/icons";
import { Card } from "@/components/ui";
import { tr, type Lang } from "@/lib/board/i18n";
import { CONSULT_MODE_LABELS } from "@/lib/consult/constants";
import type { ShopBookingSummary } from "@/server/consult/shop-booking";

function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: paise % 100 === 0 ? 0 : 2 })}`;
}

function duration(minutes: number, lang: Lang): string {
  if (minutes < 60) return `${minutes} ${tr({ en: "min", hi: "मिनट", mr: "मिनिटे" }, lang)}`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = `${h} ${tr({ en: h === 1 ? "hour" : "hours", hi: "घंटे", mr: "तास" }, lang)}`;
  return m ? `${hours} ${m} ${tr({ en: "min", hi: "मिनट", mr: "मिनिटे" }, lang)}` : hours;
}

export function ShopBookingCard({
  summary,
  slug,
  phone,
  whatsapp,
  lang,
}: {
  summary: ShopBookingSummary;
  slug: string;
  phone: string | null;
  whatsapp: string | null;
  lang: Lang;
}) {
  const L3 = (en: string, hi: string, mr: string) => tr({ en, hi, mr }, lang);
  const live = summary.state === "LIVE";
  return (
    <Card className="mb-4 p-4 sm:p-5" data-testid="shop-booking">
      <div className="flex items-center gap-2">
        <Icon name="calendar-days" size={20} />
        <h2 className="text-lg font-semibold text-ink-900">{L3("Book an appointment", "अपॉइंटमेंट बुक करें", "अपॉइंटमेंट बुक करा")}</h2>
      </div>
      {live ? (
        <>
          <p className="mt-1 text-sm text-ink-600">
            {L3("Choose a service, then a day and time that suits you.", "सेवा चुनें, फिर अपनी सुविधा का दिन और समय।", "सेवा निवडा, मग तुमच्या सोयीचा दिवस आणि वेळ.")}
          </p>
          <ul className="mt-3 divide-y divide-cream-200 rounded-xl border border-cream-200" data-testid="shop-booking-services">
            {summary.services.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink-900">{s.name}</p>
                  <p className="text-sm text-ink-600">
                    {duration(s.durationMinutes, lang)}
                    {" · "}
                    {s.feeType === "FREE"
                      ? L3("Free", "मुफ़्त", "मोफत")
                      : s.feeType === "DEPOSIT"
                        ? `${rupees(s.feePaise)} (${L3("advance", "अग्रिम", "आगाऊ")} ${rupees(s.depositPaise)})`
                        : rupees(s.feePaise)}
                    {s.modes.length > 0 ? ` · ${s.modes.map((m) => tr(CONSULT_MODE_LABELS[m], lang)).join(", ")}` : null}
                  </p>
                  {s.description ? <p className="mt-0.5 line-clamp-2 text-xs text-ink-500">{s.description}</p> : null}
                </div>
                <Link
                  prefetch={false}
                  href={`/consult/${slug}?service=${s.id}`}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-kesari-600 px-4 text-sm font-semibold text-white hover:bg-kesari-700"
                  data-testid="shop-booking-book"
                >
                  {L3("Book", "बुक करें", "बुक करा")}
                </Link>
              </li>
            ))}
          </ul>
          <Link prefetch={false} href={`/consult/${slug}`} className="mt-3 inline-block text-sm font-medium text-kesari-700 hover:underline">
            {L3("See all free times →", "सभी खाली समय देखें →", "सर्व मोकळ्या वेळा पाहा →")}
          </Link>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-ink-600" data-testid="shop-booking-by-phone">
            {L3(
              "This shop takes bookings by phone for now. Call or message to fix a time.",
              "यह दुकान अभी फ़ोन पर बुकिंग लेती है। समय तय करने के लिए कॉल या मैसेज करें।",
              "हे दुकान सध्या फोनवर बुकिंग घेते. वेळ ठरवण्यासाठी कॉल किंवा मेसेज करा.",
            )}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a
              href={phone ? `tel:${phone}` : `/shops/${slug}/contact`}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-kesari-600 text-sm font-semibold text-white"
            >
              <Icon name="phone" size={20} /> {L3("Call to book", "कॉल करके बुक करें", "कॉल करून बुक करा")}
            </a>
            {whatsapp ? (
              <a
                href={`https://wa.me/${whatsapp.replace(/[^0-9]/g, "")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-cream-200 bg-white text-sm font-semibold text-leaf-800"
              >
                <Icon name="message-circle" size={20} /> WhatsApp
              </a>
            ) : (
              <a
                href={`/shops/${slug}/contact`}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-cream-200 bg-white text-sm font-semibold text-ink-800"
              >
                <Icon name="message-circle" size={20} /> {L3("Message", "मैसेज", "मेसेज")}
              </a>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
