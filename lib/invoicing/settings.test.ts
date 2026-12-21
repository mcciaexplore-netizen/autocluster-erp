import { describe, expect, it } from "vitest";
import { cleanSettings, DEFAULT_COPIES, DEFAULT_GST_RATES, instituteNotice, isRounding, LIMIT, missingInstituteDetails, ROUNDING_LABEL, ROUNDINGS, settingsProblem, type InvoiceSettingsInput } from "./settings";

const base: InvoiceSettingsInput = {
  pan: "",
  bankAccountName: "",
  bankName: "",
  bankBranch: "",
  bankAccountNo: "",
  bankIfsc: "",
  logoFileId: null,
  sealFileId: null,
  signatureFileId: null,
  signatoryLabel: "Authorised Signatory",
  footerLine: "",
  rounding: "NONE",
  wordsOnly: true,
  showPlaceOfSupply: true,
  showEway: false,
  showTransport: false,
  paymentReceipts: true,
  showTaxSummary: false,
  gstRates: [...DEFAULT_GST_RATES],
  copies: [...DEFAULT_COPIES],
  defaultPaymentTerms: "",
  defaultDeliveryTerms: "",
  defaultNotes: "",
  taxNote: "",
  declarationText: "",
  certificateText: "",
  computerGeneratedText: "",
  remindersOn: true,
  remindDaysBefore: 3,
  remindEveryDays: 7,
  fyStartMonth: 4,
  einvoiceMode: "manual",
};

describe("settingsProblem", () => {
  it("the starting settings are fine (everything empty is allowed: Accounts fills it in)", () => {
    expect(settingsProblem(base)).toBeNull();
  });
  it("PAN and IFSC are checked only when typed; a lower-case entry is accepted and tidied", () => {
    expect(settingsProblem({ ...base, pan: "ABCDE1234F", bankIfsc: "ABCD0123456" })).toBeNull();
    expect(settingsProblem({ ...base, pan: "abcde1234f", bankIfsc: "abcd0123456" })).toBeNull();
    expect(settingsProblem({ ...base, pan: "ABCDE12345" })).toMatch(/PAN looks wrong/);
    expect(settingsProblem({ ...base, bankIfsc: "ABCD1123456" })).toMatch(/IFSC code looks wrong/); // the fifth character is a zero
  });
  it("every text field refuses one character over its limit and accepts exactly the limit", () => {
    const fields: [keyof InvoiceSettingsInput, number][] = [
      ["bankAccountName", LIMIT.bankField], ["bankName", LIMIT.bankField], ["bankBranch", LIMIT.bankField], ["signatoryLabel", LIMIT.signatoryLabel], ["footerLine", LIMIT.footerLine],
      ["defaultPaymentTerms", LIMIT.terms], ["defaultDeliveryTerms", LIMIT.terms], ["defaultNotes", LIMIT.notes], ["taxNote", LIMIT.taxNote], ["declarationText", LIMIT.declaration],
      ["certificateText", LIMIT.certificate], ["computerGeneratedText", LIMIT.computerGenerated],
    ];
    for (const [k, max] of fields) {
      expect(settingsProblem({ ...base, [k]: "x".repeat(max) }), `${k} at the limit`).toBeNull();
      expect(settingsProblem({ ...base, [k]: "x".repeat(max + 1) }), `${k} over the limit`).toMatch(new RegExp(`under ${max} characters`));
    }
    expect(settingsProblem({ ...base, bankAccountNo: "1".repeat(LIMIT.bankAccountNo) })).toBeNull();
    expect(settingsProblem({ ...base, bankAccountNo: "1".repeat(LIMIT.bankAccountNo + 1) })).toMatch(/under 30 characters/);
  });
  it("copies: between one and six, each named, no two alike, each within its limit", () => {
    expect(settingsProblem({ ...base, copies: ["Original"] })).toBeNull();
    expect(settingsProblem({ ...base, copies: [] })).toMatch(/at least one copy/);
    expect(settingsProblem({ ...base, copies: ["1", "2", "3", "4", "5", "6", "7"] })).toMatch(/at most 6/);
    expect(settingsProblem({ ...base, copies: ["Original", "  "] })).toMatch(/needs a name/);
    expect(settingsProblem({ ...base, copies: ["Original", "ORIGINAL "] })).toMatch(/same name/);
    expect(settingsProblem({ ...base, copies: ["x".repeat(41)] })).toMatch(/under 40/);
  });
  it("GST rates: between 0 and 100 with at most two decimals, at least one, at most twelve", () => {
    expect(settingsProblem({ ...base, gstRates: [0, 0.25, 3, 99.99, 100] })).toBeNull();
    expect(settingsProblem({ ...base, gstRates: [] })).toMatch(/at least one/);
    expect(settingsProblem({ ...base, gstRates: [-1] })).toMatch(/between 0 and 100/);
    expect(settingsProblem({ ...base, gstRates: [100.01] })).toMatch(/between 0 and 100/);
    expect(settingsProblem({ ...base, gstRates: [1.234] })).toMatch(/two decimal places/);
    expect(settingsProblem({ ...base, gstRates: Array.from({ length: 13 }, (_, i) => i) })).toMatch(/at most 12/);
  });
  it("rounding must be one of the four; reminders have sensible bounds", () => {
    for (const r of ROUNDINGS) expect(settingsProblem({ ...base, rounding: r }), r).toBeNull();
    expect(settingsProblem({ ...base, rounding: "HALF" })).toMatch(/how the grand total is rounded/);
    expect(settingsProblem({ ...base, remindDaysBefore: 0 })).toBeNull();
    expect(settingsProblem({ ...base, remindDaysBefore: 61 })).toMatch(/0 and 60/);
    expect(settingsProblem({ ...base, remindDaysBefore: 1.5 })).toMatch(/0 and 60/);
    expect(settingsProblem({ ...base, remindEveryDays: 91 })).toMatch(/1 to 90/);
  });
  it("the financial year starts in a month from 1 to 12; the e-invoice mode must be one that exists", () => {
    for (const m of [1, 4, 12]) expect(settingsProblem({ ...base, fyStartMonth: m }), String(m)).toBeNull();
    for (const m of [0, 13, 4.5, Number.NaN]) expect(settingsProblem({ ...base, fyStartMonth: m }), String(m)).toMatch(/month the financial year starts/);
    expect(settingsProblem({ ...base, einvoiceMode: "manual" })).toBeNull();
    expect(settingsProblem({ ...base, einvoiceMode: "provider" })).toMatch(/how the e-invoice details are entered/);
    expect(settingsProblem({ ...base, einvoiceMode: "" })).toMatch(/how the e-invoice details are entered/);
  });
  it("the line under the signature cannot be empty", () => {
    expect(settingsProblem({ ...base, signatoryLabel: " " })).toMatch(/line printed under the signature/);
  });
});

