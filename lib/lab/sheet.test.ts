import { describe, expect, it } from "vitest";
import { cleanDefinition, calcValues, equipmentIds, formatHours, hoursBetween, keyFor, minutesOf, outOfRange, packEquipment, rangeMessage, rangeState, rangeText, startingHeader, type HeaderSourceValues } from "./sheet";
import { GENERAL, SALT_SPRAY } from "./templates";
import type { TemplateDefinition } from "./types";

describe("a reading outside its acceptable range is marked, never blocked", () => {
  it("compares the number typed with the range", () => {
    expect(rangeState("15", 12, 18)).toBe("ok");
    expect(rangeState("12", 12, 18)).toBe("ok");
    expect(rangeState("18", 12, 18)).toBe("ok");
    expect(rangeState("11.9", 12, 18)).toBe("low");
    expect(rangeState("18.1", 12, 18)).toBe("high");
    expect(rangeState("1,250", 1, 2)).toBe("high"); // a comma between thousands
    expect(rangeState("1,5", 1, 2)).toBe("notNumber"); // not 15 (Issue #118)
    expect(rangeState("abc", 12, 18)).toBe("notNumber");
  });

  it("an empty cell is not a failure, and a cell with no range is never marked", () => {
    expect(rangeState("", 12, 18)).toBe("none");
    expect(rangeState("   ", 12, 18)).toBe("none");
    expect(rangeState(null, 12, 18)).toBe("none");
    expect(rangeState("999", null, null)).toBe("none");
    expect(rangeState("5", 10, null)).toBe("low");
    expect(rangeState("5", null, 3)).toBe("high");
  });

  it("says it in plain words, with the range", () => {
    expect(rangeText(12, 18, "psi")).toBe("12 to 18 psi");
    expect(rangeText(12, null)).toBe("at least 12");
    expect(rangeText(null, 3, "ml/h")).toBe("at most 3 ml/h");
    expect(rangeMessage("Pressure", "high", 12, 18, "psi")).toBe("Pressure is above the acceptable range (12 to 18 psi).");
    expect(rangeMessage("Pressure", "low", 12, 18, "psi")).toBe("Pressure is below the acceptable range (12 to 18 psi).");
    expect(rangeMessage("Pressure", "notNumber", 12, 18)).toBe("Pressure should be a number (acceptable range 12 to 18).");
    expect(rangeMessage("Pressure", "ok", 12, 18)).toBeNull();
    expect(rangeMessage("Pressure", "none", 12, 18)).toBeNull();
  });

  it("finds every reading of the salt spray sheet that is outside its range, by table, row and column", () => {
    const rows = { observations: [{ air_pressure: "15", zone_temp: "35", ph: "6.8" }, { air_pressure: "20", zone_temp: "30", ph: "7.0" }], part_results: [] };
    const out = outOfRange(SALT_SPRAY, {}, {}, rows);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^Test observations, row 2, Air saturation tower pressure is above the acceptable range \(12 to 18 psi\)/);
    expect(out[1]).toMatch(/^Test observations, row 2, Temperature of exposure zone is below the acceptable range \(33 to 37 °C\)/);
    expect(outOfRange(SALT_SPRAY, {}, {}, {})).toEqual([]);
  });
});

describe("calculated columns of the general data sheet", () => {
  it("minutes and hours between two times, past midnight too", () => {
    expect(minutesOf("09:30")).toBe(570);
    expect(minutesOf("9:05")).toBe(545);
    expect(minutesOf("24:00")).toBeNull();
    expect(minutesOf("9.30")).toBeNull();
    expect(minutesOf(undefined)).toBeNull();
    expect(hoursBetween("09:00", "17:30")).toBe(8.5);
    expect(hoursBetween("22:00", "02:00")).toBe(4);
    expect(hoursBetween("09:00", "")).toBeNull();
    expect(formatHours(8.5)).toBe("8.5");
    expect(formatHours(null)).toBe("");
  });

  it("gives the total hours of each row and the running total down the table", () => {
    const table = GENERAL.tables[0];
    const calc = calcValues(table, [
      { on: "2026-12-01", start: "09:00", end: "17:00" },
      { on: "2026-12-02", start: "09:00", end: "12:30" },
      { on: "2026-12-03", start: "", end: "" },
      { on: "2026-12-04", start: "10:00", end: "11:00" },
    ]);
    expect(calc.map((c) => c.total_hours)).toEqual(["8", "3.5", "", "1"]);
    expect(calc.map((c) => c.cumulative_hours)).toEqual(["8", "11.5", "", "12.5"]);
  });
});

