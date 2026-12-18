/**
 * Approval System: money, dates and financial years.
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import {
  financialYearOf, formatDate, formatDateTime, formatINR, fromDateTimeLocal, isFinancialYear, isoToDisplay, parseDisplayDate, parseDisplayDateTime, parseINR,
  recentFinancialYears, todayIST, toDateTimeLocal,
} from "@/lib/approvals/format";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

describe("approvals/format: money is paise, shown with Indian grouping", () => {
  eq("money: Indian grouping", () => formatINR(123456700), "12,34,567.00");
  eq("money: crore", () => formatINR(1000000000), "1,00,00,000.00");
  eq("money: zero and single paise", () => [formatINR(0), formatINR(5), formatINR(99)], ["0.00", "0.05", "0.99"]);
  eq("money: negative keeps its sign", () => formatINR(-50000), "-500.00");
  eq("money: rupee symbol on request", () => formatINR(1000000, { symbol: true }), "₹10,000.00");
  eq("money: empty for null/undefined", () => [formatINR(null), formatINR(undefined)], ["", ""]);
  eq("money: parses grouped input", () => parseINR("12,34,567.00"), 123456700);
  eq("money: parses plain, symbol and one decimal", () => [parseINR("10000"), parseINR("₹ 1,000.5"), parseINR("0")], [1000000, 100050, 0]);
  eq("money: rejects junk, a third decimal, negatives and a bare point", () => [parseINR(""), parseINR("abc"), parseINR("100.555"), parseINR("-5"), parseINR(".5")], [null, null, null, null, null]);
  eq("money: format then parse round trip", () => parseINR(formatINR(98765432)), 98765432);
});

describe("approvals/format: dates show in IST, the financial year runs April to March in IST", () => {
  eq("date: dd-MMM-yyyy", () => formatDate(new Date("2026-10-13T00:00:00Z")), "13-Oct-2026");
  eq("date: late evening UTC is already tomorrow in IST", () => formatDate(new Date("2026-03-31T20:00:00Z")), "01-Apr-2026");
  eq("date: datetime", () => formatDateTime(new Date("2026-10-13T08:35:09Z")), "13-Oct-2026 14:05:09");
  eq("date: empty for null", () => [formatDate(null), formatDateTime(undefined)], ["", ""]);
  eq("financial year: October is in the year that began in April", () => financialYearOf(new Date("2026-10-13T00:00:00Z")), "2026-27");
  eq("financial year: 31 March IST is still the old year", () => financialYearOf(new Date("2027-03-31T10:00:00Z")), "2026-27");
  eq("financial year: 1 April IST starts the new year even while UTC is 31 March", () => [financialYearOf(new Date("2027-03-31T20:00:00Z")), financialYearOf(new Date("2026-03-31T19:00:00Z"))], ["2027-28", "2026-27"]);
  eq("financial year: validation", () => [isFinancialYear("2026-27"), isFinancialYear("2026-28"), isFinancialYear("26-27"), isFinancialYear("2099-00")], [true, false, false, true]);
  eq("financial year: picker lists next year first", () => recentFinancialYears(3, new Date("2026-10-13T00:00:00Z")), ["2027-28", "2026-27", "2025-26"]);
});

describe("approvals/format: dates as typed on the forms", () => {
  eq("date input: shows dd-MMM-yyyy", () => [isoToDisplay("2026-10-14"), isoToDisplay("2026-02-30"), isoToDisplay(""), isoToDisplay(null)], ["14-Oct-2026", "", "", ""]);
  eq("date input: reads the shown format and common typed ones", () => [parseDisplayDate("14-Oct-2026"), parseDisplayDate("14/10/2026"), parseDisplayDate("4-oct-2026"), parseDisplayDate(" 05-12-2026 ")], ["2026-10-14", "2026-10-14", "2026-10-04", "2026-12-05"]);
  eq("date input: refuses things that are not dates", () => [parseDisplayDate("31-Feb-2026"), parseDisplayDate("14-Foo-2026"), parseDisplayDate("2026-10-14"), parseDisplayDate("")], [null, null, null, null]);
  eq("datetime input: typed text is Indian time", () => parseDisplayDateTime("14-Oct-2026 10:33:55")?.toISOString(), "2026-10-14T05:03:55.000Z");
  eq("datetime input: seconds optional, bad times refused", () => [parseDisplayDateTime("14-Oct-2026 10:33")?.toISOString(), parseDisplayDateTime("14-Oct-2026 25:00"), parseDisplayDateTime("14-Oct-2026")], ["2026-10-14T05:03:00.000Z", null, null]);
  eq("datetime input: shown text reads back to the same moment", () => parseDisplayDateTime(formatDateTime(new Date("2026-10-14T05:03:55Z")))?.toISOString(), "2026-10-14T05:03:55.000Z");
  eq("datetime picker value round trip, in Indian time", () => [toDateTimeLocal(new Date("2026-10-14T05:03:55Z")), fromDateTimeLocal("2026-10-14T10:33")?.toISOString(), fromDateTimeLocal("nonsense")], ["2026-10-14T10:33", "2026-10-14T05:03:00.000Z", null]);
  eq("today in IST: late evening UTC is already tomorrow", () => [todayIST(new Date("2026-10-14T20:00:00Z")), todayIST(new Date("2026-10-14T10:00:00Z"))], ["2026-10-15", "2026-10-14"]);
});
