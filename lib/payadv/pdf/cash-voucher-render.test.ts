import { describe, expect, it } from "vitest";
import { fontSizes, ORG_ALPHA, pageCount, pageTexts } from "./pdf-test-utils";
import { renderCashVoucherPdf, type PdfCashVoucherItem, type PdfRequestRow } from "./render";

const base: PdfRequestRow = {
  serialNo: "ATA/2026-27/0106",
  cashVoucherNo: "CASH/ATA/2026-27/0106",
  paymentMode: "CASH",
  formDate: "2026-11-24",
  branch: "Head Office",
  payeeName: "Prashant Jogalekar",
  payeeAddress: "",
  payeeEmail: null,
  payeeContactPerson: null,
  payeeContactPhone: null,
  poNumber: null,
  poDate: null,
  deliveryChallanNo: null,
  deliveryChallanDate: null,
  billNo: "",
  billDate: "2026-11-24",
  amount: "2104.00",
  basicAmount: null,
  gstAmount: null,
  billPassedFor: null,
  natureOfExpenditure: "Taxi fare; Stationery; Refreshments",
  enclosures: null,
  specialRemarks: null,
  bankAccountNo: null,
  bankIfsc: null,
  beneficiaryName: null,
  bankName: null,
  submittedByName: "Prashant Jogalekar",
  submittedAt: "2026-11-24T05:00:00Z",
  authorityApprovedAt: "2026-11-25T05:00:00Z",
  verifiedAt: null,
  verifiedBy: null,
  approvedAt: null,
  approvedByName: null,
};
const typical: PdfCashVoucherItem[] = [
  { billDate: "2026-11-20", billNo: "B-1042", description: "Taxi fare to client site", amount: "214.00" },
  { billDate: "2026-11-21", billNo: "B-1051", description: "Stationery for the workshop", amount: "640.00" },
  { billDate: "2026-11-22", billNo: "INV/88", description: "Refreshments for guests", amount: "1250.00" },
];
const long = "Local conveyance and refreshments for the Family Business Forum workshop held at the chamber, including auto fare and tea snacks for guests";
const heavy: PdfCashVoucherItem[] = Array.from({ length: 10 }, (_, index) => ({
  billDate: `2026-11-${10 + index}`,
  billNo: `BILL/2026/${1000 + index}`,
  description: `${long} (${index + 1})`,
  amount: String((index + 1) * 315.5),
}));

const render = (items: PdfCashVoucherItem[], request: Partial<PdfRequestRow> = {}) =>
  renderCashVoucherPdf({ org: ORG_ALPHA, request: { ...base, ...request }, items, recommendingAuthorityName: "ANIRUDDHA BRAHMA" });

