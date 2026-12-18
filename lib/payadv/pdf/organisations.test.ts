import { describe, expect, it } from "vitest";
import { imageCount, makeTestLogoPng, ORG_ALPHA, ORG_BETA, pageCount, pageTexts } from "./pdf-test-utils";
import { resolveLogo } from "./logo";
import { letterheadTitleOf, type PdfOrg } from "./types";
import {
  renderCashVoucherPdf,
  renderPaymentAdvicePdf,
  renderRefundRequestPdf,
  type PdfCashVoucherItem,
  type PdfRefundRow,
  type PdfRequestRow,
} from "./render";

const request: PdfRequestRow = {
  serialNo: "X/2026-27/0001", cashVoucherNo: "CASH/X/2026-27/0001", paymentMode: "NEFT", formDate: "2026-07-28", branch: "Main",
  payeeName: "Acme Test Pvt Ltd", payeeAddress: "1 Test Street", payeeEmail: null, payeeContactPerson: null, payeeContactPhone: null,
  poNumber: null, poDate: null, deliveryChallanNo: null, deliveryChallanDate: null, billNo: "B1", billDate: "2026-07-20",
  amount: "1000.00", basicAmount: null, gstAmount: null, billPassedFor: null, natureOfExpenditure: "Supplies", enclosures: null, specialRemarks: null,
  bankAccountNo: "1", bankIfsc: "HDFC0001234", beneficiaryName: "Acme", bankName: "HDFC",
  submittedByName: "Priya", submittedAt: "2026-07-28T10:00:00Z", authorityApprovedAt: null, verifiedAt: null, verifiedBy: null, approvedAt: null, approvedByName: null,
};
const items: PdfCashVoucherItem[] = [{ description: "Tea", amount: "10.00" }];
const refund: PdfRefundRow = {
  serialNo: "REF/X/2026-27/0001", requestDate: "2026-11-17", submittedByName: "Priya", submittedByEmail: "p@example.com", submittedByDepartment: "ADMIN",
  branch: "Main", recommendingAuthority: "Head", payeeName: "Acme", payeeAddress: null, payeeContactPerson: null, payeeContactPhone: null, payeeEmail: null,
  payeeGstin: null, payeeUdyamNumber: null, basicAmount: "100.00", gstAmount: "18.00", totalAmount: "118.00", natureOfExpenditure: "Refund", fromDate: "2026-11-01",
  bankName: null, beneficiaryName: null, bankAccountNo: null, bankIfsc: null, enclosures: null, specialRemarks: null, documents: [],
};

const renderAll = async (org: PdfOrg) => ({
  advice: await renderPaymentAdvicePdf({ org, request, recommendingAuthorityName: "Head" }),
  voucher: await renderCashVoucherPdf({ org, request: { ...request, paymentMode: "CASH" }, items, recommendingAuthorityName: "Head" }),
  refund: await renderRefundRequestPdf({ org, refund }),
});

