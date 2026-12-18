/**
 * Writes sample Payment Desk PDFs (Payment Advice, Cash Voucher, online Reimbursement, Refund request) for two
 * FAKE organisations, to look at the layout by eye. Not used by the app or the tests.
 *
 *   npx vite-node scripts/payadv-render-test-pdf.tsx [output-folder]
 *
 * (vite-node, not tsx: the PDF renderer's hyphenation package is ESM-only, which tsx's CommonJS mode cannot load.)
 *
 * Output folder: the first argument, else <system temp>/payadv-pdfs. Pass a logo file (PNG or JPEG) as the second
 * argument to draw it instead of the generated test logo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeTestLogoPng, ORG_ALPHA, ORG_BETA } from "../lib/payadv/pdf/pdf-test-utils";
import {
  pdfFileName,
  renderCashVoucherPdf,
  renderPaymentAdvicePdf,
  renderRefundRequestPdf,
  type PdfCashVoucherItem,
  type PdfOrg,
  type PdfRefundRow,
  type PdfRequestRow,
} from "../lib/payadv/pdf/render";

const stress =
  "Reimbursement for travel, boarding and lodging expenses incurred during the official visit to New Delhi for the Annual Trade Policy Consultation with the Ministry of Commerce and Industry, including flight tickets for two officials, three nights of hotel accommodation at India Habitat Centre, local conveyance by taxi between the airport, hotel and ministry office, and per-diem meal expenses as per the approved travel policy circular dated 12th June 2026. "
    .repeat(2)
    .slice(0, 600);

function request(prefix: string, over: Partial<PdfRequestRow> = {}): PdfRequestRow {
  return {
    serialNo: `${prefix}/2026-27/0001`,
    cashVoucherNo: `CASH/${prefix}/2026-27/0001`,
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
    natureOfExpenditure: stress,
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
    ...over,
  };
}

const voucherItems: PdfCashVoucherItem[] = [
  "Local conveyance for industry delegation meeting and return travel",
  "Printing and binding of workshop participant material and feedback forms",
  "Refreshments for committee meeting attended by invited industry members",
  "Stationery purchased for the export documentation training programme",
  "Courier charges for dispatch of membership certificates and supporting papers",
  "Parking and toll expenses incurred during official visits to member units",
  "Emergency purchase of electrical accessories for the conference hall",
  "Photocopying and colour printing for regulatory awareness seminar",
  "Local transport for delivery of event material to the exhibition venue",
  "Miscellaneous consumables purchased for the monthly departmental meeting",
].map((description, index) => ({
  billDate: index % 3 === 0 ? null : `2026-08-${String(index + 10).padStart(2, "0")}`,
  billNo: index % 4 === 0 ? null : `INV-${String(index + 1).padStart(3, "0")}`,
  description,
  amount: String(250 + index * 137.25),
  sortOrder: index,
}));

const refund = (prefix: string): PdfRefundRow => ({
  serialNo: `REF/${prefix}/2026-27/0001`,
  requestDate: "2026-10-16",
  submittedByName: "Test Submitter",
  submittedByEmail: "t@example.com",
  submittedByDepartment: "ADMIN",
  branch: "Head Office",
  recommendingAuthority: "Head Admin",
  payeeName: "Pune Expo Services",
  payeeAddress: "Pune",
  payeeContactPerson: null,
  payeeContactPhone: null,
  payeeEmail: null,
  payeeGstin: "27AAACM1234A1Z5",
  payeeUdyamNumber: null,
  basicAmount: "1000.10",
  gstAmount: "180.20",
  totalAmount: "1180.30",
  natureOfExpenditure: "Refund of stall booking",
  fromDate: "2026-10-01",
  bankName: "HDFC Bank",
  beneficiaryName: "Pune Expo Services",
  bankAccountNo: "1234567890",
  bankIfsc: "HDFC0001234",
  enclosures: null,
  specialRemarks: "Cancelled stall",
  documents: [{ type: "CANCELLED_CHEQUE", fileName: "cheque.jpg" }],
});

async function main() {
  const outDir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "payadv-pdfs"));
  const logoFile = process.argv[3];
  fs.mkdirSync(outDir, { recursive: true });

  const orgs: { prefix: string; org: PdfOrg }[] = [
    { prefix: "ATA", org: logoFile ? { ...ORG_ALPHA, logo: { data: fs.readFileSync(logoFile), format: /\.jpe?g$/i.test(logoFile) ? "jpg" : "png" } } : ORG_ALPHA },
    { prefix: "BWS", org: { ...ORG_BETA, logo: logoFile ? null : { data: makeTestLogoPng([120, 40, 20]), format: "png" } } },
  ];

  const write = (name: string, buffer: Buffer) => {
    const file = path.join(outDir, name);
    fs.writeFileSync(file, buffer);
    console.log("Wrote", file, buffer.length, "bytes");
  };

  for (const { prefix, org } of orgs) {
    const authority = "Applied AI Studio: Mr. Test Head";
    const advice = request(prefix);
    write(`${prefix}-${pdfFileName(advice.serialNo)}`, await renderPaymentAdvicePdf({ org, request: advice, recommendingAuthorityName: authority }));

    const online = request(prefix, {
      serialNo: `${prefix}/2026-27/0002`, payeeName: "Priya Sharma", payeeAddress: "", payeeEmail: "priya@example.com", payeeContactPerson: null, payeeContactPhone: null,
      poNumber: null, poDate: null, deliveryChallanNo: null, deliveryChallanDate: null, billNo: "", amount: "150.50", basicAmount: null, gstAmount: null, billPassedFor: null,
      natureOfExpenditure: "Taxi to client office; Printing", enclosures: null, specialRemarks: null, bankAccountNo: null, bankIfsc: null, beneficiaryName: null, bankName: null,
      verifiedAt: null, verifiedBy: null, authorityApprovedAt: null, approvedAt: null, approvedByName: null,
    });
    write(`${prefix}-reimbursement-online-${pdfFileName(online.serialNo)}`, await renderPaymentAdvicePdf({ org, request: online, recommendingAuthorityName: authority }));

    const voucher = request(prefix, { paymentMode: "CASH", payeeName: "Acme Test Pvt Ltd" });
    write(`${prefix}-${pdfFileName(voucher.cashVoucherNo ?? voucher.serialNo, "cash-voucher")}`, await renderCashVoucherPdf({ org, request: voucher, items: voucherItems, recommendingAuthorityName: authority }));

    const refundRow = refund(prefix);
    write(`${prefix}-${pdfFileName(refundRow.serialNo, "refund")}`, await renderRefundRequestPdf({ org, refund: refundRow, recommendedBy: "Head Admin", recommendedAt: "2026-10-18T09:00:00.000Z" }));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