describe("Cash Payment Voucher PDF", () => {
  it("prints the table, headings and signature boxes at the enlarged sizes", async () => {
    const buffer = await render(typical);
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    const sizes = fontSizes(buffer);
    // Table body 12, table headings 11.5, page text 12.5, payee 16.5, title 24.
    for (const size of [11.5, 12, 12.5, 16.5, 24]) expect(sizes.has(size)).toBe(true);
    // The old sizes (7.5 table/labels, 18 title, 22 first enlargement) are gone; stamps keep their own small sizes.
    for (const old of [7.5, 18, 22]) expect(sizes.has(old)).toBe(false);
  }, 30000);

  it("a typical voucher fits on one page, with all its content", async () => {
    const buffer = await render(typical);
    expect(pageCount(buffer)).toBe(1);
    const pages = pageTexts(buffer);
    expect(pages).toHaveLength(1);
    const text = pages[0];
    expect(text).toContain("CASH PAYMENT VOUCHER");
    expect(text).toContain("NATURE OF EXPENDITURE");
    expect(text).toContain("BILL DATE");
    expect(text).toContain("BILL NO.");
    expect(text).toContain("AMOUNT (RS.)");
    expect(text).toContain("Taxi fare to client site");
    expect(text).toContain("20/11/2026");
    expect(text).toContain("INV/88");
    expect(text).toContain("2,104.00");
    expect(text).toContain("CASH/ATA/2026-27/0106");
    expect(text).toContain("24/11/2026");
    expect(text).toContain("SUBMITTED Prashant Jogalekar 24/11/2026");
    expect(text).toContain("RECOMMENDED ANIRUDDHA BRAHMA 25/11/2026");
    for (const label of ["Submitted by", "Recommended by", "Sanctioned by", "Payee's Signature"]) expect(text).toContain(label);
    expect(text).not.toContain("APPROVED");
  }, 30000);

  it("uses the serial number when the voucher number is missing, and prints '-' for a missing bill date or number", async () => {
    const text = pageTexts(await render([{ description: "Tea", amount: "10" }], { cashVoucherNo: null })).join(" ");
    expect(text).toContain("ATA/2026-27/0106");
    expect(text).not.toContain("CASH/ATA");
    expect(text).toMatch(/BILL NO\. NATURE OF EXPENDITURE AMOUNT \(RS\.\) - - Tea 10\.00/);
  }, 30000);

  it("keeps the Date line only in the unstamped boxes (Sanctioned by, Payee's Signature)", async () => {
    const text = pageTexts(await render(typical)).join(" ");
    expect(text.match(/Date: _+/g)).toHaveLength(2);
    expect(text).toContain("Sanctioned by Date: ");
    expect(text).toContain("Payee's Signature Date: ");
  }, 30000);

  it("shows no RECOMMENDED stamp until the authority has recommended", async () => {
    const text = pageTexts(await render(typical, { authorityApprovedAt: null })).join(" ");
    expect(text).not.toContain("RECOMMENDED");
    expect(text).toContain("SUBMITTED Prashant Jogalekar 24/11/2026");
  }, 30000);

  it("prints the Sanctioned by name when given, without a stamp", async () => {
    const text = pageTexts(await render(typical, { sanctionedBy: "Finance Head" })).join(" ");
    expect(text).toContain("Sanctioned by Finance Head");
  }, 30000);

  it("totals exactly (decimal, not floating point)", async () => {
    const text = pageTexts(await render([
      { description: "A", amount: "0.10" },
      { description: "B", amount: "0.20" },
      { description: "C", amount: "1234567.89" },
    ])).join(" ");
    expect(text).toContain("12,34,568.19");
  }, 30000);

  it("prints items in sort order when every item has one", async () => {
    const text = pageTexts(await render([
      { description: "Second", amount: "2", sortOrder: 2 },
      { description: "First", amount: "1", sortOrder: 1 },
    ])).join(" ");
    expect(text.indexOf("First")).toBeLessThan(text.indexOf("Second"));
  }, 30000);

  it("a very long voucher (10 long lines) runs onto a second page without losing a line, the total or the signature boxes", async () => {
    const buffer = await render(heavy);
    const pages = pageTexts(buffer);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    const all = pages.join(" ");
    for (let index = 1; index <= 10; index += 1) expect(all).toContain(`(${index})`);
    expect(all).toContain("17,352.50"); // the total
    expect(all.match(/TOTAL/g)).toHaveLength(1);
    expect(all.match(/Sanctioned by/g)).toHaveLength(1);
    // The four signature boxes (and their stamps) stay together on one page, not split across two.
    const signaturePages = pages.filter((page) => page.includes("Submitted by"));
    expect(signaturePages).toHaveLength(1);
    for (const label of ["Recommended by", "Sanctioned by", "Payee's Signature", "SUBMITTED Prashant Jogalekar", "RECOMMENDED ANIRUDDHA BRAHMA"]) expect(signaturePages[0]).toContain(label);
  }, 30000);

  it("a Cash reimbursement's voucher prints all 20 rows and the total", async () => {
    const items = Array.from({ length: 20 }, (_, index) => ({ billDate: "2026-11-20", billNo: `B-${index + 1}`, description: `${long} (${index + 1})`, amount: "100.00" }));
    const content = pageTexts(await render(items)).join(" ");
    for (const n of [1, 10, 20]) expect(content).toContain(`(${n})`);
    expect(content).toContain("2,000.00");
    expect(content).toContain("Payee's Signature");
  }, 60000);
});
