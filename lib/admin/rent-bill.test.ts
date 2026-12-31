import { describe, expect, it } from "vitest";
import { rateKindOf } from "@/lib/quotes/rate-kind";
import type { ElectricityTerm } from "./electricity";
import { anchorDay, buildRentBill, electricityOf, isMonthStart, monthEnd, monthLabel, monthOf, nextMonth, rentNarration, settingsProblem, type BillAgreement, type BillSettings } from "./rent-bill";

const SETTINGS: BillSettings = { deptCode: "ADMIN", placeOfSupplyCode: "27", rentHsnSac: "", rentGstPct: "18", electricityHsnSac: "", electricityGstPct: "0", creditDays: null };
const term = (o: Partial<ElectricityTerm> = {}): ElectricityTerm => ({ fromDate: "2026-01-01", toDate: "2027-12-31", mode: "FIXED", fixedMonthlyPaise: 200_000, unitRatePaise: null, ...o });
const meter = (o: Partial<ElectricityTerm> = {}): ElectricityTerm => term({ mode: "METER", fixedMonthlyPaise: null, unitRatePaise: "950.00", ...o });
const reading = (readOn: string, value: string) => ({ id: readOn, readOn, reading: value, note: "", byName: "Demo" });
const agreement = (o: Partial<BillAgreement> = {}): BillAgreement => ({
  agreementNo: "DEMO-1",
  spaceName: "Demo Shop 1",
  startsOn: "2026-01-01",
  endsOn: "2027-12-31",
  status: "ACTIVE",
  endedOn: null,
  periods: [{ fromDate: "2026-01-01", toDate: "2027-12-31", monthlyRentPaise: 2_000_000 }],
  terms: [],
  readings: [],
  ...o,
});
const built = (month: string, a: BillAgreement, s: BillSettings = SETTINGS) => {
  const r = buildRentBill(month, a, s);
  if (!r.ok) throw new Error(r.reason);
  return r.bill;
};

describe("months", () => {
  it("knows the first, the last and the next day of a month, in leap years too", () => {
    expect(isMonthStart("2026-12-01")).toBe(true);
    expect(isMonthStart("2026-12-02")).toBe(false);
    expect(isMonthStart("2026-13-01")).toBe(false);
    expect(isMonthStart(undefined)).toBe(false);
    expect(monthEnd("2026-12-01")).toBe("2026-12-31");
    expect(monthEnd("2028-02-01")).toBe("2028-02-29");
    expect(monthEnd("2026-02-01")).toBe("2026-02-28");
    expect(monthEnd("2026-04-01")).toBe("2026-04-30");
    expect(monthOf("2026-12-17")).toBe("2026-12-01");
    expect(nextMonth("2026-12-01")).toBe("2027-01-01");
    expect(nextMonth("2026-04-01")).toBe("2026-05-01");
    expect(monthLabel("2026-12-01")).toBe("December 2026");
  });
});

describe("the settings a bill needs", () => {
  it("names what Accounts has not set yet", () => {
    expect(settingsProblem(SETTINGS)).toBeNull();
    expect(settingsProblem({ ...SETTINGS, deptCode: null, placeOfSupplyCode: null, rentGstPct: null })).toMatch(/department.*state of the rented property.*GST rate of the rent line/);
    expect(settingsProblem({ ...SETTINGS, placeOfSupplyCode: null })).toMatch(/state of the rented property/);
  });
  it("a rent GST rate of 0 is a rate (set), not a missing one", () => {
    expect(settingsProblem({ ...SETTINGS, rentGstPct: "0" })).toBeNull();
  });
});

