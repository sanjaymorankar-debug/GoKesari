/**
 * The payment file for GoKesari's own bank (SBI) and the bank's result file (docs/dealer-sbi-payout-2026-12).
 * Pure: no database. The file's layout comes from rule dealerBankRun, so SBI's own template is a setting, not code.
 */
import type { RuleValue } from "@/server/config/rules";
import { toXlsx } from "@/server/integrations/tabular";

export type BankRunRule = RuleValue<"dealerBankRun">;

export interface BankLine {
  name: string;
  accountNumber: string;
  ifsc: string;
  amountPaise: number;
  reference: string;
  narration?: string;
}

export const isSbi = (ifsc: string) => ifsc.trim().toUpperCase().startsWith("SBIN");

/** Banks accept plain letters, digits and spaces: "M/s. Dolke & Sons" → "M S Dolke Sons". */
export function bankText(value: string, max: number): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** The payment file. Account numbers are text cells in Excel, so leading zeros and long numbers survive. */
export async function renderPaymentFile(lines: BankLine[], rule: BankRunRule, payDate: string): Promise<{ body: Buffer; contentType: string; extension: string }> {
  const date = payDate.split("-").reverse().join("/");
  const cell = (l: BankLine, i: number, field: BankRunRule["columns"][number]["field"]): string => {
    switch (field) {
      case "srNo":
        return String(i + 1);
      case "payeeName":
        return bankText(l.name, 50);
      case "accountNumber":
        return l.accountNumber;
      case "ifsc":
        return l.ifsc.toUpperCase();
      case "amount":
        return (l.amountPaise / 100).toFixed(2);
      case "paymentType":
        return isSbi(l.ifsc) ? rule.sameBankType : rule.otherBankType;
      case "payDate":
        return date;
      case "debitAccount":
        return rule.debitAccountNumber;
      case "reference":
        return l.reference;
      case "narration":
        return l.narration ?? "GoKesari commission";
      case "blank":
        return "";
    }
  };
  const rows = lines.map((l, i) => rule.columns.map((c) => cell(l, i, c.field)));
  const header = rule.columns.map((c) => c.heading);
  if (rule.fileFormat === "XLSX") {
    const body = await toXlsx("Payments", header, rows.map((r) => r.map((v, i) => (rule.columns[i].field === "amount" ? Number(v) : v))), { headerRow: rule.headerRow });
    return { body, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx" };
  }
  // A bank's uploader reads plain values: no quotes, no BOM; a separator inside a value becomes a space.
  const text = [...(rule.headerRow ? [header] : []), ...rows].map((r) => r.map((v) => v.split(rule.delimiter).join(" ")).join(rule.delimiter)).join("\r\n") + "\r\n";
  return { body: Buffer.from(text, "utf8"), contentType: rule.fileFormat === "CSV" ? "text/csv; charset=utf-8" : "text/plain; charset=utf-8", extension: rule.fileFormat.toLowerCase() };
}

/* ------------------------------------------------------ the bank's result */

export interface OpenLine {
  reference: string;
  accountNumber: string;
  amountPaise: number;
}

export type ResultRow = { row: number; reference: string } & ({ outcome: "PAID"; utr: string } | { outcome: "REJECTED"; reason: string });

export interface BankResult {
  results: ResultRow[];
  /** Rows about our payouts that cannot be recorded, and why. Nothing is guessed. */
  problems: { row: number; message: string }[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const UTR_HEADINGS = ["utr", "utrno", "utrnumber", "utrreferenceno", "utrrefno", "bankreference", "bankreferenceno", "bankrefno", "transactionreference", "transactionrefno", "transactionid", "txnrefno", "journalno", "journalnumber", "referenceno", "referencenumber"];
const STATUS_HEADINGS = ["status", "transactionstatus", "txnstatus", "paymentstatus", "result", "transactionresult"];
const AMOUNT_HEADINGS = ["amount", "transactionamount", "txnamount", "paymentamount", "amountinr", "amountrs"];
const REASON_HEADINGS = ["reason", "failurereason", "rejectionreason", "rejectreason", "returnreason", "remarks", "errordescription", "statusdescription"];
// Dealer files print GKC + 8 digits, shop payout files GKS + 12 hex characters.
const OUR_REF = /GKC\d{8}(?!\d)|GKS[0-9A-F]{12}(?![0-9A-F])/i;
const UTR_SHAPE = /^[A-Z]{4}[A-Z0-9]\d{10,17}$/;

/** Failure and waiting words are looked for first: "Unsuccessful" is not a success, "Under process" is not processed. */
export function bankStatus(text: string): "PAID" | "REJECTED" | "WAITING" | null {
  const t = text.toLowerCase();
  if (/fail|reject|return|revers|unsuccess|not (paid|credited|processed)|invalid|cancel|error|declin/.test(t)) return "REJECTED";
  if (/pending|processing|process\b|initiated|await|queue|progress|scheduled|partial/.test(t)) return "WAITING";
  if (/success|paid|processed|credited|settled|complete|executed/.test(t)) return "PAID";
  return null;
}

const digits = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
const paise = (s: string): number | null => {
  const t = s.replace(/[₹,\s]|rs\.?|inr/gi, "");
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
};

/**
 * Reads the bank's result file. A payout is found by our reference anywhere in the row; without it, by its account
 * number and amount when only one open payout has both. "Paid" needs a status that says so and a bank reference.
 */
export function readBankResult(rows: string[][], open: OpenLine[]): BankResult {
  const heads = rows.map((r) => r.map(norm));
  const headerAt = heads.findIndex((r) => r.some((h) => STATUS_HEADINGS.includes(h)));
  if (headerAt < 0) return { results: [], problems: [{ row: 1, message: "No Status column was found. Upload the bank's payment status file, with its heading row." }] };
  const head = heads[headerAt];
  // By the order of the list: a UTR column wins over a plain "Reference No" one.
  const col = (names: string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  const utrCol = col(UTR_HEADINGS);
  const statusCol = col(STATUS_HEADINGS);
  const amountCol = col(AMOUNT_HEADINGS);
  const reasonCol = col(REASON_HEADINGS);
  const byRef = new Map(open.map((o) => [o.reference.toUpperCase(), o]));
  const results: ResultRow[] = [];
  const problems: BankResult["problems"] = [];

  for (let i = headerAt + 1; i < rows.length; i++) {
    const cells = rows[i];
    const row = i + 1;
    const amount = amountCol >= 0 ? paise(cells[amountCol] ?? "") : null;
    const ref = cells.map((c) => OUR_REF.exec(c)?.[0]).find(Boolean)?.toUpperCase();
    let line = ref ? byRef.get(ref) : undefined;
    if (ref && !line) {
      problems.push({ row, message: `${ref} is not waiting at the bank (already recorded, cancelled or unknown).` });
      continue;
    }
    if (!line) {
      const matches = open.filter((o) => amount === o.amountPaise && cells.some((c) => /^['\s\d]+$/.test(c) && digits(c) === digits(o.accountNumber)));
      if (matches.length > 1) problems.push({ row, message: "More than one open payout has this account and amount. Record it by hand." });
      if (matches.length !== 1) continue;
      line = matches[0];
    }
    if (amountCol >= 0 && amount !== line.amountPaise) {
      problems.push({ row, message: `${line.reference}: the bank's amount (${cells[amountCol] || "empty"}) is not the payout's (${(line.amountPaise / 100).toFixed(2)}).` });
      continue;
    }
    const statusText = cells[statusCol] ?? "";
    const status = bankStatus(statusText);
    if (status === "REJECTED") {
      results.push({ row, reference: line.reference, outcome: "REJECTED", reason: ((reasonCol >= 0 && cells[reasonCol]) || statusText).slice(0, 200) });
    } else if (status === "PAID") {
      const named = utrCol >= 0 ? (cells[utrCol] ?? "").trim() : "";
      const utr = named && !OUR_REF.test(named) ? named : cells.map((c) => c.trim().toUpperCase()).find((c) => UTR_SHAPE.test(c));
      if (utr && utr.length >= 3) results.push({ row, reference: line.reference, outcome: "PAID", utr: utr.toUpperCase().slice(0, 120) });
      else problems.push({ row, message: `${line.reference}: the bank says paid but gives no UTR / bank reference.` });
    } else {
      problems.push({ row, message: `${line.reference}: ${status === "WAITING" ? "still in process at the bank" : `status “${statusText}” is not understood`}. Nothing recorded.` });
    }
  }
  // One payout reported twice: record neither, someone must look at it.
  const twice = new Set(results.map((r) => r.reference).filter((r, i, all) => all.indexOf(r) !== i));
  for (const reference of twice) problems.push({ row: results.find((r) => r.reference === reference)!.row, message: `${reference} is in the file more than once. Record it by hand.` });
  return { results: results.filter((r) => !twice.has(r.reference)), problems };
}
