import { describe, expect, it } from "vitest";
import { idProblem, nextEquipmentId, patternProblem, seqOf } from "./equipment-id";

// Made-up pattern: the real one is a Settings value.
const P = "XX/MC/{seq2}";

describe("the equipment ID pattern", () => {
  it("accepts one running number and refuses anything else in braces", () => {
    expect(patternProblem("")).toBeNull();
    expect(patternProblem(P)).toBeNull();
    expect(patternProblem("{seq3}-LAB")).toBeNull();
    expect(patternProblem("XX/MC/NN")).toMatch(/running number/);
    expect(patternProblem("{seq2}/{seq2}")).toMatch(/once/);
    expect(patternProblem("XX/{name}/{seq2}")).toMatch(/braces/);
    expect(patternProblem("XX/MC/{seq2}".repeat(10))).toMatch(/under 60/);
    expect(patternProblem("A<B>/{seq2}")).toMatch(/letters/);
  });

  it("reads the running number of an ID that follows it", () => {
    expect(seqOf(P, "XX/MC/07")).toBe(7);
    expect(seqOf(P, "xx/mc/07")).toBe(7);
    expect(seqOf(P, "XX/MC/123")).toBe(123);
    expect(seqOf(P, "XX/MC/7")).toBeNull();
    expect(seqOf(P, "XX/MC/07A")).toBeNull();
    expect(seqOf(P, "YY/MC/07")).toBeNull();
    expect(seqOf("", "XX/MC/07")).toBeNull();
  });

  it("suggests the next ID after the highest used, ignoring IDs of another shape", () => {
    expect(nextEquipmentId(P, [])).toBe("XX/MC/01");
    expect(nextEquipmentId(P, ["XX/MC/01", "XX/MC/09", "OTHER-5", "xx/mc/03"])).toBe("XX/MC/10");
    expect(nextEquipmentId(P, ["XX/MC/99"])).toBe("XX/MC/100");
    expect(nextEquipmentId("{seq4}-LAB", ["0012-LAB"])).toBe("0013-LAB");
    expect(nextEquipmentId("", ["XX/MC/01"])).toBeNull();
  });

  it("checks a typed ID: its shape with a pattern, plain characters and a length without one", () => {
    expect(idProblem(P, "XX/MC/05")).toBeNull();
    expect(idProblem(P, "XX/MC/5")).toMatch(/must look like XX\/MC\/00/);
    expect(idProblem("", "Any plain-id 7")).toBeNull();
    expect(idProblem("", "")).toMatch(/write the equipment ID/);
    expect(idProblem("", "bad<id>")).toMatch(/letters, digits/);
    expect(idProblem("", "x".repeat(41))).toMatch(/under 40/);
  });
});
