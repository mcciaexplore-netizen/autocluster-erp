import { describe, expect, it } from "vitest";
import { ImportFileError } from "./errors";
import { STAFF_COLUMNS, isStaffExampleRow } from "./staff";
import { columnForHeader, rowsFromGrid } from "./table";

const opts = { isExample: isStaffExampleRow, max: 3, what: "staff members", sheetHint: "Fill them in." };

describe("columnForHeader", () => {
  it("matches headings without regard to case, stars, brackets and spaces, and knows other names for them", () => {
    expect(columnForHeader("Full name *", STAFF_COLUMNS)).toBe("fullName");
    expect(columnForHeader("NAME", STAFF_COLUMNS)).toBe("fullName");
    expect(columnForHeader("Recommended by", STAFF_COLUMNS)).toBe("firstAuthority");
    expect(columnForHeader("Active (Yes/No)", STAFF_COLUMNS)).toBe("active");
    expect(columnForHeader("Shoe size", STAFF_COLUMNS)).toBeNull();
    expect(columnForHeader("", STAFF_COLUMNS)).toBeNull();
  });
});

describe("rowsFromGrid", () => {
  it("keeps the file's own row numbers, skips blank rows and the template's example row", () => {
    const grid = [["Full name", "Email", "Department"], ["Example Person", "example.person@example.org", "Accounts"], [], ["Asha", "", "Accounts"], ["", "", ""], ["Ravi", "r@x.org", ""]];
    const r = rowsFromGrid(grid, STAFF_COLUMNS, opts);
    expect(r.skippedExample).toBe(true);
    expect(r.rows).toEqual([
      { rowNo: 4, raw: { fullName: "Asha", department: "Accounts" } },
      { rowNo: 6, raw: { fullName: "Ravi", email: "r@x.org" } },
    ]);
  });
  it("refuses a file without the required column, an empty file and too many rows", () => {
    expect(() => rowsFromGrid([["Email"], ["a@b.org"]], STAFF_COLUMNS, opts)).toThrow(/Full name/);
    expect(() => rowsFromGrid([], STAFF_COLUMNS, opts)).toThrow(ImportFileError);
    expect(() => rowsFromGrid([["Full name"]], STAFF_COLUMNS, opts)).toThrow(/No staff members were found/);
    expect(() => rowsFromGrid([["Full name"], ["a"], ["b"], ["c"], ["d"]], STAFF_COLUMNS, opts)).toThrow(/at most 3/);
  });
});