describe("templates typed in Settings > Lab work", () => {
  it("keys are made from the label, never clash, and never start with a digit", () => {
    expect(keyFor("Test hours", [])).toBe("test_hours");
    expect(keyFor("Test hours", ["test_hours"])).toBe("test_hours_2");
    expect(keyFor("Test hours", ["test_hours", "test_hours_2"])).toBe("test_hours_3");
    expect(keyFor("24 h result", [])).toBe("h_result");
    expect(keyFor("###", [])).toBe("field");
  });

  it("the templates that come with the app are accepted as they are, and tidying them changes nothing", () => {
    // (a calculated column has no type of its own in the template; tidying gives it the plain one, which changes nothing it shows)
    const shape = (d: TemplateDefinition) => ({
      headerFields: d.headerFields,
      testFields: d.testFields,
      tables: d.tables.map((t) => ({ key: t.key, title: t.title, columns: t.columns.map((c) => ({ key: c.key, label: c.label, unit: c.unit, min: c.min, max: c.max, calc: c.calc })) })),
    });
    for (const t of [SALT_SPRAY, GENERAL]) expect(shape(cleanDefinition(JSON.parse(JSON.stringify(t))))).toEqual(shape(t));
  });

  it("refuses a template in plain words: no label, a lowest value above the highest, no columns, a clash of table titles", () => {
    expect(() => cleanDefinition({ headerFields: [{ label: "  ", type: "text" }], testFields: [], tables: [] })).toThrow(/needs a label/);
    expect(() => cleanDefinition({ headerFields: [{ label: "Pressure", type: "number", min: 20, max: 10 }], testFields: [], tables: [] })).toThrow(/lowest value is higher than the highest/);
    expect(() => cleanDefinition({ headerFields: [], testFields: [], tables: [{ title: "Log", columns: [] }] })).toThrow(/needs at least one column/);
    expect(() => cleanDefinition({ headerFields: [], testFields: [], tables: [{ title: "Log", columns: [{ label: "A" }] }, { title: "Log", columns: [{ label: "A" }] }] })).toThrow(/same title/);
    expect(() => cleanDefinition({ headerFields: Array.from({ length: 41 }, (_, i) => ({ label: `F${i}`, type: "text" })), testFields: [], tables: [] })).toThrow(/40 fields or fewer/);
    expect(() => cleanDefinition({ headerFields: [{ label: "x".repeat(121), type: "text" }], testFields: [], tables: [] })).toThrow(/under 120 characters/);
  });

  it("keeps the keys of old fields, makes keys for new ones, and ignores a range on a field that is not a number", () => {
    const d = cleanDefinition({
      headerFields: [{ key: "date", label: "Date", type: "date" }, { label: "Chamber temperature", type: "number", min: "30", max: "40", unit: "°C" }, { label: "Note", type: "text", min: 1, max: 2 }],
      testFields: [],
      tables: [{ title: "Readings", columns: [{ label: "Hours", type: "number" }, { label: "Total", calc: "totalHours" }] }],
    });
    expect(d.headerFields.map((f) => f.key)).toEqual(["date", "chamber_temperature", "note"]);
    expect(d.headerFields[1]).toMatchObject({ min: 30, max: 40, unit: "°C" });
    expect(d.headerFields[2]).not.toHaveProperty("min");
    expect(d.tables[0].key).toBe("readings");
    expect(d.tables[0].columns[1]).toMatchObject({ key: "total", calc: "totalHours" });
  });

  it("a new sheet starts with what the job already knows, and the person can change every value", () => {
    const v: HeaderSourceValues = { today: "2026-12-10", testName: "Salt spray", standard: "ASTM B117", customerName: "Demo Customer", inwardNo: "IN-1", startDate: "2026-12-11", endDate: null, reportNo: "", sampleCount: "3", requestDate: null };
    const h = startingHeader(SALT_SPRAY, v);
    expect(h).toMatchObject({ date: "2026-12-10", test_name: "Salt spray", standard: "ASTM B117", customer_name: "Demo Customer", inward_no: "IN-1", start_date: "2026-12-11", sample_count: "3" });
    expect(h).not.toHaveProperty("end_date"); // nothing known yet, nothing filled in
    expect(h).not.toHaveProperty("equipment");
    expect(h).not.toHaveProperty("sample_description");
  });

  it("equipment picks are kept as a short list of ids, without repeats", () => {
    expect(equipmentIds(undefined)).toEqual([]);
    expect(equipmentIds("not json")).toEqual([]);
    expect(equipmentIds('{"a":1}')).toEqual([]);
    expect(equipmentIds('["a","b",3]')).toEqual(["a", "b"]);
    expect(equipmentIds(packEquipment(["a", "a", "b"]))).toEqual(["a", "b"]);
    expect(equipmentIds(packEquipment(Array.from({ length: 30 }, (_, i) => `id${i}`)))).toHaveLength(20);
  });
});