describe("cleanSettings", () => {
  it("trims texts, puts PAN and IFSC in capitals, sorts the rates and drops repeats", () => {
    const c = cleanSettings({ ...base, pan: " abcde1234f ", bankIfsc: "abcd0123456", footerLine: "  hello  ", gstRates: [18, 5, 18, 0.1 + 0.2], copies: [" A ", "B"] });
    expect([c.pan, c.bankIfsc, c.footerLine]).toEqual(["ABCDE1234F", "ABCD0123456", "hello"]);
    expect(c.gstRates).toEqual([0.3, 5, 18]);
    expect(c.copies).toEqual(["A", "B"]);
  });
});

describe("rounding", () => {
  it("has a plain name for each", () => {
    expect(ROUNDINGS).toEqual(["NONE", "NEAREST", "UP", "DOWN"]);
    for (const r of ROUNDINGS) expect(ROUNDING_LABEL[r].length).toBeGreaterThan(10);
    expect(isRounding("NONE")).toBe(true);
    expect(isRounding("none")).toBe(false);
  });
});

describe("what is missing before an invoice can be raised", () => {
  const full = { orgName: "Demo Institute", orgAddress: "Demo Road, Pune", orgGstin: "27AAAAA0000A1Z5", homeStateCode: "27", pan: "ABCDE1234F", bankAccountNo: "000011112222", bankIfsc: "ABCD0123456" };
  it("nothing when everything is filled in", () => {
    expect(missingInstituteDetails(full)).toEqual([]);
    expect(instituteNotice(full)).toBeNull();
  });
  it("names each missing piece and where to fill it in", () => {
    expect(instituteNotice({ ...full, pan: "" })).toBe("Before an invoice can be raised, Accounts has to fill in the institute's PAN (Settings > Invoicing).");
    expect(instituteNotice({ ...full, bankIfsc: "" })).toMatch(/bank account details/);
    const all = instituteNotice({ orgName: "", orgAddress: " ", orgGstin: "", homeStateCode: "", pan: "", bankAccountNo: "", bankIfsc: "" })!;
    for (const w of ["name", "address", "GSTIN", "state", "PAN", "bank account"]) expect(all, w).toContain(w);
    expect(all).toContain(" and the bank account details");
  });
});