describe("each organisation's documents carry its own letterhead", () => {
  it("Alpha: its heading in capitals, its address and form number on the right documents; nothing of Beta's", async () => {
    const { advice, voucher, refund: refundPdf } = await renderAll(ORG_ALPHA);
    const adviceText = pageTexts(advice).join(" ");
    expect(adviceText).toContain("ALPHA TRADERS ASSOCIATION OF COMMERCE AND INDUSTRY");
    expect(adviceText).toContain("ATA / FIN / PAD / 007");
    const voucherText = pageTexts(voucher).join(" ");
    expect(voucherText).toContain("ALPHA TRADERS ASSOCIATION OF COMMERCE AND INDUSTRY");
    expect(voucherText).toContain("12 Market Road, Alphaville 400 001.");
    // The refund heading is printed as the organisation typed it.
    expect(pageTexts(refundPdf).join(" ")).toContain("Alpha Traders Association of Commerce and Industry");
    for (const pdf of [advice, voucher, refundPdf]) {
      const text = pageTexts(pdf).join(" ");
      expect(text).not.toContain("Beta");
      expect(text).not.toContain("BETA");
      expect(text).not.toContain("Betapur");
    }
  }, 60000);

  it("Beta: no letterhead title falls back to the name; no form number prints nothing", async () => {
    expect(letterheadTitleOf(ORG_BETA)).toBe("Beta Welfare Society");
    const { advice, voucher, refund: refundPdf } = await renderAll(ORG_BETA);
    const adviceText = pageTexts(advice).join(" ");
    expect(adviceText).toContain("BETA WELFARE SOCIETY");
    expect(adviceText).not.toContain("ATA / FIN");
    expect(adviceText).not.toContain("/ 007");
    const voucherText = pageTexts(voucher).join(" ");
    expect(voucherText).toContain("BETA WELFARE SOCIETY");
    expect(voucherText).toContain("44 Lake View Lane, Betapur 500 002.");
    expect(pageTexts(refundPdf).join(" ")).toContain("Beta Welfare Society");
    for (const pdf of [advice, voucher, refundPdf]) {
      const text = pageTexts(pdf).join(" ");
      expect(text).not.toContain("Alpha");
      expect(text).not.toContain("ALPHA");
      expect(text).not.toContain("Alphaville");
    }
  }, 60000);

  it("carries nothing of the original organisation's hardcoded wording", async () => {
    for (const org of [ORG_ALPHA, ORG_BETA]) {
      const { advice, voucher, refund: refundPdf } = await renderAll(org);
      for (const pdf of [advice, voucher, refundPdf]) {
        const text = pageTexts(pdf).join(" ").toUpperCase();
        for (const word of ["MCCIA", "MAHRATTA", "SENAPATI", "ACTT", "PUNE 411 016"]) expect(text).not.toContain(word);
      }
    }
  }, 60000);

  it("an organisation with no address prints no address line on the voucher", async () => {
    const text = pageTexts(await renderCashVoucherPdf({ org: { ...ORG_BETA, address: "" }, request: { ...request, paymentMode: "CASH" }, items, recommendingAuthorityName: "Head" })).join(" ");
    expect(text).toContain("BETA WELFARE SOCIETY CASH PAYMENT VOUCHER");
  }, 30000);

  it("the title uses the letterhead title even when the name differs, and ignores a blank one", () => {
    expect(letterheadTitleOf({ name: "Short", letterheadTitle: "The Long Official Name" })).toBe("The Long Official Name");
    expect(letterheadTitleOf({ name: "Short", letterheadTitle: "   " })).toBe("Short");
    expect(letterheadTitleOf({ name: "Short", letterheadTitle: null })).toBe("Short");
  });
});

describe("logo", () => {
  it("draws one logo image when the organisation has one", async () => {
    const { advice, voucher, refund: refundPdf } = await renderAll(ORG_ALPHA);
    for (const pdf of [advice, voucher, refundPdf]) expect(imageCount(pdf)).toBe(1);
  }, 60000);

  it("a missing logo does not break rendering: same pages and text, no image", async () => {
    const withLogo = await renderAll(ORG_ALPHA);
    const without = await renderAll({ ...ORG_ALPHA, logo: null });
    for (const key of ["advice", "voucher", "refund"] as const) {
      expect(without[key].subarray(0, 5).toString()).toBe("%PDF-");
      expect(imageCount(without[key])).toBe(0);
      expect(pageCount(without[key])).toBe(pageCount(withLogo[key]));
      expect(pageTexts(without[key])).toEqual(pageTexts(withLogo[key]));
    }
  }, 90000);

  it("accepts the logo bytes as a plain Uint8Array", async () => {
    const png = new Uint8Array(makeTestLogoPng([10, 90, 40]));
    const pdf = await renderPaymentAdvicePdf({ org: { ...ORG_BETA, logo: { data: png, format: "png" } }, request, recommendingAuthorityName: "Head" });
    expect(imageCount(pdf)).toBe(1);
  }, 30000);

  it("a damaged or unsupported logo file never stops a document: it prints without the logo", async () => {
    const damagedPng = Buffer.concat([makeTestLogoPng().subarray(0, 40), Buffer.from("not really an image")]);
    for (const data of [damagedPng, Buffer.from("this is not an image at all"), Buffer.alloc(0)]) {
      const org: PdfOrg = { ...ORG_ALPHA, logo: { data, format: "png" } };
      const { advice, voucher, refund: refundPdf } = await renderAll(org);
      for (const pdf of [advice, voucher, refundPdf]) {
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
        expect(imageCount(pdf)).toBe(0);
      }
      expect(pageTexts(advice).join(" ")).toContain("ALPHA TRADERS ASSOCIATION");
    }
  }, 90000);

  it("resolveLogo reads the real format from the file's first bytes", () => {
    expect(resolveLogo(null)).toBeNull();
    expect(resolveLogo({ data: Buffer.alloc(0), format: "png" })).toBeNull();
    expect(resolveLogo({ data: Buffer.from("plain text, not an image"), format: "png" })).toBeNull();
    expect(resolveLogo({ data: makeTestLogoPng(), format: "jpg" })?.format).toBe("png");
    expect(resolveLogo({ data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]), format: "png" })?.format).toBe("jpg");
  });
});
