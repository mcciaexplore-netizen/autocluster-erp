import { describe, expect, it } from "vitest";
import { checkTaxRow, cleanCode, fieldForHeading, IMPORT_MODES, MAX_TAX_IMPORT_BYTES } from "./tax-codes";

const depts = new Set(["ENV", "PPF"]);

describe("fieldForHeading: a sheet shaped like an item list", () => {
  it("finds each column by its heading, whatever the case, spaces or underscores", () => {
    expect(fieldForHeading("ItemNo")).toBe("itemNo");
    expect(fieldForHeading("Item_Desc")).toBe("name");
    expect(fieldForHeading("ITEM DESCRIPTION")).toBe("name");
    expect(fieldForHeading("Item_Group")).toBe("group");
    expect(fieldForHeading("TariffHeadNo")).toBe("code");
    expect(fieldForHeading("HSN/SAC")).toBe("code");
    expect(fieldForHeading("UoM")).toBe("uom");
  });
  it("leaves other columns alone", () => {
    expect(fieldForHeading("StoreName")).toBeNull();
    expect(fieldForHeading("")).toBeNull();
    expect(fieldForHeading("Remarks")).toBeNull();
  });
});

describe("checkTaxRow", () => {
  const row = { itemNo: "1", name: "Salt spray test", group: "env", code: "998346", uom: "NOS" };
  it("a good row: the department is the group when it is a department here", () => {
    expect(checkTaxRow(row, "WITH_CODE", depts)).toEqual({ ok: true, unknownGroup: false, row: { deptCode: "ENV", name: "Salt spray test", code: "998346", uom: "NOS", itemNo: "1" } });
  });
  it("a group that is not a department is kept for any department, and counted", () => {
    expect(checkTaxRow({ ...row, group: "STORE" }, "WITH_CODE", depts)).toMatchObject({ ok: true, unknownGroup: true, row: { deptCode: "" } });
    expect(checkTaxRow({ ...row, group: undefined }, "WITH_CODE", depts)).toMatchObject({ ok: true, unknownGroup: false, row: { deptCode: "" } });
  });
  it("a description is needed, and tidied (spaces squeezed)", () => {
    expect(checkTaxRow({ ...row, name: "  " }, "ALL", depts)).toEqual({ ok: false, reason: "No description." });
    expect(checkTaxRow({ ...row, name: "  Salt   spray  test " }, "ALL", depts)).toMatchObject({ ok: true, row: { name: "Salt spray test" } });
  });
  it("modes: every row with a code, service codes only, or every row", () => {
    expect([...IMPORT_MODES]).toEqual(["WITH_CODE", "SERVICES", "ALL"]);
    const noCode = { ...row, code: undefined };
    expect(checkTaxRow(noCode, "WITH_CODE", depts)).toEqual({ ok: false, reason: "No code." });
    expect(checkTaxRow(noCode, "SERVICES", depts)).toEqual({ ok: false, reason: "No code." });
    expect(checkTaxRow(noCode, "ALL", depts)).toMatchObject({ ok: true, row: { code: "" } });
    expect(checkTaxRow({ ...row, code: "7318" }, "SERVICES", depts)).toMatchObject({ ok: false, reason: expect.stringContaining("Not a service code") });
    expect(checkTaxRow({ ...row, code: "7318" }, "WITH_CODE", depts)).toMatchObject({ ok: true });
    expect(checkTaxRow({ ...row, code: "999293" }, "SERVICES", depts)).toMatchObject({ ok: true });
  });
  it("limits: description 300, code 20, item number 40, unit 20; a code is letters and numbers only", () => {
    expect(checkTaxRow({ ...row, name: "x".repeat(300) }, "ALL", depts).ok).toBe(true);
    expect(checkTaxRow({ ...row, name: "x".repeat(301) }, "ALL", depts)).toMatchObject({ ok: false });
    expect(checkTaxRow({ ...row, code: "1".repeat(21) }, "ALL", depts)).toMatchObject({ ok: false });
    expect(checkTaxRow({ ...row, itemNo: "1".repeat(41) }, "ALL", depts)).toMatchObject({ ok: false });
    expect(checkTaxRow({ ...row, uom: "u".repeat(21) }, "ALL", depts)).toMatchObject({ ok: false });
    expect(checkTaxRow({ ...row, code: "99-83" }, "ALL", depts)).toMatchObject({ ok: false, reason: expect.stringContaining("characters other than letters and numbers") });
  });
});

describe("cleanCode", () => {
  it("drops spaces and the .0 a number cell can carry", () => {
    expect(cleanCode(" 9983 46 ")).toBe("998346");
    expect(cleanCode("998346.0")).toBe("998346");
    expect(cleanCode(undefined)).toBe("");
  });
});

describe("the import size limit", () => {
  it("stays under the 1 MB a server action takes", () => {
    expect(MAX_TAX_IMPORT_BYTES).toBeLessThan(1024 * 1024);
  });
});
