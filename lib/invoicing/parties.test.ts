import { describe, expect, it } from "vitest";
import { buyerGate, cleanParty, partyFromCompany, partyProblem, stateOfParty } from "./parties";
import { emptyParty, type InvoiceParty } from "./types";

// Made-up values: the GST number below is a valid shape only (not anyone's real number).
const GOOD_GSTIN = "27AAAAA0000A1Z5";
const base = (over: Partial<InvoiceParty> = {}): InvoiceParty => ({ ...emptyParty(), name: "Demo Castings Pvt Ltd", addressLines: ["Plot 1", "Demo Estate"], city: "Pune", pincode: "411001", stateCode: "27", stateName: "Maharashtra", ...over });

describe("a party from a company", () => {
  it("copies the company and finds the state name from the code", () => {
    const p = partyFromCompany({ name: " Demo Castings ", addressLine1: "Plot 1", addressLine2: null, city: "Pune", stateCode: "27", pincode: "411001", gstRegistered: true, gstin: GOOD_GSTIN.toLowerCase(), pan: "aaaaa0000a" });
    expect(p).toMatchObject({ name: "Demo Castings", addressLines: ["Plot 1"], stateName: "Maharashtra", gstin: GOOD_GSTIN, pan: "AAAAA0000A", gstRegistered: true });
  });

  it("takes the state from the GST number when the company has no state", () => {
    const p = partyFromCompany({ name: "X", addressLine1: null, addressLine2: null, city: null, stateCode: null, pincode: null, gstRegistered: null, gstin: "29AAAAA0000A1Z5", pan: null });
    expect(p.stateCode).toBe("29");
    expect(p.stateName).toBe("Karnataka");
  });
});

describe("cleaning and checking a party", () => {
  it("trims, upper-cases numbers, drops empty address lines and sets the state name", () => {
    const p = cleanParty(base({ name: "  Demo  ", addressLines: [" a ", "", "  "], gstin: " 27aaaaa0000a1z5 ", pan: " aaaaa0000a ", stateCode: "29" }));
    expect(p).toMatchObject({ name: "Demo", addressLines: ["a"], gstin: GOOD_GSTIN, pan: "AAAAA0000A", stateName: "Karnataka" });
  });

  it("explains each problem in plain words", () => {
    expect(partyProblem(base({ name: "" }), "Bill to")).toMatch(/company name/);
    expect(partyProblem(base({ gstin: "BAD" }), "Ship to")).toMatch(/^Ship to: the GST number/);
    expect(partyProblem(base({ pan: "BAD" }), "Bill to")).toMatch(/PAN/);
    expect(partyProblem(base({ pincode: "12" }), "Bill to")).toMatch(/pincode/);
    expect(partyProblem(base({ stateCode: "99" }), "Bill to")).toMatch(/state/);
    expect(partyProblem(base({ addressLines: ["1", "2", "3", "4", "5"] }), "Bill to")).toMatch(/4 lines/);
    expect(partyProblem(base({ addressLines: ["x".repeat(201)] }), "Bill to")).toMatch(/200 letters/);
    expect(partyProblem(base({ name: "x".repeat(201) }), "Bill to")).toMatch(/200 letters/);
    expect(partyProblem(base({ gstin: GOOD_GSTIN, pan: "AAAAA0000A" }), "Bill to")).toBeNull();
  });
});

describe("can an invoice be raised to this buyer?", () => {
  it("a valid GST number: yes, a registered buyer", () => {
    expect(buyerGate(base({ gstin: GOOD_GSTIN, gstRegistered: true }))).toEqual({ ok: true, unregistered: false });
    expect(buyerGate(base({ gstin: GOOD_GSTIN, gstRegistered: null }))).toEqual({ ok: true, unregistered: false });
  });

  it("registered but no GST number: no, with a notice that names the fix", () => {
    const g = buyerGate(base({ gstRegistered: true }));
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.message).toMatch(/registered for GST but its GST number is not filled in/);
  });

  it("not known whether registered, and no GST number: no", () => {
    const g = buyerGate(base({ gstRegistered: null }));
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.message).toMatch(/not known/);
  });

  it("not registered and no GST number: yes, as an unregistered buyer", () => {
    expect(buyerGate(base({ gstRegistered: false }))).toEqual({ ok: true, unregistered: true });
  });

  it("an unregistered buyer needs a state, because there is no GST number to take it from", () => {
    const g = buyerGate(base({ gstRegistered: false, stateCode: "", stateName: "" }));
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.message).toMatch(/needs the buyer's state/);
  });

  it("a rent bill (stateNotNeeded) is raised to an unregistered buyer without a state, and nothing else in the gate is relaxed", () => {
    const noState = base({ gstRegistered: false, stateCode: "", stateName: "" });
    expect(buyerGate(noState).ok).toBe(false); // an ordinary invoice: still refused
    expect(buyerGate(noState, { stateNotNeeded: false }).ok).toBe(false);
    expect(buyerGate(noState, { stateNotNeeded: true })).toEqual({ ok: true, unregistered: true });
    expect(buyerGate(base({ gstRegistered: true, stateCode: "" }), { stateNotNeeded: true }).ok).toBe(false); // registered, number missing
    expect(buyerGate(base({ gstRegistered: null, stateCode: "" }), { stateNotNeeded: true }).ok).toBe(false); // not known whether registered
    expect(buyerGate(base({ gstin: GOOD_GSTIN, gstRegistered: false }), { stateNotNeeded: true }).ok).toBe(false); // contradicts itself
    expect(buyerGate(base({ gstin: GOOD_GSTIN, gstRegistered: true }), { stateNotNeeded: true })).toEqual({ ok: true, unregistered: false });
  });

  it("a GST number that is wrong, or that contradicts 'not registered': no", () => {
    expect(buyerGate(base({ gstin: "BAD", gstRegistered: true })).ok).toBe(false);
    expect(buyerGate(base({ gstin: GOOD_GSTIN, gstRegistered: false })).ok).toBe(false);
  });
});

describe("the state of a party", () => {
  it("is its own code, else the code in its GST number", () => {
    expect(stateOfParty(base({ stateCode: "29" }))).toBe("29");
    expect(stateOfParty(base({ stateCode: "", gstin: GOOD_GSTIN }))).toBe("27");
    expect(stateOfParty(base({ stateCode: "", gstin: "" }))).toBe("");
  });
});
