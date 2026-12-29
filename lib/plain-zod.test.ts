import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseChallanIn, parseChallanOut, parseInward } from "@/lib/projects/material-schemas";
import { parseSheet } from "@/lib/quotes/sheet-schema";
import { parsePlain, plainMessage } from "./plain-zod";

const ID = "7d0f5b1e-3c1a-4f6e-9a77-0c2f4e5a6b01";
const ID2 = "7d0f5b1e-3c1a-4f6e-9a77-0c2f4e5a6b02";

const line = (over: Record<string, unknown> = {}) => ({ testDetails: "Salt spray test", facility: "Demo facility", ratePaise: 250_000, hours: 4, unitCode: null, samples: 2, ...over });
const sheet = (over: Record<string, unknown> = {}) => ({
  leadId: null,
  companyId: ID,
  contactId: null,
  deptCode: "ENV",
  subject: "Demo subject",
  quoteDate: "2026-12-22",
  validUntil: "2027-01-22",
  sacCode: "998346",
  leadTimeDays: 10,
  kindAttention: "Demo Person",
  contactDetails: "90001 00001",
  contactEmail: "demo@example.com",
  refEmailSubject: "",
  refEmailDate: null,
  lines: [line()],
  discountKinds: [],
  specialDiscountPct: null,
  paymentTermId: null,
  terms: "Demo terms",
  termsOverridden: false,
  ...over,
});

/** The message a person would see for a wrong input. */
const sheetSays = (over: Record<string, unknown>) => {
  try {
    parseSheet(sheet(over));
  } catch (e) {
    expect(e).toBeInstanceOf(z.ZodError);
    const issues = (e as z.ZodError).issues;
    expect(issues).toHaveLength(1); // runAction shows the first issue's message
    return issues[0].message;
  }
  throw new Error("expected the sheet to be refused");
};
const says = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as z.ZodError).issues[0].message;
  }
  throw new Error("expected the input to be refused");
};

const NO_DEVELOPER_WORDS = /expected|received|NaN|Too (big|small)|Invalid input|<=|>=|undefined/;

describe("quotation sheet: wrong inputs come back as plain sentences (Issue #104)", () => {
  it("hours of 1,000,000 says how many hours there can be, with the line", () => {
    expect(sheetSays({ lines: [line({ hours: 1_000_000 })] })).toBe("Line 1: Hours can be at most 100,000.");
    expect(sheetSays({ lines: [line(), line({ hours: 100_001 })] })).toBe("Line 2: Hours can be at most 100,000.");
  });

  it("a special discount over 100% says so", () => {
    expect(sheetSays({ specialDiscountPct: 150 })).toBe("A discount cannot be more than 100%.");
    expect(sheetSays({ specialDiscountPct: -5 })).toBe("A discount cannot be less than 0%.");
  });

  it("hours, samples and rates typed as something that is not a number ask for a number", () => {
    expect(sheetSays({ lines: [line({ hours: Number.NaN })] })).toBe("Line 1: Please enter hours as a number.");
    expect(sheetSays({ lines: [line(), line({ samples: Number.NaN })] })).toBe("Line 2: Please enter the number of samples as a number.");
    expect(sheetSays({ lines: [line({ ratePaise: Number.NaN })] })).toBe("Line 1: Please enter the rate as a number.");
    expect(sheetSays({ lines: [line({ hours: "abc" })] })).toBe("Line 1: Please enter hours as a number.");
  });

  it("an amount that is too big or negative, a long text and a part of a rupee are explained", () => {
    expect(sheetSays({ lines: [line({ ratePaise: 2_000_000_000 })] })).toBe("Line 1: The rate can be at most ₹1,00,00,000.");
    expect(sheetSays({ lines: [line({ ratePaise: -1 })] })).toBe("Line 1: The rate cannot be negative.");
    expect(sheetSays({ lines: [line({ hours: -1 })] })).toBe("Line 1: Hours cannot be negative.");
    expect(sheetSays({ lines: [line({ testDetails: "x".repeat(601) })] })).toBe("Line 1: The test details can be at most 600 characters.");
    expect(sheetSays({ leadTimeDays: 1001 })).toBe("The lead time (days) can be at most 1,000.");
    expect(sheetSays({ leadTimeDays: 2.5 })).toBe("Please enter the lead time (days) as a whole number.");
    expect(sheetSays({ lines: [line({ ratePaise: 10.5 })] })).toBe("Line 1: Please enter the rate as a whole number.");
  });

  it("a message the schema wrote on purpose stays as it was written", () => {
    expect(sheetSays({ lines: [] })).toBe("Please add at least one line.");
    expect(sheetSays({ deptCode: "" })).toBe("Please choose the department.");
    expect(sheetSays({ quoteDate: "22/12/2026" })).toBe("Please choose a date.");
  });

  it("no wrong input shows a developer's words", () => {
    const wrong = [
      { lines: [line({ hours: 1_000_000 })] },
      { specialDiscountPct: 150 },
      { lines: [line({ hours: Number.NaN })] },
      { lines: [line({ ratePaise: "x" })] },
      { lines: "none" },
      { companyId: 5 },
      { subject: "x".repeat(301) },
      { termsOverridden: "yes" },
      { terms: undefined },
    ];
    for (const w of wrong) expect(sheetSays(w), JSON.stringify(w).slice(0, 60)).not.toMatch(NO_DEVELOPER_WORDS);
  });

  it("a good sheet is returned as it was given", () => {
    expect(parseSheet(sheet())).toEqual(sheet());
    expect(parseSheet(sheet({ specialDiscountPct: 100, lines: [line({ hours: 100_000 })] })).specialDiscountPct).toBe(100);
  });
});

