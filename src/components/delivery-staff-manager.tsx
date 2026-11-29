"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, inputClass } from "@/components/ui";
import { errorText } from "@/lib/board/error-text";
import { L, tr, type Lang } from "@/lib/board/i18n";

/** Module 6: Hindi / Marathi (English unchanged). */
const T = {
  addTitle: L("Add a delivery person", "डिलीवरी करने वाला व्यक्ति जोड़ें", "डिलिव्हरी करणारी व्यक्ती जोडा"),
  addFailed: L("Could not add them.", "जोड़ा नहीं जा सका।", "जोडता आले नाही."),
  added: L("{name} added.", "{name} जुड़ गए।", "{name} जोडले."),
  name: L("Name", "नाम", "नाव"),
  mobile: L("Mobile number", "मोबाइल नंबर", "मोबाइल नंबर"),
  mobilePh: L("10-digit mobile", "10 अंकों का मोबाइल", "10 अंकी मोबाइल"),
  add: L("Add", "जोड़ें", "जोडा"),
  none: L("No delivery people yet", "अभी कोई डिलीवरी करने वाला नहीं", "अजून डिलिव्हरी करणारे कोणी नाही"),
  noneText: L(
    "Add the people who deliver for your shop. You choose one when you mark an order ready for your own delivery.",
    "अपनी दुकान के लिए डिलीवरी करने वालों को जोड़ें। अपनी डिलीवरी के लिए ऑर्डर तैयार मार्क करते समय आप उनमें से एक चुनेंगे।",
    "तुमच्या दुकानासाठी डिलिव्हरी करणाऱ्यांना जोडा. स्वतःच्या डिलिव्हरीसाठी ऑर्डर तयार म्हणून नोंदवताना तुम्ही त्यांच्यापैकी एक निवडाल.",
  ),
  saveFailed: L("Could not save.", "सहेजा नहीं जा सका।", "जतन करता आले नाही."),
  save: L("Save", "सहेजें", "जतन करा"),
  cancel: L("Cancel", "रद्द करें", "रद्द करा"),
  deactivated: L("deactivated", "निष्क्रिय", "निष्क्रिय"),
  edit: L("Edit", "बदलें", "बदला"),
  deactivate: L("Deactivate", "निष्क्रिय करें", "निष्क्रिय करा"),
  reactivate: L("Reactivate", "फिर से सक्रिय करें", "पुन्हा सक्रिय करा"),
  // docs/shop-staff-duty-2026-11 (rule shopStaffDuty)
  onDuty: L("On duty", "ड्यूटी पर", "ड्युटीवर"),
  offDuty: L("Off duty", "ड्यूटी से बाहर", "ड्युटीबाहेर"),
  stale: L("On duty — location stopped", "ड्यूटी पर — लोकेशन रुकी", "ड्युटीवर — लोकेशन थांबले"),
  since: L("since {time}", "{time} से", "{time} पासून"),
  locationAgo: L("location {n} min ago", "लोकेशन {n} मिनट पहले", "लोकेशन {n} मिनिटांपूर्वी"),
  autoOff: L("taken off duty: location stopped", "लोकेशन रुकने से ड्यूटी से हटाए गए", "लोकेशन थांबल्याने ड्युटीबाहेर"),
  onDutyNow: L("On duty now: {n} of {total}", "अभी ड्यूटी पर: {total} में से {n}", "आत्ता ड्युटीवर: {total} पैकी {n}"),
  selfHint: L(
    "Your delivery people go on duty themselves: on their phone they sign in with the mobile number you saved here and open {url}. Going on duty needs their location; if it stops for {n} minutes they go off duty automatically.",
    "आपके डिलीवरी वाले खुद ड्यूटी पर आते हैं: अपने फ़ोन पर यहाँ सेव किए मोबाइल नंबर से साइन इन करके {url} खोलें। ड्यूटी पर आने के लिए उनकी लोकेशन चाहिए; {n} मिनट तक लोकेशन न मिले तो वे अपने आप ड्यूटी से हट जाते हैं।",
    "तुमचे डिलिव्हरी करणारे स्वतः ड्युटीवर येतात: त्यांच्या फोनवर इथे सेव केलेल्या मोबाइल नंबरने साइन इन करून {url} उघडा. ड्युटीवर येण्यासाठी त्यांचे लोकेशन लागते; {n} मिनिटे लोकेशन न मिळाल्यास ते आपोआप ड्युटीबाहेर जातात.",
  ),
  markOff: L("Mark off duty", "ड्यूटी से हटाएँ", "ड्युटीबाहेर करा"),
  markOn: L("Mark on duty", "ड्यूटी पर करें", "ड्युटीवर करा"),
} as const;

