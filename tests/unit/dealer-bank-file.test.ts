/** docs/dealer-sbi-payout-2026-12: the SBI payment file and reading the bank's result (pure). */
import { describe, expect, it } from "vitest";

import { RULES } from "@/server/config/rules";
import { bankStatus, bankText, readBankResult, renderPaymentFile, type BankLine, type BankRunRule } from "@/server/dealers/bank-file";
import { readSheet } from "@/server/integrations/tabular";

const base: BankRunRule = RULES.dealerBankRun.schema.parse(RULES.dealerBankRun.defaults);
const lines: BankLine[] = [
  { name: "M/s. Dolke & Sons", accountNumber: "00012345678901234", ifsc: "sbin0001234", amountPaise: 79_920, reference: "GKC00001001" },
  { name: "Asha Patil", accountNumber: "50100234567890", ifsc: "HDFC0000123", amountPaise: 51_948, reference: "GKC00001002" },
];
const open = lines.map(({ reference, accountNumber, amountPaise }) => ({ reference, accountNumber, amountPaise }));

describe("payment file", () => {
  it("Excel keeps long account numbers and leading zeros as text", async () => {
    const f = await renderPaymentFile(lines, base, "2027-01-05");
    const rows = await readSheet(f.body, "XLSX", 10);
    expect(rows[0]).toEqual(["Sr No", "Beneficiary Name", "Beneficiary Account No", "IFSC", "Amount", "Payment Type", "Payment Date", "Reference", "Narration"]);
    expect(rows[1]).toEqual(["1", "M s Dolke Sons", "00012345678901234", "SBIN0001234", "799.2", "SBI", "05/01/2027", "GKC00001001", "GoKesari commission"]);
    expect(rows[2][5]).toBe("NEFT");
  });

  it("follows the bank's own layout from the rule: columns, separator, no heading row", async () => {
    const rule: BankRunRule = { ...base, fileFormat: "TXT", delimiter: "#", headerRow: false, debitAccountNumber: "123", columns: [{ field: "debitAccount", heading: "" }, { field: "accountNumber", heading: "" }, { field: "ifsc", heading: "" }, { field: "amount", heading: "" }, { field: "blank", heading: "" }, { field: "reference", heading: "" }] };
    const f = await renderPaymentFile(lines, rule, "2027-01-05");
    expect(f.extension).toBe("txt");
    expect(f.body.toString()).toBe("123#00012345678901234#SBIN0001234#799.20##GKC00001001\r\n123#50100234567890#HDFC0000123#519.48##GKC00001002\r\n");
  });

  it("a name with no English letters is empty, so it is caught before the file", () => {
    expect(bankText("संजय", 50)).toBe("");
  });
});

describe("the bank's status words", () => {
  it.each([
    ["Success", "PAID"], ["PROCESSED", "PAID"], ["Credited", "PAID"],
    ["Unsuccessful", "REJECTED"], ["Not Processed", "REJECTED"], ["Returned", "REJECTED"],
    ["Under Process", "WAITING"], ["Pending for authorisation", "WAITING"], ["XYZ", null], ["", null],
  ])("%s → %s", (text, expected) => expect(bankStatus(text)).toBe(expected));
});

describe("the bank's result file", () => {
  const head = ["Sr No", "Account No", "Amount", "Reference", "Status", "UTR No", "Remarks"];

  it("records paid with the UTR and not paid with the reason, under rows of account details", () => {
    const r = readBankResult([["Statement of upload"], head, ["1", "00012345678901234", "799.20", "GKC00001001", "Success", "SBIN527005123456", ""], ["2", "50100234567890", "519.48", "GKC00001002", "Failed", "", "Account closed"]], open);
    expect(r.problems).toEqual([]);
    expect(r.results).toEqual([
      { row: 3, reference: "GKC00001001", outcome: "PAID", utr: "SBIN527005123456" },
      { row: 4, reference: "GKC00001002", outcome: "REJECTED", reason: "Account closed" },
    ]);
  });

  it("without our reference, matches account and amount — only when one open payout has both", () => {
    const h = ["Account No", "Amount", "Status", "UTR No"];
    expect(readBankResult([h, ["12345678901234", "799.20", "Success", "SBIN1"]], open).results[0]).toMatchObject({ reference: "GKC00001001" });
    const twins = [open[0], { ...open[0], reference: "GKC00001003" }];
    const r = readBankResult([h, ["12345678901234", "799.20", "Success", "SBIN1"]], twins);
    expect(r.results).toEqual([]);
    expect(r.problems[0].message).toMatch(/More than one/);
  });

  it("never guesses: a different amount, no UTR, still in process, an unknown reference, a repeat", () => {
    const row = (ref: string, amount: string, status: string, utr: string) => ["1", "", amount, ref, status, utr, ""];
    const only = (r: string[]) => readBankResult([head, r], open);
    for (const [cells, message] of [
      [row("GKC00001001", "800.00", "Success", "U12345"), /is not the payout's/],
      [row("GKC00001001", "799.20", "Success", ""), /gives no UTR/],
      [row("GKC00001001", "799.20", "Under process", "U12345"), /still in process/],
      [row("GKC00009001", "799.20", "Success", "U12345"), /not waiting at the bank/],
    ] as const) {
      const r = only([...cells]);
      expect(r.results).toEqual([]);
      expect(r.problems[0].message).toMatch(message);
    }
    const twice = readBankResult([head, row("GKC00001001", "799.20", "Success", "U12345"), row("GKC00001001", "799.20", "Failed", "")], open);
    expect(twice.results).toEqual([]);
    expect(twice.problems[0].message).toMatch(/more than once/);
    expect(readBankResult([["Account", "Amount"], ["1", "2"]], open).problems[0].message).toMatch(/No Status column/);
  });

  it("our own reference in a Reference No column is not taken for a UTR", () => {
    const r = readBankResult([["Reference No", "Amount", "Status"], ["GKC00001001", "799.20", "Success"]], open);
    expect(r.results).toEqual([]);
  });
});
