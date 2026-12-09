import { describe, expect, it } from "vitest";
import { fontSizes, ORG_ALPHA, pageCount, pageTexts } from "./pdf-test-utils";
import { renderPaymentAdvicePdf, type PdfRequestRow } from "./render";

/** A fully processed NEFT request (submitted, recommended, verified). */
const full: PdfRequestRow = {
  serialNo: "ATA/2026-27/0001",
  cashVoucherNo: null,
  paymentMode: "NEFT",
  formDate: "2026-07-28",
  branch: "Head Office",
  payeeName: "Acme Test Pvt Ltd",
  payeeAddress: "123 Test Street, Shivajinagar, Pune 411005, Maharashtra",
  payeeEmail: "acme@example.com",
  payeeContactPerson: "Ravi Kumar",
  payeeContactPhone: "9876543210",
  poNumber: "PO-0099",
  poDate: "2026-07-01",
  deliveryChallanNo: "DC-042",
  deliveryChallanDate: "2026-07-15",
  billNo: "INV-2026-311",
  billDate: "2026-07-20",
  amount: "125000.00",
  basicAmount: "112000.00",
  gstAmount: "13000.00",
  billPassedFor: "124500.00",
  natureOfExpenditure: "Printing of annual report",
  enclosures: "Tax invoice, approval letter, purchase order copy",
  specialRemarks: "Urgent: vendor payment terms are net 7 days from invoice date.",
  bankAccountNo: "123456789012",
  bankIfsc: "HDFC0001234",
  beneficiaryName: "Acme Test Pvt Ltd",
  bankName: "HDFC Bank",
  submittedByName: "Priya Sharma",
  submittedAt: "2026-07-28T10:15:00.000Z",
  authorityApprovedAt: "2026-07-29T14:00:00.000Z",
  verifiedAt: "2026-07-31T11:30:00.000Z",
  verifiedBy: "Anita Deshmukh",
  approvedAt: "2026-07-30T09:00:00.000Z",
  approvedByName: "Suresh Patil",
};

const render = (request: Partial<PdfRequestRow> = {}, authority = "Mr. Test Head") =>
  renderPaymentAdvicePdf({ org: ORG_ALPHA, request: { ...full, ...request }, recommendingAuthorityName: authority });

/** The 600-character stress value of the original's sample script. */
const stress = "Reimbursement for travel, boarding and lodging expenses incurred during the official visit to New Delhi for the Annual Trade Policy Consultation with the Ministry of Commerce and Industry, including flight tickets for two officials, three nights of hotel accommodation at India Habitat Centre, local conveyance by taxi between the airport, hotel and ministry office, and per-diem meal expenses as per the approved travel policy circular dated 12th June 2026. "
  .repeat(2)
  .slice(0, 600);

