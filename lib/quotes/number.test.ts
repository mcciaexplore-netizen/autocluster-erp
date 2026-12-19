import { describe, expect, it } from "vitest";
import { DEFAULT_NUMBER_PATTERN, formatQuoteNumber, patternProblem, revisionLabel, withRevision } from "./number";

const parts = { prefix: "ACDRI", dept: "ENV", date: "2026-12-19", fy: "2026-27", seq: 72 };

describe("quotation numbers", () => {
  it("the default pattern writes ACDRI's style: prefix / department / month and year / running number", () => {
    expect(formatQuoteNumber(DEFAULT_NUMBER_PATTERN, parts)).toBe("ACDRI/ENV/1226/72");
    expect(formatQuoteNumber(DEFAULT_NUMBER_PATTERN, { ...parts, date: "2020-12-01", seq: 5 })).toBe("ACDRI/ENV/1220/5");
  });

  it("every token works, and the pattern is a setting", () => {
    expect(formatQuoteNumber("{fy}-{dept}-{seq3}", parts)).toBe("2026-27-ENV-072");
    expect(formatQuoteNumber("Q/{yy}{mm}/{seq}", parts)).toBe("Q/2612/72");
  });

  it("no prefix set leaves no stray slash", () => {
    expect(formatQuoteNumber(DEFAULT_NUMBER_PATTERN, { ...parts, prefix: "" })).toBe("ENV/1226/72");
  });

  it("accepts good patterns and explains bad ones in plain words", () => {
    expect(patternProblem(DEFAULT_NUMBER_PATTERN)).toBeNull();
    expect(patternProblem("")).toMatch(/write the number pattern/);
    expect(patternProblem("{prefix}/{dept}")).toMatch(/needs \{seq\}/);
    expect(patternProblem("{prefix}/{nope}/{seq}")).toMatch(/not a token/);
    expect(patternProblem("{prefix}/{seq")).toMatch(/not closed|not a token/);
    expect(patternProblem("a;b/{seq}")).toMatch(/may only hold/);
    expect(patternProblem("x".repeat(90) + "{seq}")).toMatch(/under 80/);
  });

  it("revisions are R1, R2; supplementary quotations are S1, S2", () => {
    expect(revisionLabel("REVISION", 1)).toBe("R1");
    expect(revisionLabel("AMENDMENT", 2)).toBe("R2");
    expect(revisionLabel("SUPPLEMENTARY", 1)).toBe("S1");
    expect(withRevision("ACDRI/ENV/1220/72", "R1")).toBe("ACDRI/ENV/1220/72 R1");
    expect(withRevision("ACDRI/ENV/1220/72", "")).toBe("ACDRI/ENV/1220/72");
  });
});
