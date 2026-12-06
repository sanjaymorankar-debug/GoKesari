"use client";

/**
 * Blocking screen after sign-in (docs/seller-agreements-2026-11, brief §3): an existing shop whose owner has
 * not signed the current agreements (or must re-confirm Annexure A) sees this instead of Seller Central.
 * During the grace period the owner may postpone for the day; once it has passed there is no way round it
 * (and the shop takes no new orders) until they sign. My Agreements and the licence upload page stay open.
 */
import { useRouter } from "next/navigation";

import { AgreementsSigner } from "@/components/agreements/agreements-signer";
import { Alert, Button, Card } from "@/components/ui";
import { AGREEMENTS_LATER_COOKIE } from "@/lib/seller-agreements";

const istFmt = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " IST";

export function AgreementsGate({ shopId, shopName, graceUntil, overdue, reasonText }: { shopId: string; shopName: string; graceUntil: string | null; overdue: boolean; reasonText: string }) {
  const router = useRouter();
  function later() {
    // Until the end of today (IST) for this shop.
    const now = new Date();
    const istMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + (now.getUTCHours() * 60 + now.getUTCMinutes() >= 18 * 60 + 30 ? 2 : 1)) - 330 * 60_000);
    document.cookie = `${AGREEMENTS_LATER_COOKIE}=${shopId}; path=/shop; expires=${istMidnight.toUTCString()}; samesite=lax`;
    router.refresh();
  }
  return (
    <main className="min-h-screen bg-cream-50 px-4 py-6" data-testid="agreements-gate">
      <Card className="mx-auto max-w-2xl space-y-4 p-4 sm:p-5">
        <h1 className="text-xl font-semibold text-ink-900">Sign your shop agreements – {shopName}</h1>
        <p className="text-sm text-ink-700">{reasonText}</p>
        <p className="text-sm text-ink-700" lang="mr">आपल्या दुकानासाठी तयार केलेले करार वाचा, खालील चौकटीत खूण करा आणि स्वीकारा.</p>
        <p className="text-sm text-ink-700" lang="hi">अपनी दुकान के लिए तैयार अनुबंध पढ़ें, नीचे के बॉक्स पर टिक करें और स्वीकार करें।</p>
        {graceUntil ? (
          <Alert tone={overdue ? "danger" : "warning"}>
            {overdue ? (
              <>The grace period ended on <strong>{istFmt(graceUntil)}</strong>. {shopName} can&apos;t accept new orders until you sign.</>
            ) : (
              <>Please sign by <strong>{istFmt(graceUntil)}</strong>. After that {shopName} can&apos;t accept new orders until you sign.</>
            )}
          </Alert>
        ) : null}
        {/*
          Owner, 06-Dec-2026: accept right here with one tick box (and the name and the code) instead of opening another
          page. Before, "Review and sign" was a client-side link that kept this layout, so it seemed to do nothing.
        */}
        <AgreementsSigner apiBase={`/api/shops/${shopId}/agreements`} onSigned={() => router.refresh()} embedded />
        {!overdue ? (
          <Button variant="secondary" onClick={later} data-testid="agreements-later">
            Remind me later
          </Button>
        ) : null}
      </Card>
    </main>
  );
}
