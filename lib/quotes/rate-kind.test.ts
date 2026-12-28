import { describe, expect, it } from "vitest";
import { hasAnyListRate, isMsmeName, isOemName, listRateFor, missingKindRateProblem, rateKindOf } from "./rate-kind";

describe("which list rate a customer gets (Issue #113)", () => {
  it("an MSME customer gets the MSME rate; OEM, Tier 1 and Tier 2 customers the OEM rate (the whole name; capitals and spaces at the ends do not matter)", () => {
    expect(rateKindOf(["MSME"], "Demo Co").kind).toBe("MSME");
    expect(rateKindOf(["msme"], "Demo Co").kind).toBe("MSME");
    expect(rateKindOf(["  Msme "], "Demo Co").kind).toBe("MSME");
    expect(rateKindOf(["OEM"], "Demo Co").kind).toBe("OEM");
    for (const t of ["Tier 1", "tier 2", "TIER 2", " Tier 1 "]) expect(rateKindOf([t], "Demo Co").kind, t).toBe("OEM");
  });

  it("a name that only CONTAINS MSME, OEM or Tier is another type: 'Non-OEM', 'Non-MSME', 'Supplier to OEM' never count (Issue #113 retest)", () => {
    const others = ["Non-OEM", "Non-MSME", "Supplier to OEM", "OEM supplier", "Not an MSME", "MSME-registered", "Tier 10", "Tier 3", "Tier-2", "tier1", "Tier  1", "Tier 1 supplier"];
    for (const t of others) {
      expect(isMsmeName(t) || isOemName(t), t).toBe(false);
      expect(rateKindOf([t], "Demo Co"), t).toMatchObject({ kind: null, types: [t] });
      // next to a real one it neither changes nor blocks it
      expect(rateKindOf(["MSME", t], "Demo Co").kind, `MSME + ${t}`).toBe("MSME");
      expect(rateKindOf(["OEM", t], "Demo Co").kind, `OEM + ${t}`).toBe("OEM");
    }
    // and as a customer tag
    for (const t of others) expect(rateKindOf([], "Demo Co", [t]).kind, `tag ${t}`).toBeNull();
    expect(["MSME", "msme", " MSME "].every(isMsmeName)).toBe(true);
    expect(["OEM", "oem", "Tier 1", "TIER 2", " tier 2 "].every(isOemName)).toBe(true);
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

  it("OEM, Tier 1 and Tier 2 are customer TAGS in ACDRI's CRM: a company tagged so gets the OEM rate even with no price type (Issue #113 retest)", () => {
    for (const tag of ["OEM", "Tier 1", "Tier 2", "tier 2", "TIER 1"]) {
      expect(rateKindOf([], "Demo Co", [tag]), tag).toMatchObject({ kind: "OEM", problem: "", tags: [tag] });
      // A member type next to it is only a discount: the Preview case (type MCCIA member, tag Tier 1).
      expect(rateKindOf(["MCCIA member"], "Demo Co", [tag]).kind, tag).toBe("OEM");
    }
    // Other tags on the company are not read.
    expect(rateKindOf(["MCCIA member"], "Demo Co", ["Tier 1", "MNC", "PSU", "New Customer"])).toMatchObject({ kind: "OEM", tags: ["Tier 1"] });
    // The kind from a type still says so as before, with no tags involved.
    expect(rateKindOf(["OEM"], "Demo Co", [])).toMatchObject({ kind: "OEM", tags: [] });
    expect(rateKindOf(["MSME"], "Demo Co", ["MNC"])).toMatchObject({ kind: "MSME", tags: [] });
  });

  it("only a type can say MSME; an MSME that is also tagged OEM, Tier 1 or Tier 2 is not guessed, and neither is Tier 3 alone", () => {
    expect(rateKindOf([], "Demo Co", ["MSME"]).kind).toBeNull(); // a tag named MSME does not choose the MSME rate
    for (const tag of ["OEM", "Tier 1", "Tier 2"]) {
      const r = rateKindOf(["MSME"], "Demo Co", [tag]);
      expect(r.kind, tag).toBeNull();
      expect(r.problem, tag).toContain("both an MSME and an OEM / Tier customer");
    }
    // Tier 3 (and any other tag) is for Pratik to decide: it stays "cannot be chosen", in the same plain sentences as before (every new company
    // carries a tag or two, so the sentences do not list tags).
    expect(rateKindOf([], "Demo Co", ["Tier 3"]).problem).toBe("Demo Co has no customer type, so the list rate (MSME or OEM) cannot be chosen. Please set the customer type on the company page (or on the enquiry), then try again.");
    expect(rateKindOf([], "Demo Co", ["Tier 3"]).problem).toBe(rateKindOf([], "Demo Co").problem);
    expect(rateKindOf(["MCCIA member"], "Demo Co", ["Tier 3", "MNC"]).problem).toBe("The customer type of Demo Co (MCCIA member) does not say MSME, OEM, Tier 1 or Tier 2, so the list rate cannot be chosen. Please set the customer type on the company page (or on the enquiry), then try again.");
    expect(rateKindOf(["MSME"], "Demo Co", ["Tier 3"]).kind).toBe("MSME"); // Tier 3 neither helps nor hurts an MSME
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
