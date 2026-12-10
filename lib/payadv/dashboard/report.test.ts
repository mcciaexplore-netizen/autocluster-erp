import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { REPORT_COLUMNS, buildDashboardReport, istDay, remarksFor, reportCells } from "./report";
import type { DashboardRecord } from "./rows";

const record = (over: Partial<DashboardRecord> = {}): DashboardRecord => ({
  id: "r1",
  requestType: "PAYMENT_ADVICE",
  serialNo: "ORG/NEFT/2026-27/0001",
  cashVoucherNo: null,
  paymentMode: "NEFT",
  payeeName: "Acme",
  nature: "Printing",
  amount: "1500.50",
  billNo: "B-1",
  submittedBy: "Asha",
  submittedByDepartment: "Sales",
  branch: null,
  recommendingAuthorityId: "a1",
  authorityName: "Dr. Rao",
  submittedAt: new Date("2026-09-01T20:00:00Z"),
  updatedAt: null,
  status: "SUBMITTED",
  approvedAt: null,
  rejectedAt: null,
  authorityRemarks: null,
  adminRemarks: null,
  sentBackAt: null,
  editTokenExpiresAt: null,
  financeReceivedAt: null,
  verifiedAt: null,
  paymentDoneAt: null,
  totalPaid: "0",
  revisionCount: 0,
  finalRejectedAt: null,
  finalRejectionRemarks: null,
  stagePlan: [],
  ...over,
});

describe("the Excel report", () => {
  it("has the original's columns, in order", () => {
    expect(REPORT_COLUMNS.map((c) => c.header)).toEqual([
      "Reference", "Document", "Payee", "Particulars", "Amount (Rs.)", "Submitted On", "Submitted By", "Department", "Branch", "Recommending Authority", "Current Stage",
      "Recommended On", "Finance Received On", "Verified On", "Payment Done On", "Total Paid (Rs.)", "Bill No.", "Revisions", "Remarks",
    ]);
  });

  it("dates are the IST calendar day, written as a UTC midnight so Excel shows the right day anywhere", () => {
    // 20:00 UTC on 1 Sep is 01:30 IST on 2 Sep.
    expect(istDay(new Date("2026-09-01T20:00:00Z"))?.toISOString()).toBe("2026-09-02T00:00:00.000Z");
    expect(istDay(null)).toBeNull();
  });

  it("a row's cells: reference, document, stage named as the filter names it, money as numbers", () => {
    const cells = reportCells(record({ approvedAt: new Date("2026-09-03T05:00:00Z"), authorityRemarks: "fine" }));
    expect(cells).toMatchObject({ reference: "ORG/NEFT/2026-27/0001", document: "Payment Advice", amount: 1500.5, stage: "Awaiting Finance Review", branch: "", authority: "Dr. Rao", remarks: "Authority: fine" });
    expect(reportCells(record({ paymentMode: "CASH", cashVoucherNo: "ORG/CASH/9", status: "APPROVED", paymentDoneAt: new Date() })).stage).toBe("Payment Done (Cash)");
  });

  it("remarks are labelled by who wrote them", () => {
    expect(remarksFor({ finalRejectionRemarks: "no", adminRemarks: "fix bill", authorityRemarks: "ok" })).toBe("Rejected: no\nFinance: fix bill\nAuthority: ok");
    expect(remarksFor({ finalRejectionRemarks: null, adminRemarks: null, authorityRemarks: null })).toBe("");
  });

  it("builds a workbook with a header row and one row per request, and nothing else", async () => {
    const buffer = await buildDashboardReport([record({ id: "a" }), record({ id: "b", serialNo: "ORG/NEFT/2026-27/0002" })], "Recommendation History");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Recommendation History")!;
    expect(sheet.rowCount).toBe(3);
    expect(sheet.getRow(1).getCell(1).value).toBe("Reference");
    expect(sheet.getRow(2).getCell(1).value).toBe("ORG/NEFT/2026-27/0001");
    expect(sheet.getRow(3).getCell(1).value).toBe("ORG/NEFT/2026-27/0002");
    expect(sheet.getRow(2).getCell(5).value).toBe(1500.5);
  });
});
