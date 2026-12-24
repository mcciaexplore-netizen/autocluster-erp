import { describe, expect, it } from "vitest";
import { hasAnyListRate, listRateFor, missingKindRateProblem, rateKindOf } from "./rate-kind";

describe("which list rate a customer gets (Issue #113)", () => {
  it("an MSME customer gets the MSME rate; OEM, Tier 1 and Tier 2 customers the OEM rate (in any spelling of the CRM's editable names)", () => {
    expect(rateKindOf(["MSME"], "Demo Co").kind).toBe("MSME");
    expect(rateKindOf(["msme"], "Demo Co").kind).toBe("MSME");
    expect(rateKindOf(["OEM"], "Demo Co").kind).toBe("OEM");
    for (const t of ["Tier 1", "Tier-2", "tier1", "TIER 2"]) expect(rateKindOf([t], "Demo Co").kind, t).toBe("OEM");
  });

  it("the MCCIA member box is a discount, not a price type: it neither changes nor decides the rate", () => {
    expect(rateKindOf(["MSME", "MCCIA member"], "Demo Co").kind).toBe("MSME");
    expect(rateKindOf(["OEM", "MCCIA member"], "Demo Co").kind).toBe("OEM");
    expect(rateKindOf(["MCCIA member"], "Demo Co")).toMatchObject({ kind: null, types: ["MCCIA member"] });
  });

  it("a missing, unclear or contradicting type is not guessed: the sentence names the company and what to do", () => {
    const none = rateKindOf([], "Demo Co");
    expect(none.kind).toBeNull();
    expect(none.problem).toBe("Demo Co has no customer type, so the list rate (MSME or OEM) cannot be chosen. Please set the customer type on the company page (or on the enquiry), then try again.");
    expect(rateKindOf(["Startup"], "Demo Co").problem).toContain("(Startup) does not say MSME, OEM, Tier 1 or Tier 2");
    expect(rateKindOf(["MSME", "OEM"], "Demo Co").problem).toContain("both an MSME and an OEM / Tier customer");
    expect(rateKindOf(["  ", ""], "Demo Co").kind).toBeNull(); // blanks are no type
    expect(rateKindOf(["MSME"], "Demo Co").problem).toBe("");
  });

  it("the facility's rate for the kind, in paise; none for an empty or zero rate or an unknown kind", () => {
    const f = { rateMsmePaise: 11_100, rateOemPaise: 14_700 };
    expect(listRateFor("MSME", f)).toBe(11_100);
    expect(listRateFor("OEM", f)).toBe(14_700);
    expect(listRateFor(null, f)).toBeNull();
    expect(listRateFor("MSME", { rateMsmePaise: null, rateOemPaise: 14_700 })).toBeNull(); // nothing borrowed from the other kind
    expect(listRateFor("OEM", { rateMsmePaise: 11_100, rateOemPaise: 0 })).toBeNull();
    expect(hasAnyListRate(f)).toBe(true);
    expect(hasAnyListRate({ rateMsmePaise: null, rateOemPaise: 5 })).toBe(true);
    expect(hasAnyListRate({ rateMsmePaise: null, rateOemPaise: null })).toBe(false);
    expect(hasAnyListRate({ rateMsmePaise: 0, rateOemPaise: 0 })).toBe(false);
  });

  it("a facility with list rates but none of this customer's kind says so in plain words; nothing is said when the facility has no list rates, or has this kind's rate", () => {
    const onlyOem = { rateMsmePaise: null, rateOemPaise: 8_800 };
    const onlyMsme = { rateMsmePaise: 7_700, rateOemPaise: null };
    expect(missingKindRateProblem("MSME", "Demo bench", onlyOem)).toBe(
      "The facility \"Demo bench\" has no MSME rate yet, so its list rate cannot be used for this MSME customer. Please fill in the MSME rate in Settings > Quotations, or use a special rate or the customer's rate card.",
    );
    expect(missingKindRateProblem("OEM", " Demo bench ", onlyMsme)).toContain("The facility \"Demo bench\" has no OEM rate yet");
    expect(missingKindRateProblem("OEM", "Demo bench", onlyOem)).toBe("");
    expect(missingKindRateProblem("MSME", "Demo bench", { rateMsmePaise: null, rateOemPaise: null })).toBe(""); // no list rate at all: staff type the rate
    expect(missingKindRateProblem("MSME", "Demo bench", { rateMsmePaise: 0, rateOemPaise: 0 })).toBe("");
    expect(missingKindRateProblem(null, "Demo bench", onlyOem)).toBe(""); // an unclear type has its own sentence
  });
});
