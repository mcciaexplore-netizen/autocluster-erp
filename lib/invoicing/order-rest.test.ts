/** Issue #124: however an order is billed in parts, its invoices come to the order to the paisa, also when the order's saved amounts are the old ones. */
import { describe, expect, it } from "vitest";
import { calcDocument, type CalcTotals, type TaxMode } from "./calc";
import { takeRest, type Rest } from "./order-rest";
import type { Rounding } from "./settings";

type L = { key: string; qty: number; unitPricePaise: number; discountPct: number; gstPct: number };
const KEYS = ["subtotalPaise", "discountPaise", "cgstPaise", "sgstPaise", "igstPaise", "grandPaise"] as const;
const amounts = (t: CalcTotals): Rest["amounts"] => Object.fromEntries(KEYS.map((k) => [k, t[k]])) as Rest["amounts"];
const restOf = (order: L[], saved: Rest["amounts"], mode: TaxMode): Rest => ({ mode, lines: Object.fromEntries(order.map((l) => [l.key, { left: l.qty, unitPricePaise: l.unitPricePaise, discountPct: l.discountPct, gstPct: l.gstPct }])), amounts: { ...saved }, billed: { exactPaise: 0, grandPaise: 0 } });
/** Bills one part and takes it off what is left. */
function bill(rest: Rest, part: L[], rounding: Rounding = "NONE"): CalcTotals {
  const t = takeRest(calcDocument(part, rest.mode, rounding), part, rest.mode, rest, rounding);
  rest.billed!.exactPaise += t.exactPaise; rest.billed!.grandPaise += t.grandPaise;
  for (const l of part) rest.lines[l.key].left = Math.round((rest.lines[l.key].left - l.qty) * 1000) / 1000;
  for (const k of KEYS) rest.amounts[k] -= t[k];
  return t;
}
const line = (key: string, unitPricePaise: number, qty = 1, discountPct = 0, gstPct = 18): L => ({ key, qty, unitPricePaise, discountPct, gstPct });
const addsUp = (t: CalcTotals) => {
  const sum = (f: (l: CalcTotals["lines"][number]) => number) => t.lines.reduce((a, l) => a + f(l), 0);
  expect([sum((l) => l.grossPaise), sum((l) => l.discountPaise), sum((l) => l.taxablePaise), sum((l) => l.cgstPaise), sum((l) => l.sgstPaise), sum((l) => l.igstPaise), sum((l) => l.totalPaise)]).toEqual([t.subtotalPaise, t.discountPaise, t.taxablePaise, t.cgstPaise, t.sgstPaise, t.igstPaise, t.exactPaise]);
  expect(t.exactPaise + t.roundOffPaise).toBe(t.grandPaise);
};

