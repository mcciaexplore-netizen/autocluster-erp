import { describe, expect, it } from "vitest";
import { cleanNegotiationInput, negotiationResult } from "./negotiation";

describe("negotiating a quotation (Pratik's answer 6 for Module 9)", () => {
  it("reads the offered price in rupees; the quotation follows it unless told not to", () => {
    expect(cleanNegotiationInput({ offered: "25,000.50", note: " phone call " })).toEqual({ offeredPaise: 2_500_050, note: "phone call", applyToQuote: true });
    expect(cleanNegotiationInput({ offered: "900", applyToQuote: false })).toMatchObject({ offeredPaise: 90_000, applyToQuote: false });
  });

  it("refuses an empty, wrong or zero price", () => {
    for (const bad of ["", "abc", "0", "-5"]) expect(() => cleanNegotiationInput({ offered: bad })).toThrow(/price/);
  });

  it("works out what the negotiation saved, from the price before the first round to the latest offer", () => {
    expect(negotiationResult([])).toBeNull();
    const rounds = [{ roundNo: 2, wasPaise: 90_000, offeredPaise: 85_000 }, { roundNo: 1, wasPaise: 100_000, offeredPaise: 90_000 }];
    expect(negotiationResult(rounds)).toEqual({ firstPaise: 100_000, latestPaise: 85_000, savedPaise: 15_000, savedPct: "15.0%" });
  });

  it("shows a negative saving when the vendor went up", () => {
    expect(negotiationResult([{ roundNo: 1, wasPaise: 100_000, offeredPaise: 110_000 }])).toMatchObject({ savedPaise: -10_000, savedPct: "-10.0%" });
  });
});
