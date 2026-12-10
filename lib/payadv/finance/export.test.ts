import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { PaRequest } from "@/db/schema-payadv";
import { buildExportWorkbook, dateOnlyToExcelDate, EXPORT_COLUMNS, exportFileName, exportRowValues, timestampToIstExcelDate, type ExportRow } from "./export";

const request = (over: Partial<PaRequest> = {}) =>
  ({
    serialNo: "PA/2026-27/0007",
    financialYear: "2026-27",
    status: "SUBMITTED",
    rejectedAt: null,
    rejectedBy: null,
    rejectionRemarks: null,
    formDate: "2026-04-05",
    submittedAt: new Date("2026-04-05T20:00:00Z"), // 01:30 on 6 April in India
    approvedAt: null,
    approvedByName: null,
    submittedByName: "Asha Rao",
    submittedByEmail: "asha@example.org",
    submittedByDepartment: "Accounts",
    payeeName: "Acme Supplies",
    payeeAddress: "1 Main Road",
    payeeGstin: null,
    payeeUdyamNumber: null,
    payeeEmail: null,
    payeeContactPerson: null,
    payeeContactPhone: null,
    billNo: "B-1",
    billDate: "2026-04-01",
    poNumber: null,
    poDate: null,
    deliveryChallanNo: null,
    deliveryChallanDate: null,
    natureOfExpenditure: "Stationery",
    amount: "1234.50",
    billPassedFor: null,
    paymentMode: "NEFT",
    bankAccountNo: "123456",
    bankIfsc: "ABCD0123456",
    beneficiaryName: "Acme Supplies",
    enclosures: null,
    specialRemarks: null,
    revisionCount: 2,
    ...over,
  }) as unknown as PaRequest;

async function readBack(rows: ExportRow[]) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await buildExportWorkbook(rows)) as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet("Payment Advices")!;
  return { sheet, header: (sheet.getRow(1).values as unknown[]).slice(1) as string[] };
}

describe("date cells", () => {
  it("a calendar date is written as that exact day, whatever the server's zone", () => {
    expect(dateOnlyToExcelDate("2026-04-05")?.toISOString()).toBe("2026-04-05T00:00:00.000Z");
    expect(dateOnlyToExcelDate(null)).toBeNull();
    expect(dateOnlyToExcelDate("")).toBeNull();
  });

  it("a timestamp is written as the India day it falls on", () => {
    // 20:00 UTC on 5 April is already 6 April in India.
    expect(timestampToIstExcelDate(new Date("2026-04-05T20:00:00Z"))?.toISOString()).toBe("2026-04-06T00:00:00.000Z");
    expect(timestampToIstExcelDate(new Date("2026-04-05T10:00:00Z"))?.toISOString()).toBe("2026-04-05T00:00:00.000Z");
    expect(timestampToIstExcelDate(null)).toBeNull();
  });
});

describe("exportRowValues", () => {
  it("covers every column exactly once", () => {
    const values = exportRowValues({ request: request(), authorityName: "Dr. Rao" });
    expect(Object.keys(values).sort()).toEqual(EXPORT_COLUMNS.map((c) => c.key).sort());
    expect(values.recommendingAuthority).toBe("Dr. Rao");
    expect(values.amount).toBe(1234.5);
    expect(values.billPassedFor).toBeNull();
    expect(values.submittedOn?.toISOString()).toBe("2026-04-06T00:00:00.000Z");
  });

  it("shows Rejected for the rejected status, with the date and the person", () => {
    const values = exportRowValues({ request: request({ status: "REJECTED", rejectedAt: new Date("2026-05-01T04:00:00Z"), rejectedBy: "Finance Admin", rejectionRemarks: "Duplicate" }), authorityName: null });
    expect(values.status).toBe("Rejected");
    expect(values.rejectedBy).toBe("Finance Admin");
    expect(values.rejectionRemarks).toBe("Duplicate");
    expect(values.rejectedOn?.toISOString()).toBe("2026-05-01T00:00:00.000Z");
    expect(values.recommendingAuthority).toBe("");
  });
});

describe("buildExportWorkbook", () => {
  it("keeps the column order (Finance's Tally entry depends on it) and freezes a bold header row", async () => {
    const { sheet, header } = await readBack([]);
    expect(header).toEqual(EXPORT_COLUMNS.map((c) => c.header));
    expect(header.slice(0, 3)).toEqual(["Serial No.", "Financial Year", "Status"]);
    expect(header.at(-1)).toBe("Revision Count");
    expect(sheet.getRow(1).font?.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(sheet.rowCount).toBe(1);
  });

  it("writes one row per request, dates as real date cells in dd-mm-yyyy and amounts as numbers", async () => {
    const { sheet, header } = await readBack([
      { request: request(), authorityName: "Dr. Rao" },
      { request: request({ serialNo: "CV/2026-27/0002", paymentMode: "CASH", amount: "500.00", billPassedFor: "450.00" }), authorityName: null },
    ]);
    expect(sheet.rowCount).toBe(3);
    const col = (name: string) => header.indexOf(name) + 1;
    const first = sheet.getRow(2);
    expect(first.getCell(col("Serial No.")).value).toBe("PA/2026-27/0007");
    expect(first.getCell(col("Recommending Authority")).value).toBe("Dr. Rao");
    expect(first.getCell(col("Amount")).value).toBe(1234.5);
    expect(first.getCell(col("Amount")).numFmt).toBe("#,##0.00");
    const formDate = first.getCell(col("Form Date"));
    expect(formDate.value).toBeInstanceOf(Date);
    expect((formDate.value as Date).toISOString()).toBe("2026-04-05T00:00:00.000Z");
    expect(formDate.numFmt).toBe("dd-mm-yyyy");
    expect((first.getCell(col("Submitted On")).value as Date).toISOString()).toBe("2026-04-06T00:00:00.000Z");
    const second = sheet.getRow(3);
    expect(second.getCell(col("Payment Mode")).value).toBe("CASH");
    expect(second.getCell(col("Bill Passed For")).value).toBe(450);
    expect(first.getCell(col("Bill Passed For")).value).toBeNull();
  });
});

describe("exportFileName", () => {
  it("uses the organisation's own code and the date", () => {
    expect(exportFileName("MCCIA", "2026-12-09")).toBe("MCCIA-Payment-Advices-2026-12-09.xlsx");
  });

  it("never lets an odd code break the header", () => {
    expect(exportFileName('a b/"c"', "2026-12-09")).toBe("a-b--c--Payment-Advices-2026-12-09.xlsx");
    expect(exportFileName("", "2026-12-09")).toBe("Payment-Desk-Payment-Advices-2026-12-09.xlsx");
  });
});
