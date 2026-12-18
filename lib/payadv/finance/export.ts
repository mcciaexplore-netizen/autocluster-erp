/**
 * The Finance Excel export (port of the original app/api/admin/export/route.ts): same columns in the same order
 * (Finance uses this file for Tally entry, so the order is stable), real Excel date cells in dd-mm-yyyy, amounts as
 * numbers, a frozen bold header row. Pure: the route loads the rows (with the table's own condition) and calls this.
 */
import ExcelJS from "exceljs";
import type { PaRequest } from "@/db/schema-payadv";

export interface ExportRow {
  request: PaRequest;
  /** The Recommending Authority's name (a join, not a column). */
  authorityName: string | null;
}

const DATE_FORMAT = "dd-mm-yyyy";
const MONEY_FORMAT = "#,##0.00";

export const EXPORT_COLUMNS: { header: string; key: string; width: number; numFmt?: string }[] = [
  { header: "Serial No.", key: "serialNo", width: 22 },
  { header: "Financial Year", key: "financialYear", width: 14 },
  { header: "Status", key: "status", width: 12 },
  { header: "Rejected On", key: "rejectedOn", width: 14, numFmt: DATE_FORMAT },
  { header: "Rejected By", key: "rejectedBy", width: 20 },
  { header: "Rejection Remarks", key: "rejectionRemarks", width: 36 },
  { header: "Form Date", key: "formDate", width: 12, numFmt: DATE_FORMAT },
  { header: "Submitted On", key: "submittedOn", width: 14, numFmt: DATE_FORMAT },
  { header: "Approved On", key: "approvedOn", width: 14, numFmt: DATE_FORMAT },
  { header: "Approved By", key: "approvedBy", width: 20 },
  { header: "Submitted By", key: "submittedBy", width: 20 },
  { header: "Submitter Email", key: "submitterEmail", width: 26 },
  { header: "Department", key: "department", width: 20 },
  { header: "Recommending Authority", key: "recommendingAuthority", width: 28 },
  { header: "Payee Name", key: "payeeName", width: 24 },
  { header: "Payee Address", key: "payeeAddress", width: 30 },
  { header: "Payee GSTIN", key: "payeeGstin", width: 18 },
  { header: "Payee Udyam", key: "payeeUdyam", width: 18 },
  { header: "Payee Email", key: "payeeEmail", width: 24 },
  { header: "Contact Person", key: "contactPerson", width: 20 },
  { header: "Contact Phone", key: "contactPhone", width: 16 },
  { header: "Bill No.", key: "billNo", width: 16 },
  { header: "Bill Date", key: "billDate", width: 12, numFmt: DATE_FORMAT },
  { header: "PO No.", key: "poNo", width: 16 },
  { header: "PO Date", key: "poDate", width: 12, numFmt: DATE_FORMAT },
  { header: "Delivery Challan No.", key: "deliveryChallanNo", width: 18 },
  { header: "Delivery Challan Date", key: "deliveryChallanDate", width: 16, numFmt: DATE_FORMAT },
  { header: "Nature of Expenditure", key: "natureOfExpenditure", width: 40 },
  { header: "Amount", key: "amount", width: 14, numFmt: MONEY_FORMAT },
  { header: "Bill Passed For", key: "billPassedFor", width: 14, numFmt: MONEY_FORMAT },
  { header: "Payment Mode", key: "paymentMode", width: 12 },
  { header: "Bank A/c No.", key: "bankAccountNo", width: 18 },
  { header: "IFSC", key: "bankIfsc", width: 14 },
  { header: "Beneficiary Name", key: "beneficiaryName", width: 22 },
  { header: "Enclosures", key: "enclosures", width: 30 },
  { header: "Special Remarks", key: "specialRemarks", width: 30 },
  { header: "Revision Count", key: "revisionCount", width: 12 },
];