describe("the rent line", () => {
  it("is a full month at the rate in force on the 1st, one line, with the code and rate from Settings", () => {
    const b = built("2026-12-01", agreement());
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]).toMatchObject({ description: "Rent for December 2026: Demo Shop 1 (agreement DEMO-1)", qty: "1.000", unitPrice: "20000.00", gstPct: "18", hsnSac: "", discountPct: "0" });
    expect(b.rentPaise).toBe(2_000_000);
    expect(b.electricityPaise).toBe(0);
    expect(b.electricityPending).toBe(false);
    expect(b.warnings).toEqual([]);
  });
  it("uses the rate in force on the 1st and warns when the rent changes inside the month (nothing is worked out by days)", () => {
    const a = agreement({ periods: [{ fromDate: "2026-01-01", toDate: "2026-12-14", monthlyRentPaise: 2_000_000 }, { fromDate: "2026-12-15", toDate: "2027-12-31", monthlyRentPaise: 2_200_000 }] });
    const b = built("2026-12-01", a);
    expect(b.rentPaise).toBe(2_000_000);
    expect(b.warnings.join(" ")).toMatch(/The rent changes on 15 Dec 2026/);
    expect(b.warnings.join(" ")).toMatch(/reason in the narration/);
    expect(built("2027-01-01", a).rentPaise).toBe(2_200_000);
  });
  it("an agreement that starts inside the month bills the full month at its first rate and says it is a part month", () => {
    const b = built("2026-12-01", agreement({ startsOn: "2026-12-20", periods: [{ fromDate: "2026-12-20", toDate: "2027-12-31", monthlyRentPaise: 1_000_000 }] }));
    expect(b.rentPaise).toBe(1_000_000);
    expect(b.warnings.join(" ")).toMatch(/starts on 20 Dec 2026.*part month/);
  });
  it("an agreement that ends (or was ended early) inside the month says it is a part month; a month after the end is not billed", () => {
    expect(built("2026-12-01", agreement({ endsOn: "2026-12-10" })).warnings.join(" ")).toMatch(/ends on 10 Dec 2026/);
    const early = agreement({ status: "ENDED", endedOn: "2026-12-05" });
    expect(built("2026-12-01", early).warnings.join(" ")).toMatch(/ends on 5 Dec 2026/);
    expect(buildRentBill("2027-01-01", early, SETTINGS)).toEqual({ ok: false, reason: "The agreement is not running in January 2027." });
    expect(buildRentBill("2025-12-01", agreement(), SETTINGS)).toEqual({ ok: false, reason: "The agreement is not running in December 2025." });
    expect(anchorDay(agreement({ startsOn: "2026-12-20" }), "2026-12-01")).toBe("2026-12-20");
  });
  it("says so when no rent covers the day, and when the settings are not enough", () => {
    expect(buildRentBill("2026-12-01", agreement({ periods: [] }), SETTINGS)).toMatchObject({ ok: false, reason: expect.stringMatching(/No rent is set for December 2026/) });
    expect(buildRentBill("2026-12-01", agreement(), { ...SETTINGS, rentGstPct: null })).toMatchObject({ ok: false, reason: expect.stringMatching(/Accounts has not set/) });
    expect(buildRentBill("2026-12-05", agreement(), SETTINGS)).toEqual({ ok: false, reason: "Please choose a month." });
  });
});

