import { redirect } from "next/navigation";

import { Card, EmptyState, Money, PageHeader, Section, StatusBadge } from "@/components/ui";
import { FillText } from "@/components/board/fill-text";
import { L, tr } from "@/lib/board/i18n";
import { shopOrderMoney } from "@/lib/delivery-fee-calc";
import { returnedDeliveryFees } from "@/server/services/delivery-fee-return";
import { getBoardLang } from "@/server/board-lang";
import { activeShop } from "@/server/active-shop";
import { getCurrentUser } from "@/server/authz/guards";
import { getRule } from "@/server/services/settings";
import { PERMISSIONS } from "@/server/authz/permissions";
import { requireSellerPagePermission } from "@/server/authz/seller-page";
import {
  getShopPendingPayable,
  listOrderFinancialsForShop,
  listShopSettlements,
  resolveCommissionRate,
} from "@/server/services/finance";
import { listShopsForOwner } from "@/server/services/shops";
import { listInvoicesForShop } from "@/server/services/invoices";
import { ShopPayoutStatements } from "@/components/shop-payout-statements";

export const metadata = { title: "Shop Finance" };
export const dynamic = "force-dynamic";

/** Module 6: Hindi / Marathi (English unchanged). `{x}` marks an amount or number. */
const T = {
  title: L("Finance", "फ़ाइनेंस", "फायनान्स"),
  description: L(
    "{shop} — commission {rate}% on goods; delivery fees go to the platform, which pays the rider.",
    "{shop} — सामान पर {rate}% कमीशन; डिलीवरी शुल्क प्लेटफ़ॉर्म को जाता है, जो राइडर को भुगतान करता है।",
    "{shop} — मालावर {rate}% कमिशन; डिलिव्हरी शुल्क प्लॅटफॉर्मकडे जाते, जो रायडरला पैसे देतो.",
  ),
  // docs/delivery-groups-2026-12: with the rule deliveryFees on.
  descriptionFees: L(
    "{shop} — commission {rate}% on goods. You keep the delivery fee when you deliver; with GoKesari delivery you pay only what the trip costs above it.",
    "{shop} — सामान पर {rate}% कमीशन। आप खुद डिलीवरी करें तो डिलीवरी शुल्क आपका; GoKesari डिलीवरी में आप सिर्फ़ शुल्क से ऊपर का खर्च देते हैं।",
    "{shop} — मालावर {rate}% कमिशन. तुम्ही स्वतः डिलिव्हरी केल्यास डिलिव्हरी शुल्क तुमचे; GoKesari डिलिव्हरीत शुल्कापेक्षा जास्त झालेला खर्चच तुम्ही देता.",
  ),
  notSettled: L("Not yet settled", "अभी सेटल नहीं हुआ", "अजून सेटल झाले नाही"),
  deliveredOrders: L("{n} delivered orders", "{n} डिलीवर हुए ऑर्डर", "{n} पोहोचलेल्या ऑर्डर"),
  goodsValue: L("Goods value", "सामान का मूल्य", "मालाचे मूल्य"),
  commission: L("Platform charges", "प्लेटफ़ॉर्म शुल्क", "प्लॅटफॉर्म शुल्क"),
  refundsAdj: L("Refunds / adjustments", "रिफंड / समायोजन", "परतावे / समायोजन"),
  refundsOther: L("refunds {refunds} · other {other}", "रिफंड {refunds} · अन्य {other}", "परतावे {refunds} · इतर {other}"),
  settlements: L("Settlements", "सेटलमेंट", "सेटलमेंट"),
  prepared: L(
    "Prepared weekly for orders delivered at least {n} days earlier, then paid to your bank account.",
    "कम से कम {n} दिन पहले डिलीवर हुए ऑर्डर के लिए हर हफ़्ते तैयार होता है, फिर आपके बैंक खाते में भेजा जाता है।",
    "किमान {n} दिवसांपूर्वी पोहोचलेल्या ऑर्डरसाठी दर आठवड्याला तयार होते, मग तुमच्या बँक खात्यात पाठवले जाते.",
  ),
  noSettlements: L("No settlements yet.", "अभी कोई सेटलमेंट नहीं।", "अजून सेटलमेंट नाही."),
  weekFrom: L("Week from {date}", "{date} से शुरू हफ़्ता", "{date} पासूनचा आठवडा"),
  settleLine: L("{n} orders · goods {goods} − platform charges {commission}", "{n} ऑर्डर · सामान {goods} − प्लेटफ़ॉर्म शुल्क {commission}", "{n} ऑर्डर · माल {goods} − प्लॅटफॉर्म शुल्क {commission}"),
  refundsPart: L(" · refunds {amount}", " · रिफंड {amount}", " · परतावे {amount}"),
  adjPart: L(" · adjustments {amount}", " · समायोजन {amount}", " · समायोजन {amount}"),
  paidRef: L(" · paid, ref {ref}", " · भुगतान हुआ, रेफ़ {ref}", " · पैसे दिले, संदर्भ {ref}"),
  delivered: L("Delivered orders", "डिलीवर हुए ऑर्डर", "पोहोचलेल्या ऑर्डर"),
  noDelivered: L("No delivered orders yet.", "अभी कोई ऑर्डर डिलीवर नहीं हुआ।", "अजून कोणतीही ऑर्डर पोहोचलेली नाही."),
  orderLine: L("goods {goods} · {rate}% platform charges {commission}", "सामान {goods} · {rate}% प्लेटफ़ॉर्म शुल्क {commission}", "माल {goods} · {rate}% प्लॅटफॉर्म शुल्क {commission}"),
  fromWallet: L(" (paid from wallet)", " (वॉलेट से चुकाया)", " (वॉलेटमधून भरले)"),
  // docs/delivery-groups-2026-12 — shown only for orders placed under the delivery-fee rules.
  ownDelivery: L("own delivery: customer's {fee} delivery fee is yours", "अपनी डिलीवरी: ग्राहक का {fee} डिलीवरी शुल्क आपका", "स्वतःची डिलिव्हरी: ग्राहकाचे {fee} डिलिव्हरी शुल्क तुमचे"),
  ownDeliveryCash: L("own delivery: {fee} delivery fee collected in cash", "अपनी डिलीवरी: {fee} डिलीवरी शुल्क नकद लिया", "स्वतःची डिलिव्हरी: {fee} डिलिव्हरी शुल्क रोख घेतले"),
  gkDelivery: L("GoKesari delivery: actual {actual} − customer paid {fee} = your share {share}", "GoKesari डिलीवरी: असल {actual} − ग्राहक ने दिए {fee} = आपका हिस्सा {share}", "GoKesari डिलिव्हरी: प्रत्यक्ष {actual} − ग्राहकाने दिले {fee} = तुमचा वाटा {share}"),
  gkDeliveryGst: L("GoKesari delivery: actual {actual} − customer paid {fee} + GST on delivery {gst} = you pay {share}", "GoKesari डिलीवरी: असल {actual} − ग्राहक ने दिए {fee} + डिलीवरी पर GST {gst} = आप देते हैं {share}", "GoKesari डिलिव्हरी: प्रत्यक्ष {actual} − ग्राहकाने दिले {fee} + डिलिव्हरीवरील GST {gst} = तुम्ही देता {share}"),
  platformFeeLine: L("customer's {fee} platform fee went to GoKesari (not from you)", "ग्राहक का {fee} प्लेटफ़ॉर्म शुल्क GoKesari को (आपसे नहीं)", "ग्राहकाचे {fee} प्लॅटफॉर्म शुल्क GoKesari ला (तुमच्याकडून नाही)"),
  // Owner 23-Dec-2026: what the shop receives for the order — goods − platform charges + delivery kept − delivery paid.
  feeReturned: L("{fee} delivery fee returned to the customer (from your payout)", "{fee} डिलीवरी शुल्क ग्राहक को लौटाया (आपके भुगतान से)", "{fee} डिलिव्हरी शुल्क ग्राहकाला परत (तुमच्या पेमेंटमधून)"),
  youReceive: L("you receive {net}", "आपको मिलेंगे {net}", "तुम्हाला मिळतील {net}"),
  settlementStatus: L("settlement {status}", "सेटलमेंट {status}", "सेटलमेंट {status}"),
  notYetSettled: L("not yet settled", "अभी सेटल नहीं हुआ", "अजून सेटल झाले नाही"),
  invoices: L("Invoices ({n})", "इनवॉइस ({n})", "इनव्हॉइस ({n})"),
  taxInvoice: L("tax invoice", "टैक्स इनवॉइस", "टॅक्स इनव्हॉइस"),
  billOfSupply: L("bill of supply", "बिल ऑफ़ सप्लाई", "बिल ऑफ सप्लाय"),
} as const;

