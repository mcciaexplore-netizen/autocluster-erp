import { describe, expect, it } from "vitest";
import { ACDRI_DEPARTMENTS, NOT_AN_ACDRI_DEPARTMENT } from "./departments";

describe("ACDRI's departments", () => {
  it("are the six labs and the office departments of the org chart, each once", () => {
    expect(ACDRI_DEPARTMENTS.filter((d) => d.isLab).map((d) => d.code).sort()).toEqual(["DES", "ENV", "EV", "PPF", "RPL", "RPT"]);
    expect(ACDRI_DEPARTMENTS.filter((d) => !d.isLab).map((d) => d.code).sort()).toEqual(["ACC", "ADMIN", "BDCO", "HR", "INC", "IT", "PSM", "SKILL"]);
    expect(new Set(ACDRI_DEPARTMENTS.map((d) => d.code)).size).toBe(ACDRI_DEPARTMENTS.length);
    expect(new Set(ACDRI_DEPARTMENTS.map((d) => d.name.toLowerCase())).size).toBe(ACDRI_DEPARTMENTS.length);
    for (const d of ACDRI_DEPARTMENTS) expect(d.code, d.name).toMatch(/^[A-Z][A-Z0-9]{1,9}$/); // the shape the approval table accepts for "head of <department>"
  });

  it("have no MET and no CMM department (CMM work is outsourced)", () => {
    for (const code of NOT_AN_ACDRI_DEPARTMENT) expect(ACDRI_DEPARTMENTS.some((d) => d.code === code)).toBe(false);
    expect(ACDRI_DEPARTMENTS.some((d) => /metrology|cmm/i.test(d.name))).toBe(false);
  });

  it("only the older demo office departments are named as 'the same as'", () => {
    expect(ACDRI_DEPARTMENTS.filter((d) => d.sameAs).map((d) => [d.code, d.sameAs])).toEqual([["ACC", "FIN"], ["HR", "HRD"], ["ADMIN", "ADM"]]);
  });

  it("carry no person (heads, Assistant Managers, the AGM and the MD are assigned in Settings > Organisation)", () => {
    for (const d of ACDRI_DEPARTMENTS) expect(Object.keys(d).sort(), d.code).toEqual(d.sameAs ? ["code", "description", "isLab", "name", "sameAs", "sortOrder"] : ["code", "description", "isLab", "name", "sortOrder"]);
  });
});
