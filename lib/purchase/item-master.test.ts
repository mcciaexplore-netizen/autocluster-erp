import { describe, expect, it } from "vitest";
import { checkMasterRows, emptyMapping, importableRows, importSummary, isServiceTariff, mappingProblem, masterColumnFor, parseCsv, rowsFromTable, tariffOf, type ExistingItem, type MasterContext, type MasterMapping, type MasterRow } from "./item-master";

const CAT = "cat-1";
const CAT2 = "cat-2";
const UNIT = "unit-1";
const ctx = (existing: ExistingItem[] = []): MasterContext => ({
  byCode: new Map(existing.map((e) => [e.code.toUpperCase(), e])),
  nameToCode: new Map(existing.map((e) => [e.name.toLowerCase(), e.code])),
  categoryIds: new Set([CAT, CAT2]),
  unitIds: new Set([UNIT]),
  deptCodes: new Set(["ENV", "RPT"]),
});
const mapping = (over: Partial<MasterMapping> = {}): MasterMapping => ({ categoryId: CAT, unitId: UNIT, groups: {}, ...over });
const row = (n: number, over: Partial<MasterRow> = {}): MasterRow => ({ rowNo: n, itemNo: `DEMO-${n}`, desc: `Demo item ${n}`, group: "", store: "", tariff: "", ...over });
const item = (over: Partial<ExistingItem> = {}): ExistingItem => ({ id: "i1", code: "DEMO-1", name: "Demo item 1", hsnCode: null, storagePlace: null, hasDepartment: false, ...over });

describe("reading the file", () => {
  it("finds the columns by name whatever the capitals, spaces and underscores", () => {
    expect(masterColumnFor("ItemNo")).toBe("itemNo");
    expect(masterColumnFor(" item no ")).toBe("itemNo");
    expect(masterColumnFor("ITEM_DESC")).toBe("desc");
    expect(masterColumnFor("Item_Group")).toBe("group");
    expect(masterColumnFor("Store Name")).toBe("store");
    expect(masterColumnFor("TariffHeadNo")).toBe("tariff");
    expect(masterColumnFor("HSN")).toBe("tariff");
    expect(masterColumnFor("Colour")).toBeNull();
  });
  it("reads CSV with quotes, doubled quotes, commas and line breaks inside quotes, and a leading mark", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n"line\nbreak",z')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["line\nbreak", "z"]]);
    expect(parseCsv("a,b")).toEqual([["a", "b"]]);
    expect(parseCsv("")).toEqual([]);
  });
  it("finds the header row among the first five, keeps the file's row numbers and skips blank rows", () => {
    const t = [["Old master"], [""], ["ItemNo", "ItemDesc", "Item_Group", "StoreName", "TariffHeadNo"], ["A1", "  Demo  item ", "G1", "S1", "0123"], ["", "", "", "", ""], ["A2", "Other", "", "", ""]];
    const { rows, missing } = rowsFromTable(t);
    expect(missing).toEqual([]);
    expect(rows).toEqual([
      { rowNo: 4, itemNo: "A1", desc: "Demo item", group: "G1", store: "S1", tariff: "0123" },
      { rowNo: 6, itemNo: "A2", desc: "Other", group: "", store: "", tariff: "" },
    ]);
  });
  it("says which required columns are missing, and the last three columns are optional", () => {
    expect(rowsFromTable([["Name", "Qty"], ["x", "1"]]).missing).toEqual(["ItemNo", "ItemDesc"]);
    expect(rowsFromTable([["ItemNo", "ItemDesc"], ["A1", "Thing"]]).rows).toHaveLength(1);
  });
  it("keeps the tariff number as text, and a number starting 99 is a service", () => {
    expect(tariffOf(" 0123 45 ")).toBe("012345");
    expect(isServiceTariff("9983")).toBe(true);
    expect(isServiceTariff("99")).toBe(true);
    expect(isServiceTariff("8471")).toBe(false);
    expect(isServiceTariff("")).toBe(false);
  });
});