describe("the electricity line", () => {
  it("a fixed amount is one line with its own GST rate (0 is allowed)", () => {
    const b = built("2026-12-01", agreement({ terms: [term()] }));
    expect(b.lines).toHaveLength(2);
    expect(b.lines[1]).toMatchObject({ description: "Electricity charges for December 2026: fixed amount", unitPrice: "2000.00", gstPct: "0", qty: "1.000" });
    expect(b.electricityPaise).toBe(200_000);
    expect(b.electricityPending).toBe(false);
  });
  it("by the meter: the latest reading on or before the month's end minus the one before it, times the price of a unit, as one line", () => {
    const a = agreement({ terms: [meter()], readings: [reading("2026-10-28", "1000.00"), reading("2026-11-28", "1100.00"), reading("2026-12-28", "1250.00")] });
    const b = built("2026-12-01", a);
    expect(b.electricityPaise).toBe(142_500);
    expect(b.lines[1].unitPrice).toBe("1425.00");
    expect(b.lines[1].description).toMatch(/150 units at ₹9\.50 a unit \(meter 1100\.00 on 28 Nov 2026 to 1250\.00 on 28 Dec 2026\)/);
    expect(b.warnings.join(" ")).toMatch(/not at the end of the month/);
    // November uses the readings of November and October.
    expect(built("2026-11-01", a).electricityPaise).toBe(Math.round(100 * 950));
  });
  it("a reading dated after the month ends is not used for that month", () => {
    const a = agreement({ terms: [meter()], readings: [reading("2026-11-28", "1100.00"), reading("2027-01-05", "1300.00")] });
    const r = electricityOf("2026-12-01", a, SETTINGS);
    expect(r.kind).toBe("pending");
  });
  it("a meter month with no reading in it still gets its bill, with the rent line only, held for the electricity", () => {
    const a = agreement({ terms: [meter()], readings: [reading("2026-10-28", "1000.00"), reading("2026-11-28", "1100.00")] });
    const b = built("2026-12-01", a);
    expect(b.lines).toHaveLength(1);
    expect(b.electricityPending).toBe(true);
    expect(b.electricityPaise).toBe(0);
    expect(b.warnings.join(" ")).toMatch(/no meter reading dated in December 2026/);
  });
  it("one reading only (the starting one), or a reading that went down, hold the bill too, with their own sentence", () => {
    const one = built("2026-12-01", agreement({ terms: [meter()], readings: [reading("2026-12-02", "1000.00")] }));
    expect(one.electricityPending).toBe(true);
    expect(one.warnings.join(" ")).toMatch(/Only one meter reading is on file/);
    const down = built("2026-12-01", agreement({ terms: [meter()], readings: [reading("2026-11-28", "1100.00"), reading("2026-12-28", "900.00")] }));
    expect(down.electricityPending).toBe(true);
    expect(down.warnings.join(" ")).toMatch(/lower than the one before it/);
  });
  it("no units used means no electricity line and no hold; no arrangement means no line at all", () => {
    const same = built("2026-12-01", agreement({ terms: [meter()], readings: [reading("2026-11-28", "1100.00"), reading("2026-12-28", "1100.00")] }));
    expect(same.lines).toHaveLength(1);
    expect(same.electricityPending).toBe(false);
    expect(electricityOf("2026-12-01", agreement(), SETTINGS)).toEqual({ kind: "none" });
  });
  it("the electricity GST rate must be set (0 counts) when there is an electricity line", () => {
    expect(buildRentBill("2026-12-01", agreement({ terms: [term()] }), { ...SETTINGS, electricityGstPct: null })).toMatchObject({ ok: false, reason: expect.stringMatching(/GST rate of the electricity line/) });
    expect(buildRentBill("2026-12-01", agreement(), { ...SETTINGS, electricityGstPct: null }).ok).toBe(true);
  });
  it("warns when the arrangement changes inside the month", () => {
    const a = agreement({ terms: [term({ toDate: "2026-12-14" }), term({ fromDate: "2026-12-15", fixedMonthlyPaise: 250_000 })] });
    expect(built("2026-12-01", a).warnings.join(" ")).toMatch(/electricity arrangement changes on 15 Dec 2026/);
  });
});

describe("the narration", () => {
  it("starts with the month and keeps the usual notes of Settings > Invoicing after it, within 500 letters", () => {
    expect(rentNarration("2026-12-01", "")).toBe("Rent bill for December 2026.");
    expect(rentNarration("2026-12-01", "  Pay by bank transfer.  ")).toBe("Rent bill for December 2026. Pay by bank transfer.");
    expect(rentNarration("2026-12-01", "x".repeat(900))).toHaveLength(500);
  });
});

describe("the Tenant label on a company", () => {
  it("never changes the list rate: only the types MSME and the tags OEM, Tier 1, Tier 2 decide", () => {
    expect(rateKindOf(["MSME"], "Demo Co", ["Tenant"]).kind).toBe("MSME");
    expect(rateKindOf(["OEM"], "Demo Co", ["Tenant", "New Customer"]).kind).toBe("OEM");
    const none = rateKindOf([], "Demo Co", ["Tenant"]);
    expect(none.kind).toBeNull();
    expect(none.problem).toMatch(/has no customer type/);
    expect(rateKindOf(["Startup"], "Demo Co", ["Tenant"]).kind).toBeNull();
  });
});