describe("material in and challans: wrong quantities come back as plain sentences (Issue #104)", () => {
  const item = (over: Record<string, unknown> = {}) => ({ description: "Demo sample", quantity: 3, unit: "nos", ...over });
  const challanOut = (items: unknown[]) => ({ projectId: ID, vendorId: ID2, challanDate: "2026-12-22", purpose: "Demo", expectedReturnOn: null, note: "", items });
  const inward = (items: unknown[]) => ({ projectId: ID, receivedOn: "2026-12-22", receivedBy: null, note: "", items });

  it("a challan out item quantity of abc asks for a number, with the item", () => {
    expect(says(() => parseChallanOut(challanOut([item({ quantity: Number.NaN })])))).toBe("Item 1: Please enter the quantity as a number.");
    expect(says(() => parseChallanOut(challanOut([item(), item({ quantity: "abc" })])))).toBe("Item 2: Please enter the quantity as a number.");
  });

  it("the same for material in and a challan coming back", () => {
    expect(says(() => parseInward(inward([item({ returnable: false, quantity: Number.NaN })])))).toBe("Item 1: Please enter the quantity as a number.");
    expect(says(() => parseChallanIn({ outChallanId: ID, challanDate: "2026-12-22", note: "", items: [{ outItemId: ID2, quantity: Number.NaN }] }))).toBe("Item 1: Please enter the quantity as a number.");
  });

  it("long texts and too many items are explained, and a good challan goes through", () => {
    expect(says(() => parseChallanOut(challanOut([item({ description: "x".repeat(301) })])))).toBe("Item 1: The description can be at most 300 characters.");
    expect(says(() => parseChallanOut(challanOut(Array.from({ length: 101 }, () => item()))))).toBe("The items can have at most 100 entries.");
    expect(parseChallanOut(challanOut([item()])).items).toHaveLength(1);
    for (const m of [
      says(() => parseChallanOut(challanOut([item({ quantity: Number.NaN })]))),
      says(() => parseChallanOut(challanOut([item({ unit: "x".repeat(21) })]))),
    ]) expect(m).not.toMatch(NO_DEVELOPER_WORDS);
  });
});

describe("plainMessage", () => {
  it("falls back to a short sentence for a field it has no name for", () => {
    const schema = z.object({ pieces: z.number().max(5) });
    const r = schema.safeParse({ pieces: 9 });
    expect(r.success).toBe(false);
    if (!r.success) expect(plainMessage(r.error, { fields: {} })).toBe("This can be at most 5.");
    expect(() => parsePlain(schema, { pieces: 1 }, { fields: {} })).not.toThrow();
  });
});