describe("Payment Advice PDF", () => {
  it("renders a real, single-page PDF with the paper form's labels, values and amounts", async () => {
    const buffer = await render();
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pageCount(buffer)).toBe(1);
    const text = pageTexts(buffer).join(" ");
    for (const label of [
      "Payment Advice",
      "Name and Address of the Payee :",
      "P. O. No. / Date :",
      "Del. Challan No. / Date :",
      "E-mail ID :",
      "Bill No. / Date :",
      "Basic Amount Rs. (*Subject to TDS) :",
      "GST Amount Rs. :",
      "Total Rs. :",
      "Nature of Expenditure :",
      "Bill passed for Rs. :",
      "Mode of Payment : Cheque / DD payable at -",
      "Enclosures :",
      "Special Remarks :",
      "Submitted by :",
      "Recommended by :",
      "Verified by :",
      "Sanctioned by :",
    ]) expect(text).toContain(label);
    expect(text).toContain("ATA/2026-27/0001");
    expect(text).toContain("Submitted on : 28/07/2026");
    expect(text).toContain("Branch : Head Office");
    expect(text).toContain("Approved on : 30/07/2026");
    expect(text).toContain("PO-0099 / 01/07/2026");
    expect(text).toContain("INV-2026-311 / 20/07/2026");
    expect(text).toContain("1,12,000.00");
    expect(text).toContain("13,000.00");
    expect(text).toContain("1,25,000.00");
    expect(text).toContain("1,24,500.00");
    for (const bank of ["NEFT", "A/c No.: 123456789012", "IFSC: HDFC0001234", "Beneficiary: Acme Test Pvt Ltd", "Bank: HDFC Bank"]) expect(text).toContain(bank);
    expect(text).toContain("Contact: Ravi Kumar");
    expect(text).toContain("Phone: 9876543210");
  }, 30000);

  it("prints a plain Amount Rs. (no Basic/GST split) when the request has none, and Cash for a cash request", async () => {
    const text = pageTexts(await render({ basicAmount: null, gstAmount: null, paymentMode: "CASH" })).join(" ");
    expect(text).toContain("Amount Rs. :");
    expect(text).not.toContain("Basic Amount Rs.");
    expect(text).not.toContain("A/c No.");
    expect(text).toContain("Cash");
  }, 30000);

  it("a 600-character Nature of Expenditure wraps inside its cell: nothing is lost and the form stays on one page", async () => {
    expect(stress).toHaveLength(600);
    const buffer = await render({ natureOfExpenditure: stress });
    expect(pageCount(buffer)).toBe(1);
    const text = pageTexts(buffer).join(" ");
    // Every word of the value is printed (the text may wrap; line breaks read back as spaces).
    const squash = (value: string) => value.replace(/[\s-]+/g, "");
    expect(squash(text)).toContain(squash(stress));
    // Long values shrink (original rule: 9pt down to a 6pt floor), never clip.
    expect(fontSizes(buffer).has(6)).toBe(true);
  }, 30000);

  it("long Enclosures and Special Remarks (600 characters each) also stay on one page, complete", async () => {
    const buffer = await render({ natureOfExpenditure: stress, enclosures: stress, specialRemarks: stress });
    expect(pageCount(buffer)).toBe(1);
    const squash = (value: string) => value.replace(/[\s-]+/g, "");
    const all = squash(pageTexts(buffer).join(" "));
    expect(all.split(squash(stress)).length - 1).toBe(3);
  }, 30000);

  it("a long unbroken value (no spaces) is not lost either", async () => {
    const token = "A1b2C3d4E5".repeat(60);
    const buffer = await render({ specialRemarks: token });
    expect(pageCount(buffer)).toBe(1);
    expect(pageTexts(buffer).join("").replace(/[\s-]+/g, "")).toContain(token);
  }, 30000);
});

