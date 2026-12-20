import { describe, expect, it } from "vitest";
import { authorisedRate, certificateProblem, certificateWarning, DISCOUNT_KINDS, inForce, isBelow, isDeviation, type RateRow } from "./rates";

const row = (over: Partial<RateRow>): RateRow => ({ kind: "CARD", facility: "Salt spray chamber", deptCode: "ENV", ratePaise: 45_000, validFrom: "2026-01-01", validTo: null, status: "ACTIVE", ...over });
const TODAY = "2026-12-19";

describe("authorised rates", () => {
  it("is empty until ACDRI fills the facility list: staff then type the rate", () => {
    expect(authorisedRate("Salt spray chamber", "ENV", TODAY, [], null)).toBeNull();
    expect(isDeviation(50_000, null)).toBe(false);
  });

  it("a special rate beats the customer's rate card, which beats the facility list", () => {
    const rows = [row({}), row({ kind: "SPECIAL", ratePaise: 40_000 })];
    expect(authorisedRate("Salt spray chamber", "ENV", TODAY, rows, 60_000)).toEqual({ ratePaise: 40_000, source: "SPECIAL" });
    expect(authorisedRate("Salt spray chamber", "ENV", TODAY, [row({})], 60_000)).toEqual({ ratePaise: 45_000, source: "CARD" });
    expect(authorisedRate("Salt spray chamber", "ENV", TODAY, [], 60_000)).toEqual({ ratePaise: 60_000, source: "LIST" });
  });

  it("a rate counts only while it is active and inside its dates", () => {
    expect(inForce(row({}), TODAY)).toBe(true);
    expect(inForce(row({ validTo: "2026-12-18" }), TODAY)).toBe(false);
    expect(inForce(row({ validFrom: "2027-01-01" }), TODAY)).toBe(false);
    expect(inForce(row({ validTo: TODAY }), TODAY)).toBe(true);
    for (const status of ["WAITING", "CANCELLED", "REJECTED"]) expect(inForce(row({ status }), TODAY)).toBe(false);
    // a special rate still waiting for approval is not used
    expect(authorisedRate("Salt spray chamber", "ENV", TODAY, [row({ kind: "SPECIAL", status: "WAITING", ratePaise: 1 })], null)).toBeNull();
  });

  it("matches the facility ignoring case and spaces, and the department when both are known", () => {
    expect(authorisedRate("  salt SPRAY chamber ", "ENV", TODAY, [row({})], null)?.ratePaise).toBe(45_000);
    expect(authorisedRate("Salt spray chamber", "RPL", TODAY, [row({})], null)).toBeNull();
  });

  it("the newest period wins when two overlap", () => {
    const rows = [row({ validFrom: "2026-01-01", ratePaise: 40_000 }), row({ validFrom: "2026-06-01", ratePaise: 42_000 })];
    expect(authorisedRate("Salt spray chamber", "ENV", TODAY, rows, null)?.ratePaise).toBe(42_000);
  });

  it("a rate that differs from the authorised one is a deviation; below it is 'below approved'", () => {
    const auth = { ratePaise: 45_000, source: "CARD" as const };
    expect(isDeviation(45_000, auth)).toBe(false);
    expect(isDeviation(44_000, auth)).toBe(true);
    expect(isDeviation(46_000, auth)).toBe(true);
    expect(isBelow(44_000, auth)).toBe(true);
    expect(isBelow(46_000, auth)).toBe(false);
    expect(isBelow(10, null)).toBe(false);
  });
});

describe("discount tick boxes and certificates", () => {
  const mccia = DISCOUNT_KINDS.find((k) => k.key === "MCCIA")!;
  const msme = DISCOUNT_KINDS.find((k) => k.key === "MSME")!;
  const startup = DISCOUNT_KINDS.find((k) => k.key === "STARTUP")!;

  it("has the four combinable tick boxes, and a special discount is not one of them", () => {
    expect(DISCOUNT_KINDS.map((k) => k.key)).toEqual(["MCCIA", "MSME", "STARTUP", "INCUBATEE"]);
  });

  it("MCCIA and MSME need a certificate that has not run out", () => {
    expect(certificateProblem(mccia, [], TODAY)).toMatch(/no MCCIA certificate/);
    expect(certificateProblem(mccia, [{ kind: "MSME", expiresOn: "2027-01-01" }], TODAY)).toMatch(/no MCCIA certificate/);
    expect(certificateProblem(mccia, [{ kind: "MCCIA", expiresOn: "2026-12-01" }], TODAY)).toMatch(/ran out on/);
    expect(certificateProblem(mccia, [{ kind: "MCCIA", expiresOn: TODAY }], TODAY)).toBeNull();
    expect(certificateProblem(msme, [{ kind: "MSME", expiresOn: null }], TODAY)).toBeNull();
    expect(certificateProblem(startup, [], TODAY)).toBeNull();
  });

  it("a certificate that is about to run out can be used, with a warning", () => {
    expect(certificateWarning(mccia, [{ kind: "MCCIA", expiresOn: "2026-12-31" }], TODAY, 30)).toMatch(/12 days/);
    expect(certificateWarning(mccia, [{ kind: "MCCIA", expiresOn: "2027-06-01" }], TODAY, 30)).toBeNull();
    expect(certificateWarning(mccia, [{ kind: "MCCIA", expiresOn: "2026-11-01" }], TODAY, 30)).toBeNull(); // expired: a problem, not a warning
    expect(certificateWarning(startup, [], TODAY, 30)).toBeNull();
  });
});