/** docs/shop-staff-duty-2026-11: rule shopStaffDuty as the page read it, and the server's clock for "x min ago". */
export interface StaffDutySettings {
  enabled: boolean;
  maxLocationAgeMinutes: number;
  /** ISO time the page was rendered (keeps server and browser text the same). */
  now: string;
}

type DutyState = "ON_DUTY" | "STALE" | "OFF_DUTY";

function dutyStateOf(member: DeliveryStaffRow, duty: StaffDutySettings): DutyState {
  if (!member.isActive || !member.isAvailable) return "OFF_DUTY";
  if (!member.lastLocationAt) return "STALE";
  const age = new Date(duty.now).getTime() - new Date(member.lastLocationAt).getTime();
  return age <= duty.maxLocationAgeMinutes * 60_000 ? "ON_DUTY" : "STALE";
}

function istClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export interface DeliveryStaffRow {
  id: string;
  name: string;
  phoneE164: string;
  isActive: boolean;
  /** docs/hdms-2026-11 — optional so older callers keep working. */
  isAvailable?: boolean;
  vehicleType?: string | null;
  idDocumentType?: string | null;
  idDocumentLast4?: string | null;
  kycStatus?: string;
  /** docs/shop-staff-duty-2026-11 — optional so older callers keep working. */
  onDutySince?: string | null;
  lastLocationAt?: string | null;
  dutyChangedBy?: string | null;
}

const VEHICLES = [
  ["SCOOTER", "Scooter"],
  ["MOTORCYCLE", "Motorcycle"],
  ["E_BIKE", "E-bike"],
  ["BICYCLE", "Bicycle"],
  ["THREE_WHEELER", "Three-wheeler"],
  ["ON_FOOT", "On foot"],
] as const;
const ID_TYPES = [
  ["DRIVING_LICENCE", "Driving licence"],
  ["AADHAAR", "Aadhaar"],
  ["PAN", "PAN"],
  ["VOTER_ID", "Voter ID"],
] as const;
const KYC_LABEL: Record<string, string> = { NOT_SUBMITTED: "ID not given", SUBMITTED: "ID given — awaiting check", VERIFIED: "ID verified", REJECTED: "ID rejected — give it again" };

/**
 * The shop's own delivery people (docs/four-features-2026-10, feature 1):
 * add, edit, deactivate / reactivate. Only name and mobile are kept.
 */
