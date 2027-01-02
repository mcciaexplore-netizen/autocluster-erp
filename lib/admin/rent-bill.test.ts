import { describe, expect, it } from "vitest";
import { rateKindOf } from "@/lib/quotes/rate-kind";
import type { ElectricityTerm } from "./electricity";
import { amountsOfLines, anchorDay, buildRentBill, electricityOf, isMonthStart, missingCodes, monthEnd, monthLabel, monthOf, nextMonth, rentNarration, settingsProblem, type BillAgreement, type BillSettings } from "./rent-bill";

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
  it("two readings in one month: the month's units run from the last reading of the month before to the last reading of this month (nothing dropped)", () => {
    // Nov 28: 1100. Dec 5: 1160 (a check in the month), Dec 28: 1250. December = 1250 - 1100 = 150 units, not 1250 - 1160 = 90.
    const a = agreement({ terms: [meter()], readings: [reading("2026-10-28", "1000.00"), reading("2026-11-28", "1100.00"), reading("2026-12-05", "1160.00"), reading("2026-12-28", "1250.00")] });
    const b = built("2026-12-01", a);
    expect(b.electricityPaise).toBe(Math.round(150 * 950));
    expect(b.lines[1].description).toMatch(/150 units .* \(meter 1100\.00 on 28 Nov 2026 to 1250\.00 on 28 Dec 2026\)/);
    expect(b.warnings.join(" ")).not.toMatch(/taken as the opening/);
  });
  it("the months chain on the same reading: every unit is billed in exactly one month, whatever the readings in between", () => {
    const readings = [reading("2026-09-30", "500.00"), reading("2026-10-10", "560.00"), reading("2026-10-31", "640.00"), reading("2026-11-03", "650.00"), reading("2026-11-17", "700.00"), reading("2026-11-30", "790.00"), reading("2026-12-31", "1000.00")];
    const a = agreement({ terms: [meter({ unitRatePaise: "100.00" })], readings });
    const paise = (m: string) => built(m, a).electricityPaise;
    // October: 640 - 500, November: 790 - 640, December: 1000 - 790; together 1000 - 500 (each unit once; 100 paise a unit).
    expect([paise("2026-10-01"), paise("2026-11-01"), paise("2026-12-01")]).toEqual([140 * 100, 150 * 100, 210 * 100]);
    expect(paise("2026-10-01") + paise("2026-11-01") + paise("2026-12-01")).toBe(500 * 100);
  });
  it("a tenant's first month has no earlier reading: the first reading on file is the opening, and the bill says so", () => {
    const a = agreement({ terms: [meter()], readings: [reading("2026-12-05", "1000.00"), reading("2026-12-20", "1050.00"), reading("2026-12-31", "1200.00")] });
    const b = built("2026-12-01", a);
    expect(b.electricityPaise).toBe(Math.round(200 * 950)); // 1200 - 1000
    expect(b.lines[1].description).toMatch(/200 units .* \(meter 1000\.00 on 5 Dec 2026 to 1200\.00 on 31 Dec 2026; the first reading on file is the opening\)/);
    expect(b.warnings.join(" ")).toMatch(/No meter reading dated before December 2026 is on file, so the first reading on file \(5 Dec 2026\) is taken as the opening/);
    // The next month starts from the last reading of December: the same units are not billed again.
    const next = built("2027-01-01", agreement({ terms: [meter()], readings: [...a.readings, reading("2027-01-31", "1300.00")] }));
    expect(next.electricityPaise).toBe(Math.round(100 * 950));
    expect(next.warnings.join(" ")).not.toMatch(/taken as the opening/);
  });
  it("a month with no reading of its own is held, and the next month then takes the whole stretch (billed once)", () => {
    const a = agreement({ terms: [meter({ unitRatePaise: "100.00" })], readings: [reading("2026-10-31", "100.00"), reading("2026-12-31", "300.00")] });
    expect(electricityOf("2026-11-01", a, SETTINGS).kind).toBe("pending");
    expect(built("2026-12-01", a).electricityPaise).toBe(200 * 100);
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

describe("what a bill's lines come to now (the amounts Admin shows)", () => {
  const L = (lineNo: number, description: string, taxablePaise: number) => ({ lineNo, description, taxablePaise });

  it("splits the rent, the electricity and anything else", () => {
    const got = amountsOfLines([L(2, "Electricity charges for October 2026: 100 units", 80_000), L(1, "Rent for October 2026", 1_000_000), L(3, "Demo late fee", 10_000)]);
    expect(got).toEqual({ rentPaise: 1_000_000, electricityPaise: 80_000, otherPaise: 10_000 });
  });

  it("follows a line Accounts changed", () => {
    expect(amountsOfLines([L(1, "Rent for October 2026", 500_000), L(2, "Electricity charges for October 2026", 50_000)])).toEqual({ rentPaise: 500_000, electricityPaise: 50_000, otherPaise: 0 });
  });

  it("when the rent line's words were changed, the first line that is not electricity is the rent", () => {
    expect(amountsOfLines([L(1, "Demo space hire, October", 700_000), L(2, "Electricity", 20_000), L(3, "Demo extra", 5_000)])).toEqual({ rentPaise: 700_000, electricityPaise: 20_000, otherPaise: 5_000 });
  });

  it("a bill with no electricity line, and an empty bill", () => {
    expect(amountsOfLines([L(1, "Rent for October 2026", 1_000_000)])).toEqual({ rentPaise: 1_000_000, electricityPaise: 0, otherPaise: 0 });
    expect(amountsOfLines([])).toEqual({ rentPaise: 0, electricityPaise: 0, otherPaise: 0 });
  });
});

describe("the HSN / SAC codes still missing from the settings", () => {
  it("names each empty code in plain words", () => {
    expect(missingCodes("", "")).toEqual(["the rent code", "the electricity code"]);
    expect(missingCodes("  ", "99900002")).toEqual(["the rent code"]);
    expect(missingCodes("99900001", "")).toEqual(["the electricity code"]);
    expect(missingCodes("99900001", "99900002")).toEqual([]);
  });
});

describe("the meter of a raised bill decides where the next bill starts (Issue #165)", () => {
  // Ten rupees a unit; nothing else on the agreement.
  const ten = meter({ unitRatePaise: "1000.00" });
  const raisedNov = { month: "2026-11-01", fromReading: "1000.00", fromOn: "2026-10-31", toReading: "1200.00", toOn: "2026-11-20" };
  const units = (r: ReturnType<typeof electricityOf>) => (r.kind === "line" ? r.paise / 1000 : r.kind);
  const A = (readings: ReturnType<typeof reading>[], raisedMeters: BillAgreement["raisedMeters"] = []) => agreement({ terms: [ten], readings, raisedMeters });

  it("a reading added inside a month that is already raised: the next bill starts from the raised bill's reading, so no unit is left on no bill", () => {
    // November was raised from 1000 to 1200 (read on 20 Nov); 1300 was added for 30 Nov afterwards; December ends at 1450.
    const a = A([reading("2026-10-31", "1000"), reading("2026-11-20", "1200"), reading("2026-11-30", "1300"), reading("2026-12-20", "1450")], [raisedNov]);
    const dec = electricityOf("2026-12-01", a, SETTINGS);
    expect(units(dec)).toBe(250); // 1450 - 1200: the 100 units between 1200 and 1300 are on December's bill
    if (dec.kind !== "line") throw new Error("expected a line");
    expect(dec.meter).toEqual({ fromReading: "1200.00", fromOn: "2026-11-20", toReading: "1450", toOn: "2026-12-20" });
    expect(dec.warnings.join(" ")).toMatch(/starts from meter 1200\.00 on 20 Nov 2026, where the raised bill of November 2026 ended.*30 Nov 2026 \(1300\).*none is lost/);
    // Without the raised bill's readings the old rule starts at 1300 and 100 units would be on no bill.
    expect(units(electricityOf("2026-12-01", A(a.readings), SETTINGS))).toBe(150);
  });

  it("a reading corrected inside a raised month: the raised bill keeps its own ending, and the next bill takes the difference", () => {
    const a = A([reading("2026-10-31", "1000"), reading("2026-11-20", "1250"), reading("2026-12-20", "1400")], [raisedNov]);
    expect(units(electricityOf("2026-12-01", a, SETTINGS))).toBe(200); // 1400 - 1200; the 50 units between 1200 and 1250 are on this bill
    expect(units(electricityOf("2026-12-01", A(a.readings), SETTINGS))).toBe(150); // the old rule: 1400 - 1250, so 50 units are on no bill
  });

  it("the bill is unchanged when nothing was added or changed after the raised bill: no warning, the same numbers as before", () => {
    const a = A([reading("2026-10-31", "1000"), reading("2026-11-20", "1200"), reading("2026-12-20", "1450")], [raisedNov]);
    const dec = electricityOf("2026-12-01", a, SETTINGS);
    expect(units(dec)).toBe(250);
    expect(dec.kind === "line" ? dec.warnings.join(" ") : "x").not.toMatch(/where the raised bill/);
    expect(units(electricityOf("2026-12-01", A(a.readings), SETTINGS))).toBe(250);
  });

  it("a month never takes units that a LATER raised bill already has: it waits, and says so", () => {
    // October ended at 1000. November had no reading, so December was raised from 1000 to 1300. Now 1200 is added for 30 Nov: November's draft would run 1000 to 1200.
    const dec = { month: "2026-12-01", fromReading: "1000.00", fromOn: "2026-10-31", toReading: "1300.00", toOn: "2026-12-20" };
    const a = A([reading("2026-10-31", "1000"), reading("2026-11-30", "1200"), reading("2026-12-20", "1300")], [dec]);
    const nov = electricityOf("2026-11-01", a, SETTINGS);
    expect(nov.kind).toBe("pending");
    expect(nov.kind === "pending" ? nov.message : "").toMatch(/overlap the bill of December 2026.*already raised and starts from meter 1000\.00.*Leave the electricity out of this draft and say why/);
    // Without that raised bill November bills its 200 units, as before.
    expect(units(electricityOf("2026-11-01", A(a.readings), SETTINGS))).toBe(200);
    // A month that ends exactly where the later bill starts is fine.
    const fine = A([reading("2026-10-31", "1000"), reading("2026-11-30", "1000"), reading("2026-12-20", "1300")], [dec]);
    expect(electricityOf("2026-11-01", fine, SETTINGS).kind).not.toBe("pending");
  });

  it("a raised bill of the month itself is not its own neighbour, and a bill with no readings kept is ignored (the old rule)", () => {
    const a = A([reading("2026-10-31", "1000"), reading("2026-11-20", "1200"), reading("2026-11-30", "1300")], [raisedNov]);
    expect(units(electricityOf("2026-11-01", a, SETTINGS))).toBe(300); // November itself: its own raised record is left out
    expect(units(electricityOf("2026-12-01", A([reading("2026-11-20", "1200"), reading("2026-11-30", "1300"), reading("2026-12-20", "1450")]), SETTINGS))).toBe(150);
  });

  it("the bill carries the readings it ran from and to, and none for a fixed amount or a held month", () => {
    const a = A([reading("2026-10-31", "1000"), reading("2026-11-20", "1200")]);
    expect(built("2026-11-01", a).meter).toEqual({ fromReading: "1000", fromOn: "2026-10-31", toReading: "1200", toOn: "2026-11-20" });
    expect(built("2026-11-01", agreement({ terms: [term()] })).meter).toBeNull();
    expect(built("2026-12-01", A([reading("2026-10-31", "1000")])).meter).toBeNull();
  });
});
