import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { JsonLd } from "@/components/json-ld";
import { ShopGrid } from "@/components/shop-grid";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { LANG_TAG, tr } from "@/lib/board/i18n";
import { isGroceryShopType } from "@/lib/grocery/sections";
import { findPlace, placePath } from "@/lib/places";
import { pageMeta } from "@/lib/seo";
import { shopTypeLabel } from "@/lib/shop-types";
import { breadcrumbLd, shopListLd } from "@/lib/structured-data";
import { getBoardLang } from "@/server/board-lang";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { listPlaceShops } from "@/server/services/places";
import { loadShopTypeRegistry } from "@/server/services/shop-types";
import { uxAuditFlags } from "@/server/ux-audit/flags";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ place: string }> };

/** Once per request: the title and the page need the same list. */
const load = cache(async (slug: string) => {
  const place = findPlace(slug);
  if (!place) return null;
  await loadShopTypeRegistry();
  const found = await listPlaceShops(place);
  const types = [...new Set([...found.core, ...found.near].map((s) => s.shopType))];
  return { place, ...found, types };
});

export async function generateMetadata({ params }: Props) {
  const data = await load((await params).place);
  if (!data) return { title: "Area" };
  const where = `${data.place.name.en}, ${data.place.city.en}`;
  const kinds = [...new Set(data.types.map((t) => shopTypeLabel(t)))].slice(0, 2).join(", ");
  return pageMeta({
    path: placePath(data.place),
    title: `Local shops in ${where}`,
    description: `Local shops in and near ${where}${kinds ? `: ${kinds} and more` : ""}. See products, prices and hours, and order for delivery or pickup.`,
    index: data.core.length > 0,
  });
}

/** docs/seo-2026-12: the shops of one area, for people who search for shops there. */
export default async function PlacePage({ params }: Props) {
  const [data, lang, ux, grocerySections] = await Promise.all([params.then((p) => load(p.place)), getBoardLang(), uxAuditFlags(), isFeatureEnabled("grocery_sections_enabled")]);
  if (!data) notFound();
  const { place, core, near, types } = data;
  const L3 = (en: string, hi: string, mr: string) => tr({ en, hi, mr }, lang);
  const [name, city] = [tr(place.name, lang), tr(place.city, lang)];
  const all = [...core, ...near];
  const delivering = all.filter((s) => s.deliveryAvailable).length;

  const goods = new Map<string, string>();
  for (const type of types) {
    if (grocerySections && isGroceryShopType(type)) goods.set("/grocery", L3("Groceries", "किराना", "किराणा"));
    else goods.set(`/category/${type}`, shopTypeLabel(type));
  }

  return (
    <div lang={LANG_TAG[lang]} data-testid="place-page">
      <JsonLd
        nodes={[
          breadcrumbLd([{ name: "Shops", path: "/shops" }, { name: `${place.name.en}, ${place.city.en}`, path: placePath(place) }]),
          ...(all.length ? [shopListLd(`Local shops in ${place.name.en}, ${place.city.en}`, all)] : []),
        ]}
      />
      <PageHeader
        title={L3(`Local shops in ${name}, ${city}`, `${name}, ${city} की स्थानीय दुकानें`, `${name}, ${city} मधील स्थानिक दुकाने`)}
        description={
          all.length === 0
            ? L3("No shop is open here on GoKesari yet.", "यहाँ GoKesari पर अभी कोई दुकान नहीं है।", "येथे GoKesari वर अजून एकही दुकान नाही.")
            : L3(
                `${core.length} in ${name} and ${near.length} more within ${place.nearKm} km. ${delivering} of them deliver; you can also collect from the shop.`,
                `${name} में ${core.length} और ${place.nearKm} किमी के भीतर ${near.length} और। इनमें से ${delivering} घर तक पहुँचाती हैं; आप दुकान से भी ले सकते हैं।`,
                `${name} मध्ये ${core.length} आणि ${place.nearKm} किमीच्या आत आणखी ${near.length}. त्यांपैकी ${delivering} घरपोच देतात; तुम्ही दुकानातूनही घेऊ शकता.`,
              )
        }
      />

      {core.length > 0 ? (
        <section aria-labelledby="place-core" className="mb-8" data-testid="place-core">
          <h2 id="place-core" className="mb-3 text-lg font-semibold text-ink-900">{L3(`Shops in ${name}`, `${name} की दुकानें`, `${name} मधील दुकाने`)}</h2>
          <ShopGrid shops={core} viewToggle={false} hoursNotSet={ux.hoursNotSet} />
        </section>
      ) : null}

      {near.length > 0 ? (
        <section aria-labelledby="place-near" className="mb-8" data-testid="place-near">
          <h2 id="place-near" className="mb-3 text-lg font-semibold text-ink-900">{L3(`More shops near ${name}`, `${name} के पास और दुकानें`, `${name} जवळची आणखी दुकाने`)}</h2>
          <ShopGrid shops={near} viewToggle={false} hoursNotSet={ux.hoursNotSet} />
        </section>
      ) : null}

      {goods.size > 0 ? (
        <section aria-labelledby="place-goods" className="mb-8" data-testid="place-goods">
          <h2 id="place-goods" className="mb-3 text-lg font-semibold text-ink-900">{L3("What these shops sell", "ये दुकानें क्या बेचती हैं", "ही दुकाने काय विकतात")}</h2>
          <ul className="flex flex-wrap gap-2">
            {[...goods].map(([href, label]) => (
              <li key={href}>
                <Link href={href} className="inline-flex min-h-11 items-center rounded-full border border-cream-200 bg-white px-4 text-sm font-medium text-ink-900 hover:border-kesari-300">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Card className="mb-8 p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-ink-900">{L3("How ordering works", "ऑर्डर कैसे करें", "ऑर्डर कशी करायची")}</h2>
        <p className="mt-2 text-sm text-ink-600">
          {L3(
            "Open a shop, add what you need and place the order. The shop packs it, and you choose home delivery where the shop offers it, or collect it yourself. Each shop sets its own prices, opening hours and delivery area.",
            "दुकान खोलें, ज़रूरत की चीज़ें जोड़ें और ऑर्डर दें। दुकान सामान पैक करती है। जहाँ दुकान सुविधा देती है वहाँ होम डिलीवरी चुनें, या खुद ले जाएँ। हर दुकान के दाम, समय और डिलीवरी क्षेत्र अपने होते हैं।",
            "दुकान उघडा, हव्या त्या वस्तू जोडा आणि ऑर्डर द्या. दुकान सामान पॅक करते. दुकान सुविधा देत असेल तेथे घरपोच निवडा किंवा स्वतः घेऊन जा. प्रत्येक दुकानाचे दर, वेळ आणि डिलिव्हरी क्षेत्र वेगळे असते.",
          )}
        </p>
        <h2 className="mt-6 text-lg font-semibold text-ink-900">{L3(`Do you have a shop in ${name}?`, `क्या ${name} में आपकी दुकान है?`, `${name} मध्ये तुमचे दुकान आहे का?`)}</h2>
        <p className="mb-3 mt-2 text-sm text-ink-600">
          {L3("List it on GoKesari and take orders from people nearby.", "उसे GoKesari पर जोड़ें और आसपास के लोगों से ऑर्डर लें।", "ते GoKesari वर जोडा आणि जवळच्या लोकांकडून ऑर्डर घ्या.")}
        </p>
        <LinkButton href="/sell">{L3("Sell on GoKesari", "GoKesari पर बेचें", "GoKesari वर विक्री करा")}</LinkButton>
      </Card>
    </div>
  );
}