export function DeliveryStaffManager({
  shopId,
  staff,
  lang = "en",
  duty,
}: {
  shopId: string;
  staff: DeliveryStaffRow[];
  /** Module 6: board language. */
  lang?: Lang;
  /** docs/shop-staff-duty-2026-11: present while rule shopStaffDuty is on. */
  duty?: StaffDutySettings;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function send(url: string, method: string, body: unknown, fallback: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(payload?.error?.message ?? fallback, lang, payload?.error?.code));
      router.refresh();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <h2 className="text-base font-semibold text-ink-900">{tr(T.addTitle, lang)}</h2>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await send(`/api/shops/${shopId}/delivery-staff`, "POST", { name, mobile }, tr(T.addFailed, lang))) {
              setNotice(tr(T.added, lang).replace("{name}", name.trim()));
              setName("");
              setMobile("");
            }
          }}
        >
          <Field label={tr(T.name, lang)}>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
          </Field>
          <Field label={tr(T.mobile, lang)}>
            <input
              className={inputClass}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
              inputMode="numeric"
              placeholder={tr(T.mobilePh, lang)}
              required
            />
          </Field>
          <Button type="submit" disabled={busy || name.trim().length < 2 || mobile.length !== 10}>
            {tr(T.add, lang)}
          </Button>
        </form>
        {error ? (
          <div className="mt-3">
            <Alert tone="danger">{error}</Alert>
          </div>
        ) : null}
        {notice ? <p className="mt-2 text-sm text-leaf-700">{notice}</p> : null}
      </Card>

      {duty?.enabled ? (
        <Card className="space-y-1 p-4" data-testid="staff-duty-summary">
          <p className="text-sm font-semibold text-ink-900">
            {tr(T.onDutyNow, lang)
              .replace("{n}", String(staff.filter((m) => dutyStateOf(m, duty) === "ON_DUTY").length))
              .replace("{total}", String(staff.filter((m) => m.isActive).length))}
          </p>
          <p className="text-xs text-ink-600">
            {tr(T.selfHint, lang).replace("{url}", "gokesari.com/delivery-staff/duty").replace("{n}", String(duty.maxLocationAgeMinutes))}
          </p>
        </Card>
      ) : null}

      {staff.length === 0 ? (
        <EmptyState title={tr(T.none, lang)} description={tr(T.noneText, lang)} />
      ) : (
        <Card className="divide-y divide-cream-100">
          {staff.map((member) => (
            <StaffRow
              key={member.id}
              member={member}
              busy={busy}
              lang={lang}
              duty={duty}
              onSave={(patch) => send(`/api/shops/${shopId}/delivery-staff/${member.id}`, "PATCH", patch, tr(T.saveFailed, lang))}
              onProfile={(patch) => send(`/api/shops/${shopId}/delivery-staff/${member.id}/profile`, "PATCH", patch, tr(T.saveFailed, lang))}
            />
          ))}
        </Card>
      )}
    </div>
  );
}

