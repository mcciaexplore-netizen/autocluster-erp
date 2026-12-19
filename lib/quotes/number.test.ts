import { describe, expect, it } from "vitest";
import { counterChoiceProblem, counterKey, counterPatternProblem, DEFAULT_NUMBER_PATTERN, formatQuoteNumber, isCounterReset, isCounterScope, patternProblem, revisionLabel, withRevision } from "./number";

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

describe("how the running number counts (chosen in Settings, never chosen for ACDRI)", () => {
  it("nothing is chosen at the start, so numbering is refused in plain words until both choices are made", () => {
    expect(counterChoiceProblem(null, null)).toMatch(/not set up yet/);
    expect(counterChoiceProblem("", "")).toMatch(/not set up yet/);
    expect(counterChoiceProblem("INSTITUTE", null)).toMatch(/every month or every year/);
    expect(counterChoiceProblem(null, "YEAR")).toMatch(/whole institute or for each department/);
    expect(counterChoiceProblem("DEPARTMENT", "MONTH")).toBeNull();
    expect(counterChoiceProblem("INSTITUTE", "YEAR")).toBeNull();
    expect(counterChoiceProblem("WEEKLY", "YEAR")).not.toBeNull();
  });

  it("only the known choices are accepted", () => {
    expect(isCounterScope("INSTITUTE") && isCounterScope("DEPARTMENT")).toBe(true);
    expect(isCounterScope("") || isCounterScope(null) || isCounterScope("ALL")).toBe(false);
    expect(isCounterReset("YEAR") && isCounterReset("MONTH")).toBe(true);
    expect(isCounterReset("") || isCounterReset(undefined) || isCounterReset("WEEK")).toBe(false);
  });

  it("the counter key follows the choices: department or all, financial year or month", () => {
    expect(counterKey("INSTITUTE", "YEAR", "ENV", "2026-12-19", "2026-27")).toBe("ACDRI|2026-27|ALL");
    expect(counterKey("DEPARTMENT", "YEAR", "ENV", "2026-12-19", "2026-27")).toBe("ACDRI|2026-27|ENV");
    expect(counterKey("INSTITUTE", "MONTH", "ENV", "2026-12-19", "2026-27")).toBe("ACDRI|2026-12|ALL");
    expect(counterKey("DEPARTMENT", "MONTH", "RPT", "2027-01-02", "2026-27")).toBe("ACDRI|2027-01|RPT");
    // A new financial year starts on 1 April; the month key follows the calendar month.
    expect(counterKey("INSTITUTE", "YEAR", "ENV", "2027-04-01", "2027-28")).not.toBe(counterKey("INSTITUTE", "YEAR", "ENV", "2027-03-31", "2026-27"));
  });

  it("a key can never be the plain financial year used by the earlier counters", () => {
    for (const scope of ["INSTITUTE", "DEPARTMENT"] as const) for (const reset of ["YEAR", "MONTH"] as const) expect(counterKey(scope, reset, "ENV", "2026-12-19", "2026-27")).toMatch(/^ACDRI\|/);
  });

  it("the pattern must show what the choices count by, so a number is not repeated", () => {
    expect(counterPatternProblem(DEFAULT_NUMBER_PATTERN, "DEPARTMENT", "MONTH")).toBeNull();
    expect(counterPatternProblem("{prefix}/{seq}", "DEPARTMENT", "YEAR")).toMatch(/{dept}/);
    expect(counterPatternProblem("{prefix}/{dept}/{seq}", "INSTITUTE", "MONTH")).toMatch(/month and the year/);
    expect(counterPatternProblem("{prefix}/{dept}/{yy}/{seq}", "INSTITUTE", "MONTH")).toMatch(/month and the year/);
    expect(counterPatternProblem("{prefix}/{mm}{fy}/{seq}", "INSTITUTE", "MONTH")).toBeNull();
    expect(counterPatternProblem("{prefix}/{seq}", "INSTITUTE", "YEAR")).toMatch(/year/);
    expect(counterPatternProblem("{prefix}/{fy}/{seq}", "INSTITUTE", "YEAR")).toBeNull();
    // Nothing chosen yet: nothing to check.
    expect(counterPatternProblem("{prefix}/{seq}", "", "")).toBeNull();
    expect(counterPatternProblem("{prefix}/{seq}", null, undefined)).toBeNull();
  });
});
