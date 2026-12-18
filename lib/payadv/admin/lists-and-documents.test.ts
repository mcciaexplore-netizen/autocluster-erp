import { describe, expect, it } from "vitest";
import { checkDocumentRule } from "./document-rules";
import { cleanOption, humanizeListKey, moveId, normalizePercent } from "./option-lists";

describe("document rules", () => {
  it("accepts a normal row and cleans the name", () => {
    expect(checkDocumentRule({ label: "  Tax   Invoice ", minCount: 1, maxCount: 3 })).toEqual({ ok: true, rule: { label: "Tax Invoice", minCount: 1, maxCount: 3 } });
    expect(checkDocumentRule({ label: "Optional", minCount: 0, maxCount: 1 }).ok).toBe(true);
  });

  it("refuses least > most, a most below 1, a most above the cap, negatives, decimals and empty names", () => {
    const bad = (v: { label: string; minCount: number; maxCount: number }) => {
      const r = checkDocumentRule(v);
      return r.ok ? null : r.message;
    };
    expect(bad({ label: "Bill", minCount: 3, maxCount: 2 })).toMatch(/can't be more than the most/);
    expect(bad({ label: "Bill", minCount: 0, maxCount: 0 })).toMatch(/at least 1/);
    expect(bad({ label: "Bill", minCount: 0, maxCount: 51 })).toMatch(/above 50/);
    expect(bad({ label: "Bill", minCount: -1, maxCount: 2 })).toMatch(/below 0/);
    expect(bad({ label: "Bill", minCount: 0.5, maxCount: 2 })).toMatch(/whole numbers/);
    expect(bad({ label: " ", minCount: 0, maxCount: 2 })).toMatch(/name for every document/);
    expect(checkDocumentRule({ label: "Bill", minCount: 50, maxCount: 50 }).ok).toBe(true);
  });
});

describe("dropdown lists", () => {
  it("normalises percentages", () => {
    expect(normalizePercent("5.0")).toBe("5");
    expect(normalizePercent("31.20")).toBe("31.2");
    expect(normalizePercent("05")).toBe("5");
    expect(normalizePercent("10%")).toBe("10");
    expect(normalizePercent("100")).toBe("100");
    expect(normalizePercent("100.5")).toBeNull();
    expect(normalizePercent("-1")).toBeNull();
    expect(normalizePercent("1.234")).toBeNull();
    expect(normalizePercent("ten")).toBeNull();
    expect(normalizePercent("")).toBeNull();
  });

  it("the TDS list keeps label and value the same", () => {
    expect(cleanOption("TDS_RATE", { value: " 7.50 " })).toEqual({ ok: true, option: { label: "7.5", value: "7.5" } });
    const r = cleanOption("TDS_RATE", { value: "abc" });
    expect(!r.ok && r.message).toMatch(/percentage from 0 to 100/);
  });

  it("other lists take free text and use it as both label and value unless a value is given", () => {
    expect(cleanOption("CATEGORY", { label: "  Office   supplies " })).toEqual({ ok: true, option: { label: "Office supplies", value: "Office supplies" } });
    expect(cleanOption("CATEGORY", { label: "Office", value: "OFFICE" })).toEqual({ ok: true, option: { label: "Office", value: "OFFICE" } });
    expect(cleanOption("CATEGORY", { label: "" }).ok).toBe(false);
    expect(cleanOption("CATEGORY", { label: "x".repeat(81) }).ok).toBe(false);
  });

  it("reorders by one step and stops at the ends", () => {
    expect(moveId(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
    expect(moveId(["a", "b", "c"], "a", "up")).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "c", "down")).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "zzz", "down")).toEqual(["a", "b", "c"]);
  });

  it("names a list", () => {
    expect(humanizeListKey("TDS_RATE")).toBe("Tds rate");
  });
});