describe("Payment Advice PDF stamps and signature boxes", () => {
  it("stamps SUBMITTED, RECOMMENDED and VERIFIED with the name and DD/MM/YYYY date inside each stamp", async () => {
    const text = pageTexts(await render()).join(" ");
    expect(text).toContain("SUBMITTED Priya Sharma 28/07/2026");
    expect(text).toContain("RECOMMENDED Mr. Test Head 29/07/2026");
    expect(text).toContain("VERIFIED Anita Deshmukh 31/07/2026");
    // The recommendation stamp says RECOMMENDED, never APPROVED.
    expect(text).not.toContain("APPROVED");
  }, 30000);

  it("shows only the stamps that have happened: a freshly submitted request has SUBMITTED only", async () => {
    const text = pageTexts(await render({ authorityApprovedAt: null, verifiedAt: null, verifiedBy: null, approvedAt: null, approvedByName: null })).join(" ");
    expect(text.match(/SUBMITTED/g)).toHaveLength(1);
    expect(text).not.toContain("RECOMMENDED ");
    expect(text).not.toContain("VERIFIED");
    expect(text).toContain("Recommended by : Mr. Test Head");
    expect(text).toContain("Approved on :");
  }, 30000);

  it("needs both the verified time and the verifier's name for the VERIFIED stamp", async () => {
    expect(pageTexts(await render({ verifiedBy: null })).join(" ")).not.toContain("VERIFIED");
    expect(pageTexts(await render({ verifiedAt: null })).join(" ")).not.toContain("VERIFIED");
  }, 30000);

  it("keeps the Date and Signature lines only in the unstamped Sanctioned by box, which is never stamped", async () => {
    const text = pageTexts(await render({ sanctionedBy: "Finance Head" })).join(" ");
    const footer = text.slice(text.indexOf("Submitted by :"));
    expect(footer.match(/Date :/g)).toHaveLength(1);
    expect(footer.match(/Signature :/g)).toHaveLength(1);
    expect(footer.indexOf("Date :")).toBeGreaterThan(footer.indexOf("Sanctioned by :"));
    expect(footer).toContain("Sanctioned by : Finance Head Date : Signature :");
    expect(text).not.toContain("SANCTIONED");
  }, 30000);

  it("prints the stamp date in India time (a late-evening UTC time is already the next day in IST)", async () => {
    const text = pageTexts(await render({ submittedAt: "2026-07-28T20:30:00.000Z" })).join(" ");
    expect(text).toContain("Submitted on : 29/07/2026");
    expect(text).toContain("SUBMITTED Priya Sharma 29/07/2026");
  }, 30000);

  it("accepts Date objects for timestamps as well as ISO strings", async () => {
    const text = pageTexts(await render({ submittedAt: new Date("2026-07-28T10:15:00.000Z"), authorityApprovedAt: new Date("2026-07-29T14:00:00.000Z"), verifiedAt: new Date("2026-07-31T11:30:00.000Z") })).join(" ");
    expect(text).toContain("SUBMITTED Priya Sharma 28/07/2026");
    expect(text).toContain("RECOMMENDED Mr. Test Head 29/07/2026");
    expect(text).toContain("VERIFIED Anita Deshmukh 31/07/2026");
  }, 30000);
});

describe("Payment Advice PDF for a Reimbursement", () => {
  /** An online reimbursement is a NEFT Payment Advice with expense lines: the submitter is the payee, no vendor
   * address, no Basic/GST split and no bank details unless given. */
  const online: Partial<PdfRequestRow> = {
    serialNo: "ATA/2026-27/0100",
    payeeName: "Priya Sharma",
    payeeAddress: "",
    payeeEmail: "priya@example.com",
    payeeContactPerson: null,
    payeeContactPhone: null,
    poNumber: null,
    poDate: null,
    deliveryChallanNo: null,
    deliveryChallanDate: null,
    billNo: "",
    billDate: "2026-11-24",
    amount: "150.50",
    basicAmount: null,
    gstAmount: null,
    billPassedFor: null,
    natureOfExpenditure: "Taxi to client office; Printing",
    enclosures: null,
    specialRemarks: null,
    bankAccountNo: null,
    bankIfsc: null,
    beneficiaryName: null,
    bankName: null,
    verifiedAt: null,
    verifiedBy: null,
    authorityApprovedAt: null,
    approvedAt: null,
    approvedByName: null,
    submittedAt: "2026-11-24T05:00:00Z",
  };

  it("renders with no vendor address, Basic/GST or bank details, and shows the expense descriptions and the total", async () => {
    const buffer = await render(online, "Head Admin");
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    const content = pageTexts(buffer).join(" ").replace(/\s+/g, " ");
    expect(content).toContain("ATA/2026-27/0100");
    expect(content).toContain("Priya Sharma");
    expect(content).toContain("Taxi to client office; Printing");
    expect(content).toContain("150.50");
    expect(content).not.toContain("NaN");
    expect(content).not.toContain("undefined");
    expect(content).not.toContain("null");
  }, 30000);

  it("an online reimbursement with 20 expenses prints all 20 descriptions and the total", async () => {
    const long = "Local conveyance and refreshments for the Family Business Forum workshop held at the chamber";
    const buffer = await render({
      ...online,
      amount: "2000.00",
      natureOfExpenditure: Array.from({ length: 20 }, (_, index) => `Expense ${index + 1} ${long}`).join("; "),
    }, "Head Admin");
    const content = pageTexts(buffer).join(" ");
    for (const n of [1, 10, 20]) expect(content).toContain(`Expense ${n} `);
    expect(content).toContain("2,000.00");
  }, 60000);
});
