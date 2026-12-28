import { LanguageSwitch } from "@/components/board/board-header";
import { BrandTagline, BrandWordmark } from "@/components/brand-wordmark";
import { FooterColumns, type FooterColumn } from "@/components/footer-columns";
import { LANG_TAG, tr, UI, type Lang } from "@/lib/board/i18n";
import { HOME } from "@/lib/home-i18n";
import { LEGAL_ENTITY } from "@/lib/legal-docs";
import { PLACES, placePath } from "@/lib/places";

/**
 * Site footer (docs/homepage-uiux-2026-10, F5): four labelled columns —
 * Company, Make Money, Support, Legal — that fold into accordions on phones,
 * then a bottom bar with the language switch and the company line
 * (legal name and GSTIN). Every page keeps the same links it had.
 */
/** docs/ux-audit-2026-11 (A8): `hideDrafts` leaves out documents still in draft (the Social Welfare Policy). */
export function SiteFooter({ lang = "en", hideDrafts = false }: { lang?: Lang; hideDrafts?: boolean }) {
  const columns: FooterColumn[] = [
    {
      key: "company",
      title: tr(HOME.footerCompany, lang),
      links: [
        { href: "/about", label: tr(HOME.aboutUs, lang) },
        { href: "/contact", label: tr(HOME.contactUs, lang) },
        // docs/seo-2026-12: the area pages, reachable from every page.
        ...PLACES.map((p) => ({ href: placePath(p), label: tr({ en: `Shops in ${p.name.en}, ${p.city.en}`, hi: `${p.name.hi}, ${p.city.hi} की दुकानें`, mr: `${p.name.mr}, ${p.city.mr} मधील दुकाने` }, lang) })),
        ...(hideDrafts ? [] : [{ href: "/legal/social-welfare-policy", label: tr(HOME.socialWelfarePolicy, lang) }]),
      ],
    },
    {
      key: "make-money",
      title: tr(HOME.footerMakeMoney, lang),
      links: [
        { href: "/sell", label: tr(HOME.sellOnGoKesari, lang) },
        { href: "/delivery-partner/apply", label: tr(HOME.becomeDeliveryPartner, lang) },
        { href: "/franchise", label: "Franchise" },
        { href: "/app", label: "Get the app" },
        { href: "/legal/seller-terms", label: tr(HOME.sellerTerms, lang) },
      ],
    },
    {
      key: "support",
      title: tr(HOME.footerSupport, lang),
      links: [
        { href: "/support", label: tr(HOME.help, lang) },
        { href: "/grievance", label: tr(HOME.fileComplaint, lang) },
        { href: "/legal/grievance-redressal", label: tr(HOME.grievanceRedressal, lang) },
      ],
    },
    {
      key: "legal",
      title: tr(HOME.footerLegal, lang),
      links: [
        { href: "/legal/privacy-policy", label: tr(HOME.privacyPolicy, lang) },
        { href: "/legal/terms", label: tr(HOME.terms, lang) },
        { href: "/legal/refund-policy", label: tr(HOME.refundPolicy, lang) },
        { href: "/legal/shipping-policy", label: tr(HOME.shippingPolicy, lang) },
        { href: "/legal/cookie-policy", label: tr(HOME.cookiePolicy, lang) },
        { href: "/legal/subscription-terms", label: tr(HOME.subscriptionTerms, lang) },
        { href: "/legal/wallet-terms", label: tr(HOME.walletTerms, lang) },
        { href: "/legal/voucher-terms", label: tr(HOME.voucherTerms, lang) },
      ],
    },
  ];

  return (
    <footer lang={LANG_TAG[lang]} className="border-t border-cream-200 bg-white" data-testid="site-footer">
      <div className="mx-auto max-w-6xl px-4 pb-4 pt-5 sm:px-6 lg:pt-8">
        <FooterColumns columns={columns} />
        {/* Language row, then the company line on its own row: the full line ("… gokesari.com a unit of © …")
            needs ~990px, more than is left beside the language buttons, so on desktop it sits below them
            on one line (lg:whitespace-nowrap); on phones it wraps. */}
        <div className="mt-4 flex flex-col items-center gap-3 border-t border-cream-200 pt-4 lg:mt-6">
          <div className="flex items-center gap-2" data-testid="footer-language">
            <span className="text-sm font-semibold text-ink-700">{tr(UI.language, lang)}</span>
            <LanguageSwitch lang={lang} variant="buttons" />
          </div>
          <p className="text-center text-xs leading-snug text-ink-600 lg:whitespace-nowrap" data-testid="footer-company-line">
            <BrandWordmark className="text-xs" /> · <BrandTagline className="text-xs" /> · gokesari.com a unit of © {LEGAL_ENTITY.legalName} · GSTIN {LEGAL_ENTITY.gstin}
          </p>
        </div>
      </div>
    </footer>
  );
}