describe("what is left of an order", () => {
  it("two lines of 100.06 billed one by one: 118.08 and 118.06 make the order's 236.14", () => {
    const order = [line("a", 10_006), line("b", 10_006)];
    const rest = restOf(order, amounts(calcDocument(order, "CGST_SGST", "NONE")), "CGST_SGST");
    expect(rest.amounts.grandPaise).toBe(23_614);
    expect(bill(rest, [order[0]]).grandPaise).toBe(11_808);
    const last = bill(rest, [order[1]]);
    expect(last).toMatchObject({ grandPaise: 11_806, cgstPaise: 900, sgstPaise: 900, roundOffPaise: 0 });
    addsUp(last);
  });

  it("an order saved at 236.10 before the change is billed at 236.10, whole or in parts", () => {
    const order = [line("a", 10_005), line("b", 10_005)];
    const old = { subtotalPaise: 20_010, discountPaise: 0, cgstPaise: 1_800, sgstPaise: 1_800, igstPaise: 0, grandPaise: 23_610 };
    const whole = bill(restOf(order, old, "CGST_SGST"), order);
    expect(whole).toMatchObject({ taxablePaise: 20_010, cgstPaise: 1_800, sgstPaise: 1_800, grandPaise: 23_610, roundOffPaise: 0 });
    addsUp(whole);
    const rest = restOf(order, old, "CGST_SGST");
    expect(bill(rest, [order[0]]).grandPaise + bill(rest, [order[1]]).grandPaise).toBe(23_610);
  });

  it("a changed price, discount, tax rate, quantity or place of supply, an added line, or a part that does not finish the order is worked out as usual", () => {
    const order = [line("a", 10_005), line("b", 10_005)];
    const rest = restOf(order, { subtotalPaise: 20_010, discountPaise: 0, cgstPaise: 1_800, sgstPaise: 1_800, igstPaise: 0, grandPaise: 23_610 }, "CGST_SGST");
    for (const lines of [[line("a", 10_004), order[1]], [line("a", 10_005, 1, 5), order[1]], [line("a", 10_005, 1, 0, 12), order[1]], [line("a", 10_005, 0.5), order[1]], [line("a", 10_005, 2), order[1]], [...order, line("#2", 500)], [order[0]]]) {
      const own = calcDocument(lines, "CGST_SGST", "NONE");
      expect(takeRest(own, lines, "CGST_SGST", rest, "NONE")).toBe(own);
    }
    const igst = calcDocument(order, "IGST", "NONE");
    expect(takeRest(igst, order, "IGST", rest, "NONE")).toBe(igst);
    expect(takeRest(igst, order, "IGST", null, "NONE")).toBe(igst);
  });

  it("rounding to whole rupees: ten parts of 118.43 each stay within a rupee of their value and make the order's 1184.00", () => {
    const order = [line("a", 10_036, 10)];
    const saved = calcDocument(order, "CGST_SGST", "NEAREST");
    const rest = restOf(order, amounts(saved), "CGST_SGST");
    const parts = Array.from({ length: 10 }, () => bill(rest, [{ ...order[0], qty: 1 }], "NEAREST"));
    for (const t of parts) {
      addsUp(t);
      expect([11_800, 11_900]).toContain(t.grandPaise); // whole rupees, never 123.00
    }
    expect(parts.reduce((a, t) => a + t.grandPaise, 0)).toBe(saved.grandPaise);
  });

  it("rounding up: the last part is not eaten by the earlier ones, and no part goes past the order", () => {
    const order = [line("a", 10_005, 3), line("b", 5_000)];
    const saved = calcDocument(order, "CGST_SGST", "UP");
    const rest = restOf(order, amounts(saved), "CGST_SGST");
    const got = [[{ ...order[0], qty: 1 }], [{ ...order[0], qty: 1 }], [{ ...order[0], qty: 1 }], [order[1]]].map((p) => bill(rest, p, "UP"));
    for (const t of got) expect(Math.abs(t.roundOffPaise)).toBeLessThanOrEqual(100);
    expect(got.at(-1)!.grandPaise).toBeGreaterThanOrEqual(5_800);
    expect(got.reduce((a, t) => a + t.grandPaise, 0)).toBe(saved.grandPaise);
  });

  it("a part at a changed price, or after invoices rounded in another way, is rounded by itself", () => {
    const order = [line("a", 10_036, 10)];
    const rest = restOf(order, amounts(calcDocument(order, "CGST_SGST", "NEAREST")), "CGST_SGST");
    rest.billed = { exactPaise: 11_843, grandPaise: 12_300 };
    for (const l of [{ ...order[0], qty: 1 }, { ...order[0], qty: 1, unitPricePaise: 10_000 }]) {
      const own = calcDocument([l], "CGST_SGST", "NEAREST");
      expect(takeRest(own, [l], "CGST_SGST", rest, "NEAREST")).toBe(own);
    }
  });

  it("4,000 made-up orders in random parts: the invoices are the order to the paisa, no part is ever above what is left, CGST and SGST stay equal", () => {
    let seed = 124;
    const rnd = (n: number) => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) >>> 8) % n;
    let widest = 0;
    for (let k = 0; k < 4_000; k++) {
      const mode: TaxMode = rnd(4) ? "CGST_SGST" : "IGST";
      const rounding = (["NONE", "NONE", "NEAREST", "UP", "DOWN"] as const)[rnd(5)];
      const off = [0, 0, 5, 10, 12.5][rnd(5)];
      const order = Array.from({ length: 1 + rnd(6) }, (_, i) => line(`l${i}`, 5_000 + rnd(500_000), [1, 2, 5, 7.5, 10][rnd(5)], off, rnd(8) ? 18 : 5));
      const saved = calcDocument(order, mode, rounding);
      const rest = restOf(order, amounts(saved), mode);
      const got = { grand: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      for (let guard = 0; guard < 60 && Object.values(rest.lines).some((r) => r.left > 0); guard++) {
        const open = order.filter((l) => rest.lines[l.key].left > 0);
        const picked = open.filter(() => rnd(2));
        const part = (picked.length ? picked : open).map((l) => ({ ...l, qty: rnd(3) ? rest.lines[l.key].left : Math.min(rest.lines[l.key].left, 0.5 + rnd(4)) }));
        const room = rest.amounts.grandPaise;
        const t = bill(rest, part, rounding);
        expect(t.grandPaise, `order ${k}`).toBeLessThanOrEqual(room);
        addsUp(t);
        expect(Math.abs(t.roundOffPaise), `order ${k}: the round off`).toBeLessThanOrEqual(rounding === "NONE" ? 0 : 100);
        expect(t.cgstPaise).toBe(t.sgstPaise);
        widest = Math.max(widest, Math.abs(t.cgstPaise - part.map((l) => l.gstPct).filter((x, i, a) => a.indexOf(x) === i).reduce((a, g) => a + Math.round((t.lines.reduce((s, l, i) => s + (part[i].gstPct === g ? l.taxablePaise : 0), 0) * g) / 200), 0)) * (mode === "IGST" ? 0 : 1));
        got.grand += t.grandPaise; got.taxable += t.taxablePaise; got.cgst += t.cgstPaise; got.sgst += t.sgstPaise; got.igst += t.igstPaise;
      }
      expect(got, `order ${k}`).toEqual({ grand: saved.grandPaise, taxable: saved.taxablePaise, cgst: saved.cgstPaise, sgst: saved.sgstPaise, igst: saved.igstPaise });
    }
    expect(widest).toBeLessThanOrEqual(5); // the last invoice's CGST is never more than a few paise from 9% of its own value
  });
});
