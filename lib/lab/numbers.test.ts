import { describe, expect, it } from "vitest";
import { DEFAULT_REPORT_PATTERN, formatReportBase, prefixOf, reportCounterKey, reportNumber, reportNumberProblem, reportPatternProblem, sampleLetter, type ReportNumberSettings } from "./numbers";

const empty: ReportNumberSettings = { reportPrefix: null, fallbackPrefix: null, reportPattern: null, reportScope: null, reportReset: null };
const parts = { prefix: "ACDRI", dept: "ENV", date: "2026-12-19", fy: "2026-27", seq: 7 };

describe("test report numbers", () => {
  it("the report number is not set up at the start: nothing is chosen for ACDRI, and the notice says where to choose", () => {
    const p = reportNumberProblem(empty);
    expect(p).toMatch(/not set up yet/);
    expect(p).toMatch(/Settings > Lab work/);
  });

  it("is refused in plain words until the pattern AND both choices are made", () => {
    const withPattern = { ...empty, reportPattern: DEFAULT_REPORT_PATTERN };
    expect(reportNumberProblem(withPattern)).toMatch(/not set up yet/);
    expect(reportNumberProblem({ ...withPattern, reportScope: "DEPARTMENT" })).toMatch(/every month or every year/);
    expect(reportNumberProblem({ ...withPattern, reportReset: "MONTH" })).toMatch(/whole institute or for each department/);
    // The notice talks about the test report number and Settings > Lab work, never about quotations.
    for (const s of [withPattern, { ...withPattern, reportScope: "DEPARTMENT" }]) {
      const m = reportNumberProblem(s)!;
      expect(m).not.toMatch(/Settings > Quotations/);
      expect(m).not.toMatch(/The running number/);
    }
    expect(reportNumberProblem({ ...withPattern, reportScope: "DEPARTMENT", reportReset: "MONTH" })).toBeNull();
    expect(reportNumberProblem({ ...withPattern, reportScope: "INSTITUTE", reportReset: "YEAR" })).toBeNull();
  });

  it("a pattern that cannot keep numbers apart is refused: a department counter needs {dept}, a monthly one needs the month and year", () => {
    const base = { ...empty, reportScope: "DEPARTMENT", reportReset: "MONTH" };
    expect(reportNumberProblem({ ...base, reportPattern: "{prefix}/{mm}{yy}/{seq4}" })).toMatch(/needs \{dept\}/);
    expect(reportNumberProblem({ ...base, reportPattern: "{prefix}/{dept}/{seq4}" })).toMatch(/needs the month and the year/);
    expect(reportNumberProblem({ ...base, reportPattern: "{prefix}/{dept}/{mm}{yy}" })).toMatch(/needs \{seq\}/);
    expect(reportNumberProblem({ ...base, reportPattern: "{prefix}/{dept}/{mm}{yy}/{seq4}" })).toBeNull();
  });

  it("the default pattern gives ACDRI's style, with {seq4} as a four-digit running number", () => {
    expect(formatReportBase(DEFAULT_REPORT_PATTERN, parts)).toBe("ACDRI/ENV/1226/0007");
    expect(formatReportBase("{prefix}/{dept}/{fy}/{seq4}", { ...parts, seq: 1234 })).toBe("ACDRI/ENV/2026-27/1234");
    expect(formatReportBase("{prefix}/{dept}/{seq3}", { ...parts, seq: 5 })).toBe("ACDRI/ENV/005");
    expect(formatReportBase("{seq}", { ...parts, seq: 12 })).toBe("12");
  });

  it("{seq4} is accepted by the pattern checker, and unknown tokens are not", () => {
    expect(reportPatternProblem(DEFAULT_REPORT_PATTERN)).toBeNull();
    expect(reportPatternProblem("{prefix}/{seq4}")).toBeNull();
    expect(reportPatternProblem("{prefix}/{nope}/{seq4}")).toMatch(/not a token/);
    expect(reportPatternProblem("")).toMatch(/write the number pattern/);
    expect(reportPatternProblem("x".repeat(90) + "{seq4}")).toMatch(/under 80/);
  });

  it("the prefix is Lab work's own when it has one, otherwise the Quotations prefix, otherwise empty (no stray slash)", () => {
    expect(prefixOf({ ...empty, reportPrefix: "LAB", fallbackPrefix: "Q" })).toBe("LAB");
    expect(prefixOf({ ...empty, reportPrefix: "  ", fallbackPrefix: "Q" })).toBe("Q");
    expect(prefixOf(empty)).toBe("");
    expect(formatReportBase(DEFAULT_REPORT_PATTERN, { ...parts, prefix: "" })).toBe("ENV/1226/0007");
  });

  it("each sample of a job gets its own letter after the same base: A, B, C ... Z, AA", () => {
    expect([1, 2, 3, 26, 27, 28, 52, 53].map(sampleLetter)).toEqual(["A", "B", "C", "Z", "AA", "AB", "AZ", "BA"]);
    expect(sampleLetter(0)).toBe("A");
    expect(reportNumber("ACDRI/ENV/1226/0007", 1)).toBe("ACDRI/ENV/1226/0007A");
    expect(reportNumber("ACDRI/ENV/1226/0007", 3)).toBe("ACDRI/ENV/1226/0007C");
  });

  it("the running number starts again by month or financial year, for the institute or each department, as chosen", () => {
    expect(reportCounterKey("DEPARTMENT", "MONTH", "ENV", "2026-12-19", "2026-27")).toBe("REPORT|2026-12|ENV");
    expect(reportCounterKey("DEPARTMENT", "MONTH", "RPL", "2026-12-19", "2026-27")).toBe("REPORT|2026-12|RPL");
    expect(reportCounterKey("DEPARTMENT", "MONTH", "ENV", "2027-01-02", "2026-27")).toBe("REPORT|2027-01|ENV");
    expect(reportCounterKey("INSTITUTE", "YEAR", "ENV", "2026-12-19", "2026-27")).toBe("REPORT|2026-27|ALL");
    expect(reportCounterKey("INSTITUTE", "YEAR", "RPL", "2027-02-01", "2026-27")).toBe("REPORT|2026-27|ALL");
    // A report counter never mixes with the quotation counter: its key starts with REPORT.
    expect(reportCounterKey("INSTITUTE", "YEAR", "ENV", "2026-12-19", "2026-27").startsWith("REPORT|")).toBe(true);
  });
});