/**
 * A shop owner's money view (NAV-010): what is owed for delivered orders not
 * yet settled, the commission rate that applies, per-order payable, and
 * weekly settlement statements with their bank references.
 */
export default async function ShopFinancePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  // D-130: an owner acting in another role is told why and offered the switch, not sent home.
  await requireSellerPagePermission(user, PERMISSIONS.SETTLEMENT_VIEW_OWN, "/shop/finance");

  const shops = await listShopsForOwner(user.id);
  if (shops.length === 0) redirect("/shop");
  const shop = await activeShop(shops);
  // Item B: live settlement hold (rule settlement.holdDays).
  const settlementHoldDays = (await getRule("settlement")).holdDays;
  const deliveryFeesOn = (await getRule("deliveryFees")).enabled;

  const [pending, rate, recent, settlements, invoices, lang] = await Promise.all([
    getShopPendingPayable(shop.id),
    resolveCommissionRate(shop),
    listOrderFinancialsForShop(shop.id, 30),
    listShopSettlements({ shopId: shop.id, limit: 30 }),
    listInvoicesForShop(shop.id, 50),
    getBoardLang(),
  ]);
  // docs/delivery-groups-2026-12: delivery fees the shop returned to customers ("Return delivery fee").
  const feeReturns = await returnedDeliveryFees(recent.map((r) => r.financial.orderId));

  return (
    <>
      <PageHeader
        title={tr(T.title, lang)}
        description={tr(deliveryFeesOn ? T.descriptionFees : T.description, lang).replace("{shop}", shop.name).replace("{rate}", (rate.rateBp / 100).toFixed(2))}
      />

      <section className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-ink-500">{tr(T.notSettled, lang)}</p>
          <p className="mt-1 text-xl font-bold text-ink-900"><Money paise={pending.netPaise} /></p>
          <p className="text-xs text-ink-500">{tr(T.deliveredOrders, lang).replace("{n}", String(pending.orders))}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-ink-500">{tr(T.goodsValue, lang)}</p>
          <p className="mt-1 text-xl font-bold text-ink-900"><Money paise={pending.goodsPaise} /></p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-ink-500">{tr(T.commission, lang)}</p>
          <p className="mt-1 text-xl font-bold text-ink-900"><Money paise={pending.commissionPaise} /></p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-ink-500">{tr(T.refundsAdj, lang)}</p>
          <p className="mt-1 text-xl font-bold text-ink-900">
            <Money paise={pending.refundsPaise + pending.adjustmentsPaise} />
          </p>
          <p className="text-xs text-ink-500">
            <FillText text={tr(T.refundsOther, lang)} parts={{ refunds: <Money paise={pending.refundsPaise} />, other: <Money paise={pending.adjustmentsPaise} /> }} />
          </p>
        </Card>
      </section>

      <Section id="settlements" title={tr(T.settlements, lang)}>
        <p className="mb-3 text-xs text-ink-500">
          {tr(T.prepared, lang).replace("{n}", String(settlementHoldDays))}
        </p>
        {settlements.length === 0 ? (
          <EmptyState title={tr(T.noSettlements, lang)} />
        ) : (
          <Card className="divide-y divide-cream-100">
            {settlements.map(({ settlement: s }) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                <div>
                  <p className="font-medium text-ink-900">{tr(T.weekFrom, lang).replace("{date}", String(s.periodStart))}</p>
                  <p className="text-xs text-ink-500">
                    <FillText
                      text={tr(T.settleLine, lang).replace("{n}", String(s.orderCount))}
                      parts={{ goods: <Money paise={s.goodsPaise} />, commission: <Money paise={s.commissionPaise} /> }}
                    />
                    {s.refundsPaise !== 0 ? <FillText text={tr(T.refundsPart, lang)} parts={{ amount: <Money paise={s.refundsPaise} /> }} /> : null}
                    {s.adjustmentsPaise !== 0 ? <FillText text={tr(T.adjPart, lang)} parts={{ amount: <Money paise={s.adjustmentsPaise} /> }} /> : null}
                    {s.paymentReference ? tr(T.paidRef, lang).replace("{ref}", s.paymentReference) : ""}
                    {s.failureReason ? ` · ${s.failureReason}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={s.status} />
                  <span className="font-semibold"><Money paise={s.netPayablePaise} /></span>
                </div>
              </div>
            ))}
          </Card>
        )}
      </Section>

      {/* batch-2026-10 WS-E: automated payout statements and GoKesari's fee invoices. */}
      <ShopPayoutStatements shopId={shop.id} />

      <Section title={tr(T.delivered, lang)}>
        {recent.length === 0 ? (
          <EmptyState title={tr(T.noDelivered, lang)} />
        ) : (
          <Card className="divide-y divide-cream-100">
            {recent.map(({ financial: f, orderNumber, settlementStatus, delivery: d, paymentMethod }) => (
              <div key={f.orderId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                <span>
                  {orderNumber}
                  <span className="ml-2 text-xs text-ink-500">
                    <FillText
                      text={tr(T.orderLine, lang).replace("{rate}", (f.commissionRateBp / 100).toFixed(2))}
                      parts={{ goods: <Money paise={f.goodsPaise} />, commission: <Money paise={f.commissionPaise} /> }}
                    />
                    {f.commissionCollection === "SHOP_WALLET" ? tr(T.fromWallet, lang) : ""}
                  </span>
                  {d?.settledAt ? (
                    <span className="block text-xs text-ink-500" data-testid="delivery-lines">
                      {d.deliveredBy === "SHOP" ? (
                        <FillText text={tr(paymentMethod === "COD" ? T.ownDeliveryCash : T.ownDelivery, lang)} parts={{ fee: <Money paise={d.customerDeliveryFeePaise} /> }} />
                      ) : d.actualDeliveryCostPaise != null && (d.deliveredBy === "GOKESARI_RIDER" || d.deliveredBy === "COURIER") ? (
                        <FillText
                          text={tr(d.shopDeliveryGstPaise ? T.gkDeliveryGst : T.gkDelivery, lang)}
                          parts={{ actual: <Money paise={d.actualDeliveryCostPaise ?? 0} />, fee: <Money paise={d.customerDeliveryFeePaise} />, gst: <Money paise={d.deliveryGstPaise ?? 0} />, share: <Money paise={(d.shopSharePaise ?? 0) + (d.shopDeliveryGstPaise ?? 0)} /> }}
                        />
                      ) : null}
                      {d.deliveredBy === "SHOP" || (d.actualDeliveryCostPaise != null && d.deliveredBy !== "NONE") ? " · " : ""}
                      <FillText text={tr(T.platformFeeLine, lang)} parts={{ fee: <Money paise={d.platformFeePaise} /> }} />
                      {feeReturns.has(f.orderId) ? (
                        <span className="block" data-testid="delivery-fee-returned-line">
                          <FillText text={tr(T.feeReturned, lang)} parts={{ fee: <Money paise={feeReturns.get(f.orderId)!} /> }} />
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-ink-500">
                    {settlementStatus ? tr(T.settlementStatus, lang).replace("{status}", settlementStatus.toLowerCase()) : tr(T.notYetSettled, lang)}
                  </span>
                  <span className="font-semibold" data-testid="order-net">
                    <FillText
                      text={tr(T.youReceive, lang)}
                      parts={{
                        net: (
                          <Money
                            paise={d?.settledAt ? shopOrderMoney({ goodsPaise: f.goodsPaise, commissionPaise: f.commissionPaise, deliveredBy: d.deliveredBy, customerDeliveryFeePaise: d.customerDeliveryFeePaise, shopSharePaise: d.shopSharePaise, shopDeliveryGstPaise: d.shopDeliveryGstPaise }).netPaise - (feeReturns.get(f.orderId) ?? 0) : f.shopPayablePaise}
                          />
                        ),
                      }}
                    />
                  </span>
                </span>
              </div>
            ))}
          </Card>
        )}
      </Section>

      {/* NEW-007: the shop's invoices for delivered orders. */}
      {invoices.length > 0 ? (
        <Section id="invoices" title={tr(T.invoices, lang).replace("{n}", String(invoices.length))}>
          <Card className="divide-y divide-cream-200" data-testid="shop-invoices">
            {invoices.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span>
                  <a href={`/invoices/${inv.id}`} className="font-medium text-kesari-700 hover:underline">
                    {inv.invoiceNumber}
                  </a>
                  <span className="text-ink-500">
                    {" "}
                    · {inv.kind === "TAX_INVOICE" ? tr(T.taxInvoice, lang) : tr(T.billOfSupply, lang)} ·{" "}
                    {inv.issuedAt.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <Money paise={inv.totalPaise} />
                  <a href={`/api/invoices/${inv.id}/pdf`} className="text-xs font-medium text-kesari-700 hover:underline">
                    PDF
                  </a>
                </span>
              </div>
            ))}
          </Card>
        </Section>
      ) : null}
    </>
  );
}
