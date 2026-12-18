import { describe, expect, it } from "vitest";
import { ORG_ALPHA, pageCount, pageTexts } from "./pdf-test-utils";
import { renderRefundRequestPdf, type PdfRefundRow } from "./render";

const typical: PdfRefundRow = {
  serialNo: "REF/ATA/2026-27/0007",
  requestDate: "2026-11-17",
  submittedByName: "Sandhya Acharya",
  submittedByEmail: "sandhya@example.com",
  submittedByDepartment: "CBP",
  branch: "Head Office",
  recommendingAuthority: "ANIRUDDHA BRAHMA",
  payeeName: "Deccan Mechanical",
  payeeAddress: null,
  payeeContactPerson: null,
  payeeContactPhone: null,
  payeeEmail: null,
  payeeGstin: null,
  payeeUdyamNumber: null,
  basicAmount: "4000.00",
  gstAmount: "720.00",
  totalAmount: "4720.00",
  natureOfExpenditure: "Refund of participation fee",
  fromDate: "2026-11-01",
  bankName: "HDFC Bank",
  beneficiaryName: "Deccan Mechanical",
  bankAccountNo: "50200012345678",
  bankIfsc: "HDFC0001234",
  enclosures: null,
  specialRemarks: null,
  documents: [],
};
const render = (refund: Partial<PdfRefundRow> = {}, extra: { recommendedBy?: string | null; recommendedAt?: Date | string | null } = {}) =>
  renderRefundRequestPdf({ org: ORG_ALPHA, refund: { ...typical, ...refund }, ...extra });

describe("renderRefundRequestPdf", () => {
  it("renders a real PDF from a saved row, including the optional sections", async () => {
    const buffer = await render({
      serialNo: "REF/ATA/2026-27/0001",
      requestDate: "2026-10-16",
      payeeAddress: "Pune",
      payeeGstin: "27AAACM1234A1Z5",
      basicAmount: "1000.10",
      gstAmount: "180.20",
      totalAmount: "1180.30",
      natureOfExpenditure: "Refund of stall booking",
      fromDate: "2026-10-01",
      specialRemarks: "Cancelled stall",
      documents: [{ type: "CANCELLED_CHEQUE", fileName: "cheque.jpg" }],
    });
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buffer.length).toBeGreaterThan(2000);
    const text = pageTexts(buffer).join(" ");
    for (const section of ["SUBMITTER", "PAYEE", "THIRD PARTY REFUND", "BANK DETAILS", "ENCLOSURES AND REMARKS"]) expect(text).toContain(section);
    expect(text).toContain("Third Party Refund Request");
    expect(text).toContain("No. : REF/ATA/2026-27/0001");
    expect(text).toContain("Date : 16/10/2026");
    expect(text).toContain("FROM DATE 01/10/2026");
    expect(text).toContain("Rs. 1,000.10");
    expect(text).toContain("Rs. 180.20");
    expect(text).toContain("Rs. 1,180.30");
    expect(text).toContain("Cancelled cheque: cheque.jpg");
    expect(text.replace(/\s+/g, "")).toContain("27AAACM1234A1Z5"); // the text layer may split a long token
  }, 20000);

  it("leaves out the sections that have nothing to show", async () => {
    const text = pageTexts(await render({ bankName: null, beneficiaryName: null, bankAccountNo: null, bankIfsc: null })).join(" ");
    expect(text).not.toContain("BANK DETAILS");
    expect(text).not.toContain("ENCLOSURES AND REMARKS");
  }, 20000);

  it("never prints a document's storage path or link, only its type and file name", async () => {
    const refund = { ...typical, documents: [{ type: "EMAIL_COPY", fileName: "mail.pdf", blobPathname: "pa/org/secret/mail.pdf", blobUrl: "https://blob.example/secret" }] };
    const text = pageTexts(await renderRefundRequestPdf({ org: ORG_ALPHA, refund })).join(" ");
    expect(text).toContain("Email copy: mail.pdf");
    expect(text).not.toContain("secret");
  }, 20000);
});

describe("Refund request PDF stamp", () => {
  it("stamps the Submitted by box with the submitter's name and the request date, like the Cash Payment Voucher", async () => {
    const text = pageTexts(await render()).join(" ");
    expect(text).toContain("SUBMITTED Sandhya Acharya 17/11/2026");
    expect(text.match(/SUBMITTED/g)).toHaveLength(1);
  }, 20000);

  it("does not stamp Recommended by or Accounts Department before a recommendation, and Accounts signs by hand", async () => {
    const text = pageTexts(await render()).join(" ");
    expect(text).not.toContain("RECOMMENDED");
    expect(text).toContain("Recommended by ANIRUDDHA BRAHMA");
    expect(text).toContain("Accounts Department");
  }, 20000);

  it("the stamp adds no height: a typical refund still fits on one page", async () => {
    expect(pageCount(await render())).toBe(1);
    expect(pageTexts(await render())).toHaveLength(1);
  }, 20000);
});

describe("Refund request PDF: Recommended by stamp", () => {
  it("stamps Recommended by (name and date, in the authority's own box) once the authority has recommended it", async () => {
    const text = pageTexts(await render({}, { recommendedBy: "Aniruddha Brahma", recommendedAt: new Date("2026-11-24T10:00:00Z") })).join(" ");
    expect(text).toContain("RECOMMENDED Aniruddha Brahma 24/11/2026");
    expect(text).toContain("SUBMITTED Sandhya Acharya 17/11/2026");
    expect(text.match(/RECOMMENDED/g)).toHaveLength(1);
    expect(text.match(/SUBMITTED/g)).toHaveLength(1);
  }, 20000);

  it("falls back to the authority's name on the form when the recommender's name is not given", async () => {
    const text = pageTexts(await render({}, { recommendedAt: "2026-11-24T10:00:00Z" })).join(" ");
    expect(text).toContain("RECOMMENDED ANIRUDDHA BRAHMA 24/11/2026");
  }, 20000);

  it("a refund that is not yet recommended (or was sent back) has no Recommended stamp, and the stamps add no height", async () => {
    const pages = pageTexts(await render({}, { recommendedBy: null, recommendedAt: null }));
    expect(pages.join(" ")).not.toContain("RECOMMENDED");
    expect(pages).toHaveLength(1);
    expect(pageCount(await render({}, { recommendedBy: "A", recommendedAt: new Date() }))).toBe(1);
  }, 20000);

  it("a long refund (600-character nature, remarks and enclosures) keeps every word", async () => {
    const stress = "Refund of the participation fee collected for the stall booking that was cancelled by the organiser after the exhibition dates were changed twice. ".repeat(5).slice(0, 600);
    const buffer = await render({ natureOfExpenditure: stress, enclosures: stress, specialRemarks: stress });
    const squash = (value: string) => value.replace(/[\s-]+/g, "");
    const all = squash(pageTexts(buffer).join(" "));
    expect(all.split(squash(stress)).length - 1).toBe(3);
  }, 30000);
});