function StaffRow({
  member,
  busy,
  lang,
  duty,
  onSave,
  onProfile,
}: {
  member: DeliveryStaffRow;
  busy: boolean;
  lang: Lang;
  duty?: StaffDutySettings;
  onSave: (patch: { name?: string; mobile?: string; isActive?: boolean }) => Promise<boolean>;
  onProfile: (patch: { isAvailable?: boolean; vehicleType?: string | null; idDocumentType?: string | null; idDocumentNumber?: string | null }) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [showId, setShowId] = useState(false);
  const [vehicle, setVehicle] = useState(member.vehicleType ?? "");
  const [idType, setIdType] = useState(member.idDocumentType ?? "DRIVING_LICENCE");
  const [idNumber, setIdNumber] = useState("");
  const [name, setName] = useState(member.name);
  const [mobile, setMobile] = useState(member.phoneE164.replace(/^\+91/, ""));

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid="delivery-staff-row">
      {editing ? (
        <form
          className="grid w-full gap-2 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onSave({ name, mobile })) setEditing(false);
          }}
        >
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} aria-label={tr(T.name, lang)} />
          <input
            className={inputClass}
            value={mobile}
            onChange={(e) => setMobile(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
            inputMode="numeric"
            aria-label={tr(T.mobile, lang)}
          />
          <Button size="sm" type="submit" disabled={busy}>
            {tr(T.save, lang)}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            {tr(T.cancel, lang)}
          </Button>
        </form>
      ) : (
        <>
          <div>
            <p className="font-medium text-ink-900">
              {member.name} {member.isActive ? null : <Badge tone="warning">{tr(T.deactivated, lang)}</Badge>}{" "}
              {member.isActive && member.isAvailable === false && !duty?.enabled ? <Badge tone="neutral">off duty</Badge> : null}
            </p>
            {member.isActive && duty?.enabled ? <DutyLine member={member} duty={duty} lang={lang} /> : null}
            <p className="text-sm text-ink-500">{member.phoneE164.replace(/^\+91/, "+91 ")}</p>
            {member.kycStatus ? (
              <p className="text-xs text-ink-500">
                {KYC_LABEL[member.kycStatus] ?? member.kycStatus}
                {member.idDocumentLast4 ? ` · ${member.idDocumentType?.replace("_", " ").toLowerCase()} ••••${member.idDocumentLast4}` : ""}
                {member.vehicleType ? ` · ${VEHICLES.find((v) => v[0] === member.vehicleType)?.[1] ?? member.vehicleType}` : ""}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {/* Rule shopStaffDuty on: only the person goes on duty (from their phone); the shop can take them off. */}
            {member.isActive && member.isAvailable !== undefined && (!duty?.enabled || member.isAvailable) ? (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void onProfile({ isAvailable: !member.isAvailable })}>
                {tr(member.isAvailable ? T.markOff : T.markOn, lang)}
              </Button>
            ) : null}
            {member.kycStatus !== undefined ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setShowId((v) => !v)}>
                Vehicle &amp; ID
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEditing(true)}>
              {tr(T.edit, lang)}
            </Button>
            <Button
              size="sm"
              variant={member.isActive ? "ghost" : "secondary"}
              disabled={busy}
              onClick={() => void onSave({ isActive: !member.isActive })}
            >
              {member.isActive ? tr(T.deactivate, lang) : tr(T.reactivate, lang)}
            </Button>
          </div>
        </>
      )}
      {showId && !editing ? (
        <form
          className="grid w-full gap-2 sm:grid-cols-4 sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await onProfile({ vehicleType: vehicle || null, ...(idNumber ? { idDocumentType: idType, idDocumentNumber: idNumber } : {}) });
            if (ok) {
              setIdNumber("");
              setShowId(false);
            }
          }}
        >
          <Field label="Vehicle">
            <select className={inputClass} value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
              <option value="">—</option>
              {VEHICLES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="ID proof">
            <select className={inputClass} value={idType} onChange={(e) => setIdType(e.target.value)}>
              {ID_TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="ID number (only the last 4 are kept)">
            <input className={inputClass} value={idNumber} onChange={(e) => setIdNumber(e.target.value.slice(0, 30))} autoComplete="off" />
          </Field>
          <Button size="sm" type="submit" disabled={busy}>
            Save
          </Button>
        </form>
      ) : null}
    </div>
  );
}

function DutyLine({ member, duty, lang }: { member: DeliveryStaffRow; duty: StaffDutySettings; lang: Lang }) {
  const state = dutyStateOf(member, duty);
  const minutes = member.lastLocationAt
    ? Math.max(0, Math.round((new Date(duty.now).getTime() - new Date(member.lastLocationAt).getTime()) / 60_000))
    : null;
  const parts: string[] = [];
  if (state !== "OFF_DUTY" && member.onDutySince) parts.push(tr(T.since, lang).replace("{time}", istClock(member.onDutySince)));
  if (state !== "OFF_DUTY" && minutes != null) parts.push(tr(T.locationAgo, lang).replace("{n}", String(minutes)));
  if (state === "OFF_DUTY" && member.dutyChangedBy === "AUTO") parts.push(tr(T.autoOff, lang));
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-600" data-testid="staff-duty-line" data-state={state}>
      <Badge tone={state === "ON_DUTY" ? "success" : state === "STALE" ? "warning" : "neutral"}>
        {tr(state === "ON_DUTY" ? T.onDuty : state === "STALE" ? T.stale : T.offDuty, lang)}
      </Badge>
      {parts.join(" · ")}
    </p>
  );
}
