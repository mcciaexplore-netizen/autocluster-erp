import { describe, expect, it } from "vitest";
import { bestContract, cleanContractInput, contractCovers, emptyContractInput } from "./contracts";

const ok = { ...emptyContractInput(), vendorId: "v1", title: "CNC job work 2035", rate: "850", unit: "hour", validFrom: "2035-01-01", validTo: "2035-12-31" };

describe("fixed-rate vendor contracts (Pratik's answer 2)", () => {
  it("cleans a contract with a rate, keeping four decimals as text", () => {
    expect(cleanContractInput(ok)).toMatchObject({ vendorId: "v1", deptCode: null, rate: "850.0000", unit: "hour", validFrom: "2035-01-01", validTo: "2035-12-31" });
    expect(cleanContractInput({ ...ok, rate: "1,250.50", deptCode: "ENV" })).toMatchObject({ rate: "1250.5000", deptCode: "ENV" });
  });

  it("accepts a contract priced in words when there is no single rate", () => {
    expect(cleanContractInput({ ...ok, rate: "", unit: "", scope: "Rs 40 per kg up to 500 kg, Rs 35 above" })).toMatchObject({ rate: null });
  });

  it("refuses a missing vendor, a short title, a rate without a unit, no rate and no words, and bad periods", () => {
    expect(() => cleanContractInput({ ...ok, vendorId: "" })).toThrow(/choose the vendor/);
    expect(() => cleanContractInput({ ...ok, title: "ab" })).toThrow(/title/);
    expect(() => cleanContractInput({ ...ok, unit: "" })).toThrow(/what the rate is for/);
    expect(() => cleanContractInput({ ...ok, rate: "", unit: "", scope: "" })).toThrow(/fixed rate/);
    expect(() => cleanContractInput({ ...ok, rate: "abc" })).toThrow(/rate in rupees/);
    expect(() => cleanContractInput({ ...ok, validFrom: "" })).toThrow(/day the contract starts/);
    expect(() => cleanContractInput({ ...ok, validTo: "2035-02-30" })).toThrow(/day the contract ends/);
    expect(() => cleanContractInput({ ...ok, validTo: "2034-12-31" })).toThrow(/cannot end before it starts/);
  });

  const base = { id: "a", vendorId: "v1", deptCode: null as string | null, status: "ACTIVE", validFrom: "2035-01-01", validTo: "2035-12-31" };
  const want = { vendorId: "v1", deptCode: "ENV", day: "2035-06-30" };

  it("covers an order only when active, for that vendor, in the period, and for the department (or all of them)", () => {
    expect(contractCovers(base, want)).toBe(true);
    expect(contractCovers({ ...base, deptCode: "ENV" }, want)).toBe(true);
    expect(contractCovers({ ...base, deptCode: "PPF" }, want)).toBe(false);
    expect(contractCovers({ ...base, status: "WAITING" }, want)).toBe(false);
    expect(contractCovers({ ...base, status: "ENDED" }, want)).toBe(false);
    expect(contractCovers({ ...base, vendorId: "v2" }, want)).toBe(false);
    expect(contractCovers(base, { ...want, day: "2034-12-31" })).toBe(false);
    expect(contractCovers(base, { ...want, day: "2036-01-01" })).toBe(false);
    expect(contractCovers(base, { ...want, day: "2035-01-01" })).toBe(true);
    expect(contractCovers(base, { ...want, day: "2035-12-31" })).toBe(true);
  });

  it("picks the department's own contract before an all-departments one, then the one that ends last", () => {
    const all = { ...base, id: "all" };
    const own = { ...base, id: "own", deptCode: "ENV", validTo: "2035-09-30" };
    const longer = { ...base, id: "longer", deptCode: "ENV", validTo: "2035-12-31" };
    expect(bestContract([all, own], want)?.id).toBe("own");
    expect(bestContract([all, own, longer], want)?.id).toBe("longer");
    expect(bestContract([all], want)?.id).toBe("all");
    expect(bestContract([{ ...all, status: "ENDED" }], want)).toBeNull();
    expect(bestContract([], want)).toBeNull();
  });
});
