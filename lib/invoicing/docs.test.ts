import { describe, expect, it } from "vitest";
import { checkParties, cleanTexts, creditDaysProblem, DOC_LIMIT, docDateProblem, isIsoDay, normalizeLines, parsePct, parseQty, parseRupees, purchaseOrderProblem, textsProblem, type RawLine } from "./docs";
import { checkEinvoice, dateToIst, EINVOICE_MODES, einvoiceProviderFor, istToDate, isEinvoiceMode, MANUAL_EINVOICE } from "./einvoice";
import { emptyParty } from "./types";

const line = (over: Partial<RawLine> = {}): RawLine => ({ description: "Tensile test", hsnSac: "998346", uom: "Hours", qty: "2.5", unitPrice: "1,000.50", discountPct: "10", gstPct: "18", ...over });
const IRN = "a".repeat(32) + "0123456789abcdef".repeat(2);

describe("numbers typed on a form", () => {
  it("quantity: above zero, up to 3 decimals, written with 3", () => {
    expect(parseQty("2.5")).toBe("2.500");
    expect(parseQty("1,200")).toBe("1200.000");
    expect(parseQty("0")).toBeNull();
    expect(parseQty("-1")).toBeNull();
    expect(parseQty("1.2345")).toBeNull();
    expect(parseQty("abc")).toBeNull();
    expect(parseQty("")).toBeNull();
    expect(parseQty("10000000")).toBeNull();
  });

  it("rate: zero or more, up to 2 decimals, in paise", () => {
    expect(parseRupees("1,000.50")).toBe(100050);
    expect(parseRupees("₹ 5")).toBe(500);
    expect(parseRupees("0")).toBe(0);
    expect(parseRupees("1.234")).toBeNull();
    expect(parseRupees("-3")).toBeNull();
    expect(parseRupees("1000000000")).toBeNull();
  });

  it("percentage: 0 to 100", () => {
    expect(parsePct("18")).toBe(18);
    expect(parsePct("2.5%")).toBe(2.5);
    expect(parsePct("101")).toBeNull();
    expect(parsePct("1.234")).toBeNull();
    expect(parsePct("")).toBeNull();
  });

  it("dates", () => {
    expect(isIsoDay("2026-12-20")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("20-12-2026")).toBe(false);
    expect(docDateProblem("2026-12-21", "2026-12-20", "invoice")).toMatch(/future/);
    expect(docDateProblem("2026-12-20", "2026-12-20", "invoice")).toBeNull();
    expect(docDateProblem("nope", "2026-12-20", "invoice")).toMatch(/valid/);
  });
});

describe("lines", () => {
  const opts = { withDueOn: true, defaultDueOn: "2026-12-20" };

  it("cleans a good line and gives the due date of the order when none is chosen", () => {
    const r = normalizeLines([line({ hsnSac: " 99 83 46 ", dueOn: "" })], opts);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.lines[0]).toEqual({ salesOrderLineId: null, description: "Tensile test", hsnSac: "998346", uom: "Hours", qty: "2.500", unitPricePaise: 100050, discountPct: 10, gstPct: 18, dueOn: "2026-12-20" });
  });

  it("keeps a due date chosen per line, and has none on an invoice", () => {
    const a = normalizeLines([line({ dueOn: "2027-01-05" })], opts);
    expect(a.ok && a.lines[0].dueOn).toBe("2027-01-05");
    const b = normalizeLines([line()], { withDueOn: false, defaultDueOn: "" });
    expect(b.ok && b.lines[0].dueOn).toBeNull();
  });

  it("an empty discount box is 0 percent; the GST rate must be chosen", () => {
    const a = normalizeLines([line({ discountPct: "" })], opts);
    expect(a.ok && a.lines[0].discountPct).toBe(0);
    const b = normalizeLines([line({ gstPct: "" })], opts);
    expect(b).toEqual({ ok: false, message: "Line 1: please choose the GST rate (0 to 100 percent)." });
  });

  it("names the line and the box that is wrong", () => {
    const msg = (l: RawLine[]) => {
      const r = normalizeLines(l, opts);
      return r.ok ? "" : r.message;
    };
    expect(msg([])).toBe("Please add at least one line.");
    expect(msg([line(), line({ description: " " })])).toMatch(/^Line 2: please write what is being billed/);
    expect(msg([line({ description: "x".repeat(DOC_LIMIT.description + 1) })])).toMatch(/up to 500 letters/);
    expect(msg([line({ hsnSac: "99-83" })])).toMatch(/HSN \/ SAC/);
    expect(msg([line({ uom: "x".repeat(21) })])).toMatch(/unit/);
    expect(msg([line({ qty: "0" })])).toMatch(/quantity/);
    expect(msg([line({ unitPrice: "abc" })])).toMatch(/rate/);
    expect(msg([line({ discountPct: "150" })])).toMatch(/discount/);
    expect(msg([line({ dueOn: "2026-13-01" })])).toMatch(/due date/);
    expect(msg(Array.from({ length: DOC_LIMIT.lines + 1 }, () => line()))).toMatch(/up to 60 lines/);
  });
});