describe("checking the rows", () => {
  it("a new item is added, and a service is added but not ticked", () => {
    const c = checkMasterRows([row(1, { tariff: "8471" }), row(2, { tariff: "9983" })], ctx(), mapping());
    expect(c.rows.map((r) => [r.status, r.service, r.tickedByDefault])).toEqual([["ADD", false, true], ["ADD", true, false]]);
    expect(c.counts).toEqual({ add: 2, fill: 0, skip: 0, problem: 0, services: 1 });
    expect(c.mappingProblem).toBeNull();
  });
  it("keeps tariff numbers of any length as text, with their leading zeros", () => {
    const c = checkMasterRows([row(1, { tariff: "0123" }), row(2, { tariff: "99" }), row(3, { tariff: "123456789" })], ctx(), mapping());
    expect(c.rows.map((r) => r.hsn)).toEqual(["0123", "99", "123456789"]);
  });
  it("a tariff that is not digits is a warning: the item is still added, without an HSN code", () => {
    const [r] = checkMasterRows([row(1, { tariff: "N.A." })], ctx(), mapping()).rows;
    expect(r).toMatchObject({ status: "ADD", hsn: null });
    expect(r.warnings[0]).toMatch(/not digits only/);
  });
  it("a store name becomes where the item is kept, and is cut at 120 characters with a warning", () => {
    const [a, b] = checkMasterRows([row(1, { store: "Main store" }), row(2, { store: "s".repeat(130) })], ctx(), mapping()).rows;
    expect(a.place).toBe("Main store");
    expect(b.place).toHaveLength(120);
    expect(b.warnings[0]).toMatch(/cut/);
  });
  it("an item number in the ERP is never added again; nothing to fill is skipped with the reason", () => {
    const c = checkMasterRows([row(1)], ctx([item({ hsnCode: "1234", storagePlace: "Shelf 1", hasDepartment: true })]), mapping());
    expect(c.rows[0]).toMatchObject({ status: "SKIP", tickedByDefault: false });
    expect(c.rows[0].reason).toMatch(/Already in the item list/);
  });
  it("the item number is matched whatever its capitals", () => {
    expect(checkMasterRows([row(1, { itemNo: "demo-1" })], ctx([item()]), mapping()).rows[0].status).toBe("SKIP");
  });
  it("only EMPTY fields of an existing item are filled; what is typed stays and is listed", () => {
    const c = checkMasterRows(
      [row(1, { desc: "A different description", tariff: "8471", store: "Main store", group: "G1" })],
      ctx([item({ hsnCode: null, storagePlace: "Shelf typed in the ERP", hasDepartment: false })]),
      mapping({ groups: { G1: { deptCode: "ENV", categoryId: null } } }),
    );
    expect(c.rows[0]).toMatchObject({ status: "FILL", fills: ["HSN or SAC code", "department"], kept: ["where it is kept", "description"], existingId: "i1" });
    expect(c.rows[0].reason).toMatch(/Only the empty fields are filled in: HSN or SAC code, department/);
    expect(c.rows[0].reason).toMatch(/What is typed already stays: where it is kept, description/);
  });
  it("a typed HSN code that differs from the file's is kept, not changed", () => {
    const c = checkMasterRows([row(1, { tariff: "8471" })], ctx([item({ hsnCode: "9999", hasDepartment: true })]), mapping());
    expect(c.rows[0]).toMatchObject({ status: "SKIP", kept: ["HSN or SAC code"] });
  });
  it("the same item number twice in the file: the first is used and the second is skipped with its row", () => {
    const c = checkMasterRows([row(1), row(2, { itemNo: "DEMO-1", desc: "Another name" })], ctx(), mapping());
    expect(c.rows.map((r) => r.status)).toEqual(["ADD", "SKIP"]);
    expect(c.rows[1].reason).toMatch(/also on row 1/);
  });
  it("a description another item already has is skipped (items need different names), in the ERP or earlier in the file", () => {
    const c = checkMasterRows([row(1, { itemNo: "NEW-1", desc: "Demo item 9" }), row(2, { itemNo: "NEW-2", desc: "Brand new" }), row(3, { itemNo: "NEW-3", desc: "BRAND NEW" })], ctx([item({ code: "DEMO-9", name: "Demo item 9" })]), mapping());
    expect(c.rows.map((r) => r.status)).toEqual(["SKIP", "ADD", "SKIP"]);
    expect(c.rows[0].reason).toMatch(/DEMO-9/);
    expect(c.rows[2].reason).toMatch(/Row 2/);
  });
  it("problems in plain words: no number, no description, bad characters, too long", () => {
    const c = checkMasterRows([row(1, { itemNo: "" }), row(2, { desc: "" }), row(3, { itemNo: "A B#" }), row(4, { itemNo: "x".repeat(31) }), row(5, { desc: "d".repeat(121) })], ctx(), mapping());
    expect(c.rows.map((r) => r.status)).toEqual(["PROBLEM", "PROBLEM", "PROBLEM", "PROBLEM", "PROBLEM"]);
    expect(c.rows[0].reason).toMatch(/number is missing/);
    expect(c.rows[1].reason).toMatch(/description is missing/);
    expect(c.rows[2].reason).toMatch(/letters, numbers/);
    expect(c.rows[4].reason).toMatch(/120/);
    expect(c.rows.every((r) => !r.tickedByDefault)).toBe(true);
  });
  it("the group's own category and department win over the default, and an unknown department is not used", () => {
    const c = checkMasterRows([row(1, { group: "G1" }), row(2, { group: "G2" }), row(3)], ctx(), mapping({ groups: { G1: { deptCode: "RPT", categoryId: CAT2 }, G2: { deptCode: "NOPE", categoryId: null } } }));
    expect(c.rows.map((r) => [r.categoryId, r.deptCode])).toEqual([[CAT2, "RPT"], [CAT, null], [CAT, null]]);
    expect(c.groups).toEqual([{ name: "G1", rows: 1 }, { name: "G2", rows: 1 }]);
  });
});

