import { describe, expect, it } from "vitest";
import { counterKeyOf, financialYearOf, formatDocNumber, fy4, INVOICE_KINDS, isInvoiceKind, KIND_EXAMPLE, KIND_LABEL, numberProblem, patternProblem, ruleSaveProblem } from "./number";

const parts = (over: Partial<Parameters<typeof formatDocNumber>[1]> = {}) => ({ prefix: "", dept: "ENV", date: "2026-12-20", fy: "2026-27", seq: 7, ...over });

describe("financial year and fy4", () => {
  it("April to March: 31 March is still the old year, 1 April is the new one", () => {
    expect(financialYearOf("2027-03-31")).toBe("2026-27");
    expect(financialYearOf("2027-04-01")).toBe("2027-28");
    expect(financialYearOf("2026-04-01")).toBe("2026-27");
    expect(financialYearOf("2026-01-15")).toBe("2025-26");
    expect(financialYearOf("2099-12-31")).toBe("2099-00"); // the century turns without a crash
  });
  it("a different start month moves the boundary: July start, and a January start is the calendar year", () => {
    expect(financialYearOf("2027-06-30", 7)).toBe("2026-27");
    expect(financialYearOf("2027-07-01", 7)).toBe("2027-28");
    expect(financialYearOf("2026-12-20", 7)).toBe("2026-27");
    expect(financialYearOf("2026-12-31", 1)).toBe("2026");
    expect(financialYearOf("2027-01-01", 1)).toBe("2027");
    expect(financialYearOf("2027-03-31", 4)).toBe("2026-27"); // April is still the default
    expect(fy4("2026")).toBe("2026");
  });
  it("2026-27 is written 2627", () => {
    expect(fy4("2026-27")).toBe("2627");
    expect(fy4("2025-26")).toBe("2526");
  });
});

describe("formatDocNumber", () => {
  it("an invoice number {dept}/{fy4}{seq5} and a sales order number SOD{fy4}{seq5}", () => {
    expect(formatDocNumber("{dept}/{fy4}{seq5}", parts())).toBe("ENV/262700007");
    expect(formatDocNumber("SOD{fy4}{seq5}", parts({ seq: 123 }))).toBe("SOD262700123");
  });
  it("every piece", () => {
    expect(formatDocNumber("{prefix}-{dept}-{mm}{yy}-{fy}-{seq}-{seq3}-{seq4}-{seq5}", parts({ prefix: "X" }))).toBe("X-ENV-1226-2026-27-7-007-0007-00007");
  });
  it("an empty prefix leaves no stray slash", () => {
    expect(formatDocNumber("{prefix}/{dept}/{seq}", parts())).toBe("ENV/7");
    expect(formatDocNumber("{dept}//{seq}/", parts())).toBe("ENV/7");
  });
  it("a number longer than the digits asked for is not cut", () => {
    expect(formatDocNumber("{seq3}", parts({ seq: 12345 }))).toBe("12345");
  });
});

describe("patternProblem", () => {
  it.each([
    ["", /write the number pattern/],
    ["{dept}/{fy4}", /exactly one running number/],
    ["{seq}{seq3}", /exactly one running number/],
    ["{dept}{fy5}{seq}", /not a token/],
    ["{dept}{seq", /not closed|not a token/],
    ["{dept} <b>{seq}", /may only hold/],
    ["x".repeat(81) + "{seq}", /under 80/],
  ])("%j is refused", (p, why) => {
    expect(patternProblem(p)).toMatch(why);
  });
  it("the patterns of the sample documents are fine", () => {
    for (const k of INVOICE_KINDS) expect(patternProblem(KIND_EXAMPLE[k]), k).toBeNull();
  });
});