describe("header texts, parties, purchase order, credit days", () => {
  it("limits every text and cleans blanks", () => {
    expect(textsProblem(cleanTexts({ kindAttention: "  Someone " }))).toBeNull();
    expect(cleanTexts({ kindAttention: "  Someone " }).kindAttention).toBe("Someone");
    expect(textsProblem(cleanTexts({ paymentTerms: "x".repeat(501) }))).toMatch(/Payment terms can have up to 500/);
    expect(textsProblem(cleanTexts({ narration: "x".repeat(301) }))).toMatch(/Narration/);
    expect(textsProblem(cleanTexts({ buyerRef: "x".repeat(121) }))).toMatch(/Buyer's reference/);
  });

  it("needs the place of supply, from the list of states", () => {
    const ok = { ...emptyParty(), name: "Demo Co", stateCode: "27" };
    expect(checkParties({ billTo: ok, shipTo: ok, placeOfSupplyCode: "" })).toMatchObject({ ok: false });
    expect(checkParties({ billTo: ok, shipTo: ok, placeOfSupplyCode: "MH" })).toMatchObject({ ok: false });
    expect(checkParties({ billTo: ok, shipTo: ok, placeOfSupplyCode: "27" })).toMatchObject({ ok: true, placeOfSupplyCode: "27" });
    expect(checkParties({ billTo: { ...ok, name: "" }, shipTo: ok, placeOfSupplyCode: "27" })).toMatchObject({ ok: false });
  });

  it("a PO is complete only with its number, date and amount; a half-filled one is reported", () => {
    expect(purchaseOrderProblem({ number: "", date: null, amount: "" })).toEqual({ problem: null, amountPaise: null, complete: false });
    expect(purchaseOrderProblem({ number: "PO-1", date: "2026-12-01", amount: "5,000" })).toEqual({ problem: null, amountPaise: 500000, complete: true });
    expect(purchaseOrderProblem({ number: "PO-1", date: null, amount: "" })).toMatchObject({ problem: null, complete: false });
    expect(purchaseOrderProblem({ number: "PO-1", date: "2026-02-31", amount: "" }).problem).toMatch(/PO date/);
    expect(purchaseOrderProblem({ number: "PO-1", date: "2026-12-01", amount: "1.234" }).problem).toMatch(/PO amount/);
    expect(purchaseOrderProblem({ number: "x".repeat(61), date: null, amount: "" }).problem).toMatch(/up to 60/);
  });

  it("credit days are 0 to 365", () => {
    expect(creditDaysProblem(0)).toBeNull();
    expect(creditDaysProblem(365)).toBeNull();
    expect(creditDaysProblem(366)).toMatch(/0 to 365/);
    expect(creditDaysProblem(-1)).toMatch(/0 to 365/);
    expect(creditDaysProblem(1.5)).toMatch(/whole number/);
  });
});

describe("e-invoice details", () => {
  const empty = { irn: "", ackNo: "", ackAt: "", signedQr: "", ewayNo: "", ewayAt: "", transportMode: "" };

  it("India time to a moment and back", () => {
    const d = istToDate("2026-12-20T14:05");
    expect(d?.toISOString()).toBe("2026-12-20T08:35:00.000Z");
    expect(dateToIst(d)).toBe("2026-12-20T14:05");
    expect(istToDate("2026-02-30T10:00")).toBeNull();
    expect(istToDate("2026-12-20T25:00")).toBeNull();
    expect(istToDate("2026-12-20 14:05")).toBeNull();
    expect(dateToIst(null)).toBe("");
  });

  it("the e-invoice step sits behind one interface: 'manual' is the only mode, and an unknown mode never reaches an outside call", () => {
    expect(EINVOICE_MODES).toEqual(["manual"]);
    expect(isEinvoiceMode("manual")).toBe(true);
    expect(isEinvoiceMode("toString")).toBe(false);
    expect(isEinvoiceMode("")).toBe(false);
    expect(einvoiceProviderFor("manual")).toBe(MANUAL_EINVOICE);
    expect(einvoiceProviderFor("something-else")).toBe(MANUAL_EINVOICE);
    expect(einvoiceProviderFor(null)).toBe(MANUAL_EINVOICE);
    expect(MANUAL_EINVOICE.typedByHand).toBe(true);
    expect(MANUAL_EINVOICE.prepare(empty)).toEqual(checkEinvoice(empty));
  });

  it("an empty form clears everything", () => {
    expect(checkEinvoice(empty)).toEqual({ ok: true, value: { irn: null, ackNo: null, ackAt: null, signedQr: null, ewayNo: null, ewayAt: null, transportMode: null } });
  });

  it("an IRN comes with its acknowledgement number and date; the IRN is kept in lower case", () => {
    const r = checkEinvoice({ ...empty, irn: ` ${IRN.toUpperCase()} `, ackNo: "112010000123456", ackAt: "2026-12-20T14:05", signedQr: "eyJhbGciOi.eyJzdWIi.c2ln", transportMode: "Road" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ irn: IRN, ackNo: "112010000123456", signedQr: "eyJhbGciOi.eyJzdWIi.c2ln", transportMode: "Road" });
  });

  it("explains what is missing or wrong", () => {
    const msg = (o: Partial<typeof empty>) => {
      const r = checkEinvoice({ ...empty, ...o });
      return r.ok ? "" : r.message;
    };
    expect(msg({ irn: "abc" })).toMatch(/64 letters and digits/);
    expect(msg({ irn: IRN })).toMatch(/acknowledgement number/);
    expect(msg({ irn: IRN, ackNo: "12" })).toMatch(/acknowledgement date/);
    expect(msg({ irn: IRN, ackNo: "12x", ackAt: "2026-12-20T14:05" })).toMatch(/digits only/);
    expect(msg({ irn: IRN, ackNo: "12", ackAt: "bad" })).toMatch(/valid acknowledgement/);
    expect(msg({ ackNo: "12" })).toMatch(/belong to an IRN/);
    expect(msg({ signedQr: "abc" })).toMatch(/belong to an IRN/);
    expect(msg({ irn: IRN, ackNo: "12", ackAt: "2026-12-20T14:05", signedQr: "has space\u00e9" })).toMatch(/not allowed/);
    expect(msg({ ewayNo: "123" })).toMatch(/12 digits/);
    expect(msg({ ewayNo: "123456789012" })).toMatch(/date and time of the e-way/);
    expect(msg({ ewayAt: "2026-12-20T14:05" })).toMatch(/e-way bill number/);
    expect(msg({ transportMode: "Camel" })).toMatch(/mode of transport/);
    expect(msg({ ewayNo: "123456789012", ewayAt: "2026-12-20T14:05", transportMode: "Rail" })).toBe("");
  });
});
