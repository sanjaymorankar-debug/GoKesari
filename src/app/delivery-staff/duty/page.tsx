import { notFound, redirect } from "next/navigation";

import { StaffDutySwitch } from "@/components/staff-duty/staff-duty-switch";
import { L, tr } from "@/lib/board/i18n";
import { getBoardLang } from "@/server/board-lang";
import { getCurrentUser } from "@/server/authz/guards";
import { getMyDuty } from "@/server/delivery/staff-duty";

export const metadata = { title: "My duty", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const T = {
  title: L("My duty", "मेरी ड्यूटी", "माझी ड्युटी"),
  intro: L(
    "Go on duty when you are ready to deliver for your shop. The shop sees you as available only while you are on duty.",
    "जब आप दुकान के लिए डिलीवरी करने को तैयार हों तब ड्यूटी पर आएँ। दुकान आपको तभी उपलब्ध देखती है जब आप ड्यूटी पर हों।",
    "दुकानासाठी डिलिव्हरी करायला तयार असाल तेव्हा ड्युटीवर या. तुम्ही ड्युटीवर असतानाच दुकान तुम्हाला उपलब्ध म्हणून पाहते.",
  ),
  needsMobile: L(
    "Sign in with the mobile number your shop saved for you (the code comes by SMS) to use this page.",
    "यह पेज इस्तेमाल करने के लिए उस मोबाइल नंबर से साइन इन करें जो आपकी दुकान ने सेव किया है (कोड SMS से आएगा)।",
    "हे पान वापरण्यासाठी तुमच्या दुकानाने सेव केलेल्या मोबाइल नंबरने साइन इन करा (कोड SMS ने येईल).",
  ),
  notLinked: L(
    "No shop has saved this mobile number as a delivery person. Ask the shop owner to add you under Delivery staff with this number.",
    "किसी दुकान ने यह मोबाइल नंबर डिलीवरी करने वाले के रूप में सेव नहीं किया है। दुकान मालिक से कहें कि वे इसी नंबर से आपको डिलीवरी स्टाफ में जोड़ें।",
    "कोणत्याही दुकानाने हा मोबाइल नंबर डिलिव्हरी करणारी व्यक्ती म्हणून सेव केलेला नाही. दुकान मालकाला या नंबरने तुम्हाला डिलिव्हरी कर्मचाऱ्यांमध्ये जोडायला सांगा.",
  ),
} as const;

/**
 * docs/shop-staff-duty-2026-11 (rule shopStaffDuty): a shop's own delivery person's phone page — the
 * On duty / Off duty switch. Signed in with the mobile the shop saved; 404 while the rule is off.
 */
export default async function StaffDutyPage() {
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?callbackUrl=${encodeURIComponent("/delivery-staff/duty")}`);
  const [view, lang] = await Promise.all([getMyDuty(user.id), getBoardLang()]);
  if (!view.enabled) notFound();

  return (
    <div className="mx-auto max-w-md space-y-4 px-1 py-2">
      <div>
        <h1 className="text-xl font-bold text-ink-900">{tr(T.title, lang)}</h1>
        <p className="mt-1 text-sm text-ink-600">{tr(T.intro, lang)}</p>
      </div>
      {view.needsMobile ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="staff-duty-needs-mobile">
          {tr(T.needsMobile, lang)}
        </p>
      ) : !view.linked ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="staff-duty-not-linked">
          {tr(T.notLinked, lang)}
        </p>
      ) : (
        <StaffDutySwitch
          lang={lang}
          initial={{
            onDuty: view.onDuty,
            onDutySince: view.onDutySince,
            lastLocationAt: view.lastLocationAt,
            autoOff: view.autoOff,
            maxLocationAgeMinutes: view.maxLocationAgeMinutes,
            shops: view.shops.map((s) => ({ staffId: s.staffId, shopName: s.shopName })),
          }}
        />
      )}
    </div>
  );
}