describe("what is still to choose", () => {
  const groups = ["G1", "G2"];
  it("needs a unit", () => expect(mappingProblem(mapping({ unitId: "" }), ctx(), groups)).toMatch(/unit/));
  it("needs a category: one for all, or one for each group", () => {
    expect(mappingProblem(mapping({ categoryId: "" }), ctx(), groups)).toMatch(/item category/);
    expect(mappingProblem(mapping({ categoryId: "", groups: { G1: { deptCode: null, categoryId: CAT } } }), ctx(), groups)).toMatch(/item category/);
    expect(mappingProblem(mapping({ categoryId: "", groups: { G1: { deptCode: null, categoryId: CAT }, G2: { deptCode: null, categoryId: CAT2 } } }), ctx(), groups)).toBeNull();
    expect(mappingProblem(mapping(), ctx(), groups)).toBeNull();
    expect(mappingProblem(mapping({ categoryId: "" }), ctx(), [])).toMatch(/item category/);
  });
  it("refuses a department items cannot belong to", () => {
    expect(mappingProblem(mapping({ groups: { G1: { deptCode: "NOPE", categoryId: null } } }), ctx(), groups)).toMatch(/G1/);
  });
  it("the check reports it, and the start has nothing chosen", () => {
    expect(checkMasterRows([row(1, { group: "G1" })], ctx(), emptyMapping()).mappingProblem).toMatch(/unit/);
  });
});

describe("ticks", () => {
  it("only an Add or Fill in row that is ticked is imported; a tick on any other row is ignored", () => {
    const c = checkMasterRows([row(1), row(2, { itemNo: "" }), row(3, { itemNo: "DEMO-1" })], ctx(), mapping());
    expect(importableRows(c, [1, 2, 3, 99]).map((r) => r.rowNo)).toEqual([1]);
    expect(importableRows(c, [])).toEqual([]);
  });
  it("sums up an import in plain words", () => {
    expect(importSummary({ added: 1, filled: 2, skipped: 0 })).toBe("1 item added, 2 items had empty fields filled in.");
    expect(importSummary({ added: 0, filled: 0, skipped: 3 })).toMatch(/3 skipped because they appeared meanwhile/);
  });
});