describe("what a rule needs so a number is never repeated", () => {
  const rule = (over: Partial<Parameters<typeof ruleSaveProblem>[0]> = {}) => ({ prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1, ...over });
  it("an empty pattern is allowed (not set yet); a good rule is allowed", () => {
    expect(ruleSaveProblem(rule({ pattern: "", scope: null, reset: null }))).toBeNull();
    expect(ruleSaveProblem(rule())).toBeNull();
    expect(ruleSaveProblem(rule({ pattern: "SOD{fy4}{seq5}", scope: "INSTITUTE" }))).toBeNull();
  });
  it("a count for each department needs {dept}; a yearly restart needs the year; a monthly restart needs month and year", () => {
    expect(ruleSaveProblem(rule({ pattern: "{fy4}{seq5}" }))).toMatch(/needs \{dept\}/);
    expect(ruleSaveProblem(rule({ pattern: "{dept}{seq5}" }))).toMatch(/needs the year/);
    expect(ruleSaveProblem(rule({ pattern: "{dept}{yy}{seq5}", reset: "MONTH" }))).toMatch(/month and the year/);
    expect(ruleSaveProblem(rule({ pattern: "{dept}{mm}{yy}{seq5}", reset: "MONTH" }))).toBeNull();
    expect(ruleSaveProblem(rule({ pattern: "{dept}{mm}{fy}{seq5}", reset: "MONTH" }))).toBeNull();
  });
  it("{prefix} needs a prefix; the starting number is 1 or more; the choices must come from the lists", () => {
    expect(ruleSaveProblem(rule({ pattern: "{prefix}{dept}{fy4}{seq}" }))).toMatch(/write the prefix/);
    expect(ruleSaveProblem(rule({ prefix: "AB", pattern: "{prefix}{dept}{fy4}{seq}" }))).toBeNull();
    expect(ruleSaveProblem(rule({ startNo: 0 }))).toMatch(/between 1 and/);
    expect(ruleSaveProblem(rule({ startNo: 1.5 }))).toMatch(/between 1 and/);
    expect(ruleSaveProblem(rule({ scope: "NEVER" }))).toMatch(/from the list/);
    expect(ruleSaveProblem(rule({ reset: "NEVER" }))).toMatch(/from the list/);
    expect(ruleSaveProblem(rule({ prefix: "P".repeat(31) }))).toMatch(/prefix under 30/);
  });
});

describe("numberProblem: nothing is numbered until Accounts has set it up", () => {
  const ok = { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 };
  it("empty, or missing, says what to do and where, for every kind", () => {
    for (const k of INVOICE_KINDS) {
      expect(numberProblem(k, null), k).toBe(`The ${KIND_LABEL[k].toLowerCase()} number is not set up yet. Accounts sets it in Settings > Invoicing.`);
      expect(numberProblem(k, { ...ok, pattern: "  " }), k).toMatch(/not set up yet/);
    }
  });
  it("names the one thing still missing", () => {
    expect(numberProblem("TAX_INVOICE", { ...ok, scope: null })).toMatch(/whole institute or for each department/);
    expect(numberProblem("TAX_INVOICE", { ...ok, reset: null })).toMatch(/every month or every year/);
    expect(numberProblem("TAX_INVOICE", { ...ok, pattern: "{prefix}{dept}{fy4}{seq}" })).toMatch(/no prefix is written/);
    expect(numberProblem("TAX_INVOICE", { ...ok, pattern: "{fy4}{seq}" })).toMatch(/needs \{dept\}/);
    expect(numberProblem("TAX_INVOICE", ok)).toBeNull();
  });
});

describe("the running number starts again where the rule says", () => {
  it("each department and each financial year has its own count", () => {
    const k = (dept: string, date: string) => counterKeyOf("TAX_INVOICE", "DEPARTMENT", "YEAR", dept, date, financialYearOf(date));
    expect(k("ENV", "2027-03-31")).toBe(k("ENV", "2026-04-01"));
    expect(k("ENV", "2027-04-01")).not.toBe(k("ENV", "2027-03-31"));
    expect(k("ENV", "2026-12-20")).not.toBe(k("PPF", "2026-12-20"));
  });
  it("one count for the institute ignores the department; a monthly restart counts by month; each kind counts on its own", () => {
    const inst = (dept: string) => counterKeyOf("SALES_ORDER", "INSTITUTE", "YEAR", dept, "2026-12-20", "2026-27");
    expect(inst("ENV")).toBe(inst("PPF"));
    expect(counterKeyOf("SALES_ORDER", "INSTITUTE", "MONTH", "ENV", "2026-12-01", "2026-27")).not.toBe(counterKeyOf("SALES_ORDER", "INSTITUTE", "MONTH", "ENV", "2027-01-01", "2026-27"));
    expect(counterKeyOf("TAX_INVOICE", "INSTITUTE", "YEAR", "ENV", "2026-12-20", "2026-27")).not.toBe(counterKeyOf("PROFORMA", "INSTITUTE", "YEAR", "ENV", "2026-12-20", "2026-27"));
  });
});

describe("kinds", () => {
  it("five kinds, each with a plain name and a sample pattern", () => {
    expect([...INVOICE_KINDS]).toEqual(["SALES_ORDER", "TAX_INVOICE", "PROFORMA", "CREDIT_NOTE", "DEBIT_NOTE"]);
    expect(Object.values(KIND_LABEL)).toEqual(["Sales order", "Tax invoice", "Proforma invoice", "Credit note", "Debit note"]);
    expect(isInvoiceKind("TAX_INVOICE")).toBe(true);
    expect(isInvoiceKind("tax_invoice")).toBe(false);
  });
});
