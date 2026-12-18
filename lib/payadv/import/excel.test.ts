import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ImportFileError } from "./errors";
import { problemRowsWorkbook, readGrid, readStaffFile, readVendorFile, staffTemplate, vendorTemplate } from "./excel";
import { MAX_IMPORT_BYTES } from "./table";

const enc = (s: string) => new TextEncoder().encode(s);
async function xlsx(sheet: string, grid: (string | number)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  grid.forEach((r) => ws.addRow(r));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("templates", () => {
  it("the staff template has the sheets, the headings, an example row and the organisation's own lists", async () => {
    const bytes = await staffTemplate({ departments: ["Accounts", "Stores"], branches: ["Head Office"], designations: [], authorities: ["Director"] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Staff", "How to fill", "Lists"]);
    expect(wb.getWorksheet("Staff")!.getRow(1).getCell(1).value).toBe("Full name *");
    expect(wb.getWorksheet("Lists")!.getRow(1).values).toEqual([undefined, "Department", "Branch", "Recommending authority", "Recommending authority (second)"]);
    expect(wb.getWorksheet("Lists")!.getRow(3).getCell(1).value).toBe("Stores");
  });

  it("a filled-in template reads back (the example row is skipped)", async () => {
    const bytes = await staffTemplate({ departments: ["Accounts"], branches: [], designations: [], authorities: [] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const ws = wb.getWorksheet("Staff")!;
    ws.addRow({ fullName: "Asha Kulkarni", department: "Accounts" });
    ws.getRow(4).getCell(1).value = "Asha Kulkarni";
    const filled = new Uint8Array(await wb.xlsx.writeBuffer());
    const r = await readStaffFile(filled, "staff.xlsx");
    expect(r.skippedExample).toBe(true);
    expect(r.rows.map((x) => x.raw.fullName)).toContain("Asha Kulkarni");
    const v = await readVendorFile(await xlsx("Vendors", [["Company name *", "GSTIN"], ["Acme", "27AAAPL1234C1ZV"]]), "v.xlsx");
    expect(v.rows).toEqual([{ rowNo: 2, raw: { companyName: "Acme", gstin: "27AAAPL1234C1ZV" } }]);
    expect((await vendorTemplate()).byteLength).toBeGreaterThan(1000);
  });
});

describe("readGrid", () => {
  it("reads a csv (utf-8 or Windows-1252) and keeps row numbers", async () => {
    expect(await readGrid(enc("Full name,Email\nAsha,a@b.org\n"), "x.csv", "Staff")).toEqual([["Full name", "Email"], ["Asha", "a@b.org"]]);
    const win = new Uint8Array([...enc("Full name\nJos"), 0xe9]);
    expect((await readGrid(win, "x.csv", "Staff"))[1][0]).toBe("José");
  });
  it("reads the named sheet, else the first, with numbers as text", async () => {
    const bytes = await xlsx("Whatever", [["Company name", "Phone"], ["Acme", 9822012345]]);
    const grid = await readGrid(bytes, "x.xlsx", "Vendors");
    expect(grid[1]).toEqual(["Acme", "9822012345"]);
  });
  it("refuses other file types, unreadable files and files that are too big", async () => {
    await expect(readGrid(enc("x"), "x.xls", "Staff")).rejects.toThrow(/\.xlsx/);
    await expect(readGrid(enc("not a zip"), "x.xlsx", "Staff")).rejects.toThrow(ImportFileError);
    await expect(readGrid(new Uint8Array(MAX_IMPORT_BYTES + 1), "x.csv", "Staff")).rejects.toThrow(/900 KB/);
  });
});

describe("problemRowsWorkbook", () => {
  it("lists the problems next to the original values", async () => {
    const bytes = await problemRowsWorkbook("vendors", [{ rowNo: 7, raw: { companyName: "Bad Co", gstin: "X" }, problems: ["Row 7: GSTIN “X” should be 15 letters."] }]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const ws = wb.getWorksheet("Vendors")!;
    expect(ws.getRow(2).getCell(1).value).toBe("Bad Co");
    expect(String(ws.getRow(2).getCell(10).value)).toContain("Was row 7: GSTIN");
  });
});