/** A pure calendar date ("YYYY-MM-DD") as a UTC-midnight Date: ExcelJS writes the exact calendar day, whatever the server's zone. */
export function dateOnlyToExcelDate(value: string | null): Date | null {
  if (!value) return null;
  return new Date(`${value}T00:00:00Z`);
}

/** An absolute time as the India calendar date it falls on, as a UTC-midnight Date (same reason). */
export function timestampToIstExcelDate(value: Date | null): Date | null {
  if (!value) return null;
  return new Date(`${value.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}T00:00:00Z`);
}

const DATE_KEYS = EXPORT_COLUMNS.filter((c) => c.numFmt === DATE_FORMAT).map((c) => c.key);
const MONEY_KEYS = EXPORT_COLUMNS.filter((c) => c.numFmt === MONEY_FORMAT).map((c) => c.key);

/** One export row, keyed by column. */
export function exportRowValues({ request: r, authorityName }: ExportRow) {
  return {
    serialNo: r.serialNo,
    financialYear: r.financialYear,
    status: r.status === "REJECTED" ? "Rejected" : r.status,
    rejectedOn: timestampToIstExcelDate(r.rejectedAt),
    rejectedBy: r.rejectedBy ?? "",
    rejectionRemarks: r.rejectionRemarks ?? "",
    formDate: dateOnlyToExcelDate(r.formDate),
    submittedOn: timestampToIstExcelDate(r.submittedAt),
    approvedOn: timestampToIstExcelDate(r.approvedAt),
    approvedBy: r.approvedByName ?? "",
    submittedBy: r.submittedByName,
    submitterEmail: r.submittedByEmail,
    department: r.submittedByDepartment,
    recommendingAuthority: authorityName ?? "",
    payeeName: r.payeeName,
    payeeAddress: r.payeeAddress,
    payeeGstin: r.payeeGstin ?? "",
    payeeUdyam: r.payeeUdyamNumber ?? "",
    payeeEmail: r.payeeEmail ?? "",
    contactPerson: r.payeeContactPerson ?? "",
    contactPhone: r.payeeContactPhone ?? "",
    billNo: r.billNo,
    billDate: dateOnlyToExcelDate(r.billDate),
    poNo: r.poNumber ?? "",
    poDate: dateOnlyToExcelDate(r.poDate),
    deliveryChallanNo: r.deliveryChallanNo ?? "",
    deliveryChallanDate: dateOnlyToExcelDate(r.deliveryChallanDate),
    natureOfExpenditure: r.natureOfExpenditure,
    amount: Number(r.amount),
    billPassedFor: r.billPassedFor ? Number(r.billPassedFor) : null,
    paymentMode: r.paymentMode,
    bankAccountNo: r.bankAccountNo ?? "",
    bankIfsc: r.bankIfsc ?? "",
    beneficiaryName: r.beneficiaryName ?? "",
    enclosures: r.enclosures ?? "",
    specialRemarks: r.specialRemarks ?? "",
    revisionCount: r.revisionCount,
  };
}

export async function buildExportWorkbook(rows: ExportRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Payment Advices", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = EXPORT_COLUMNS.map(({ header, key, width }) => ({ header, key, width }));
  sheet.getRow(1).font = { bold: true };
  // ExcelJS does not reliably apply a column-level numFmt to each cell, so the format is set on every cell after the row is added.
  for (const row of rows) {
    const added = sheet.addRow(exportRowValues(row));
    for (const key of DATE_KEYS) added.getCell(key).numFmt = DATE_FORMAT;
    for (const key of MONEY_KEYS) added.getCell(key).numFmt = MONEY_FORMAT;
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** "<code>-Payment-Advices-<YYYY-MM-DD>.xlsx": the original's MCCIA-Payment-Advices-<date>.xlsx with the organisation's own code. */
export function exportFileName(orgCode: string, today: string): string {
  const safe = orgCode.replace(/[^A-Za-z0-9._-]/g, "-") || "Payment-Desk";
  return `${safe}-Payment-Advices-${today}.xlsx`;
}
