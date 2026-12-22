import { describe, expect, it } from "vitest";
import { checkEquipmentRows, columnForHeader, IMPORT_COLUMNS, parseDateText, type ImportContext, type RawRow } from "./import";

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  pattern: "XX/MC/{seq2}",
  depts: new Map([["rpt", "RPT"], ["demo lab", "RPT"], ["env", "ENV"]]),
  facilities: [{ id: "f1", name: "Demo Chamber", deptCode: "ENV" }, { id: "f2", name: "Demo Printer", deptCode: "RPT" }],
  takenIds: [],
  takenFacilityIds: [],
  today: "2026-12-20",
  ...over,
});
const row = (n: number, raw: RawRow) => ({ rowNo: n, raw });
const base: RawRow = { name: "Demo Machine", dept: "RPT" };

describe("reading the columns and dates", () => {
  it("finds a column by its header, whatever the capitals, spaces or star", () => {
    expect(columnForHeader("Equipment ID *")).toBe("equipmentId");
    expect(columnForHeader("  calibration  due ON ")).toBe("nextDueOn");
    expect(columnForHeader("Rate-card facility")).toBe("facility");
    expect(columnForHeader("Something else")).toBeNull();
    expect(new Set(IMPORT_COLUMNS.map((c) => columnForHeader(c.header))).size).toBe(IMPORT_COLUMNS.length);
  });
  it("reads the common ways of writing a date, and nothing impossible", () => {
    expect(parseDateText("2026-03-05")).toBe("2026-03-05");
    expect(parseDateText("5-3-2026")).toBe("2026-03-05");
    expect(parseDateText("05/03/2026")).toBe("2026-03-05");
    expect(parseDateText("05.03.2026")).toBe("2026-03-05");
    expect(parseDateText("31-02-2026")).toBeNull();
    expect(parseDateText("March 5")).toBeNull();
  });
});

describe("checking import rows", () => {
  it("accepts a good row and numbers an empty ID from the pattern, row after row", () => {
    const r = checkEquipmentRows([row(3, base), row(4, { ...base, name: "Demo Two" }), row(5, { ...base, equipmentId: "XX/MC/07", name: "Demo Three" }), row(6, { ...base, name: "Demo Four" })], ctx({ takenIds: ["XX/MC/02"] }));
    expect(r.map((x) => x.problems)).toEqual([[], [], [], []]);
    expect(r.map((x) => x.input?.equipmentId)).toEqual(["XX/MC/03", "XX/MC/04", "XX/MC/07", "XX/MC/08"]);
    expect(r[0].input).toMatchObject({ deptCode: "RPT", needsCalibration: true, intervalMonths: null, lastCalibratedOn: null, nextDueOn: null, facilityId: null });
  });

  it("says what is wrong with each bad row, with its Excel row number", () => {
    const r = checkEquipmentRows(
      [
        row(3, { dept: "RPT" }),
        row(4, { name: "A", dept: "Nowhere" }),
        row(5, { ...base, purchaseDate: "31-02-2026" }),
        row(6, { ...base, lastCalibratedOn: "2027-01-01" }),
        row(7, { ...base, lastCalibratedOn: "2026-06-01", nextDueOn: "2026-05-01" }),
        row(8, { ...base, needsCalibration: "Maybe" }),
        row(9, { ...base, needsCalibration: "No", nextDueOn: "2027-01-01" }),
        row(10, { ...base, intervalMonths: "0" }),
        row(11, { ...base, facility: "Demo Chamber" }),
        row(12, { ...base, equipmentId: "bad<id>" }),
        row(13, { ...base, name: "x".repeat(121) }),
      ],
      ctx(),
    );
    const said = r.map((x) => x.problems.join(" | "));
    expect(said[0]).toMatch(/Row 3: the name is empty/);
    expect(said[1]).toMatch(/Row 4: the department "Nowhere"/);
    expect(said[2]).toMatch(/Row 5: the purchase date/);
    expect(said[3]).toMatch(/Row 6: the last calibration date is in the future/);
    expect(said[4]).toMatch(/Row 7: the calibration due date is before/);
    expect(said[5]).toMatch(/Yes or No/);
    expect(said[6]).toMatch(/needs no calibration/);
    expect(said[7]).toMatch(/from 1 to 120/);
    expect(said[8]).toMatch(/not in the rate card of that department/);
    expect(said[9]).toMatch(/letters, digits/);
    expect(said[10]).toMatch(/longer than 120/);
    expect(r.every((x) => x.input === null)).toBe(true);
  });

  it("refuses an ID already in the register or used twice in the file, in any capitals", () => {
    const r = checkEquipmentRows([row(3, { ...base, equipmentId: "xx/mc/01" }), row(4, { ...base, equipmentId: "XX/MC/05" }), row(5, { ...base, equipmentId: "xx/mc/05" })], ctx({ takenIds: ["XX/MC/01"] }));
    expect(r[0].problems[0]).toMatch(/already used/);
    expect(r[1].problems).toEqual([]);
    expect(r[2].problems[0]).toMatch(/already used/);
  });

  it("with no pattern an empty ID is a problem, and a typed ID is taken as it is", () => {
    const r = checkEquipmentRows([row(3, base), row(4, { ...base, equipmentId: "Free ID 9" })], ctx({ pattern: "" }));
    expect(r[0].problems[0]).toMatch(/no pattern/);
    expect(r[1].input?.equipmentId).toBe("Free ID 9");
  });

  it("links a facility of the same department once, and not one that already has a machine", () => {
    const r = checkEquipmentRows([row(3, { name: "A", dept: "ENV", facility: "demo chamber" }), row(4, { name: "B", dept: "ENV", facility: "Demo Chamber" })], ctx());
    expect(r[0].input?.facilityId).toBe("f1");
    expect(r[1].problems[0]).toMatch(/already belongs to another machine/);
    const taken = checkEquipmentRows([row(3, { name: "A", dept: "ENV", facility: "Demo Chamber" })], ctx({ takenFacilityIds: ["f1"] }));
    expect(taken[0].problems[0]).toMatch(/already belongs/);
  });

  it("keeps the calibration dates of a machine that needs calibration", () => {
    const r = checkEquipmentRows([row(3, { ...base, needsCalibration: "yes", intervalMonths: "6", lastCalibratedOn: "01-06-2026", nextDueOn: "2026-12-01" })], ctx());
    expect(r[0].input).toMatchObject({ needsCalibration: true, intervalMonths: 6, lastCalibratedOn: "2026-06-01", nextDueOn: "2026-12-01" });
  });
});
