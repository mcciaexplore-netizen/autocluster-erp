/**
 * The Excel report of what a dashboard tab lists (port of the original lib/advice/dashboard-report.ts): the table's
 * own columns plus the dates and remarks behind its Current Stage. No bank details; the report holds no more than the
 * dashboard can show. Pure apart from ExcelJS: the route supplies the rows (the SAME scope and filters as the page).
 */
import ExcelJS from "exceljs";
import { displayNoFor, documentLabelFor, type PaymentMode, type RequestTypeLabels } from "../document-identity";
import { pipelineStageFor, type ApprovalRecord } from "../pipeline";
import { stageFilterLabel } from "./stages";
import type { DashboardRecord } from "./rows";

const DATE_FORMAT = "dd-mm-yyyy";
const MONEY_FORMAT = "#,##0.00";

/** Absolute timestamp -> the IST calendar day it falls on, as a UTC-midnight Date: ExcelJS writes Date#getTime(), so this shows the right day whatever timezone the server runs in. */
export function istDay(value: Date | null): Date | null {
  if (!value) return null;
  return new Date(`${value.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}T00:00:00Z`);
}

export const REPORT_COLUMNS: { header: string; key: string; width: number; numFmt?: string }[] = [
  { header: "Reference", key: "reference", width: 26 },
  { header: "Document", key: "document", width: 22 },
  { header: "Payee", key: "payee", width: 28 },
  { header: "Particulars", key: "particulars", width: 44 },
  { header: "Amount (Rs.)", key: "amount", width: 16, numFmt: MONEY_FORMAT },
  { header: "Submitted On", key: "submittedOn", width: 14, numFmt: DATE_FORMAT },
  { header: "Submitted By", key: "submittedBy", width: 22 },
  { header: "Department", key: "department", width: 20 },
  { header: "Branch", key: "branch", width: 18 },
  { header: "Recommending Authority", key: "authority", width: 24 },
  { header: "Current Stage", key: "stage", width: 28 },
  { header: "Recommended On", key: "recommendedOn", width: 16, numFmt: DATE_FORMAT },
  { header: "Finance Received On", key: "receivedOn", width: 18, numFmt: DATE_FORMAT },
  { header: "Verified On", key: "verifiedOn", width: 14, numFmt: DATE_FORMAT },
  { header: "Payment Done On", key: "paidOn", width: 16, numFmt: DATE_FORMAT },
  { header: "Total Paid (Rs.)", key: "totalPaid", width: 16, numFmt: MONEY_FORMAT },
  { header: "Bill No.", key: "billNo", width: 16 },
  { header: "Revisions", key: "revisions", width: 10 },
  { header: "Remarks", key: "remarks", width: 44 },
];

/** Remarks the submitter would see on the dashboard, labelled by who wrote them, joined into one cell. */
export function remarksFor(row: Pick<DashboardRecord, "finalRejectionRemarks" | "adminRemarks" | "authorityRemarks">): string {
  return [
    row.finalRejectionRemarks ? `Rejected: ${row.finalRejectionRemarks}` : "",
    row.adminRemarks ? `Finance: ${row.adminRemarks}` : "",
    row.authorityRemarks ? `Authority: ${row.authorityRemarks}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The cell values of one report row (a plain object, so the file's content can be checked without opening Excel). */
export function reportCells(row: DashboardRecord, approvals: readonly ApprovalRecord[] = [], labels?: RequestTypeLabels) {
  const paymentMode = row.paymentMode as PaymentMode;
  const stage = pipelineStageFor(
    { status: row.status, paymentMode: row.paymentMode, totalPaid: row.totalPaid, authorityApprovedAt: row.approvedAt, financeReceivedAt: row.financeReceivedAt, verifiedAt: row.verifiedAt, paymentDoneAt: row.paymentDoneAt, revisionCount: row.revisionCount },
    row.stagePlan,
    approvals,
  );
  return {
    reference: displayNoFor(paymentMode, row.serialNo, row.cashVoucherNo),
    document: documentLabelFor(paymentMode, labels),
    payee: row.payeeName,
    particulars: row.nature,
    amount: Number(row.amount),
    submittedOn: istDay(row.submittedAt),
    submittedBy: row.submittedBy,
    department: row.submittedByDepartment,
    branch: row.branch ?? "",
    authority: row.authorityName ?? "",
    stage: stageFilterLabel(stage),
    recommendedOn: istDay(row.approvedAt),
    receivedOn: istDay(row.financeReceivedAt),
    verifiedOn: istDay(row.verifiedAt),
    paidOn: istDay(row.paymentDoneAt),
    totalPaid: Number(row.totalPaid),
    billNo: row.billNo,
    revisions: row.revisionCount,
    remarks: remarksFor(row),
  };
}

export async function buildDashboardReport(rows: DashboardRecord[], sheetName: string, approvals: ReadonlyMap<string, readonly ApprovalRecord[]> = new Map(), labels?: RequestTypeLabels): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = REPORT_COLUMNS;
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
  header.alignment = { vertical: "middle" };

  for (const row of rows) {
    const added = sheet.addRow(reportCells(row, approvals.get(row.id) ?? [], labels));
    // ExcelJS does not reliably carry column-level numFmt onto each cell, so it is set per cell (same approach as the Finance export).
    for (const column of REPORT_COLUMNS) if (column.numFmt) added.getCell(column.key).numFmt = column.numFmt;
    added.getCell("particulars").alignment = { wrapText: true, vertical: "top" };
    added.getCell("remarks").alignment = { wrapText: true, vertical: "top" };
  }

  // Filter dropdowns on every column, so the file can be re-sorted in Excel.
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: REPORT_COLUMNS.length } };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
