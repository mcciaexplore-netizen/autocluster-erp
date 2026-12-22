import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "2026-12-purchase-answers.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
// "ON DELETE CASCADE" on a foreign key is not a DELETE statement: leave those words out before looking for statements that remove or change rows.
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");

describe(`db/manual/${file}`, () => {
  it("is listed once in ORDER.txt, after Payment Desk (it points at pa_requests) and after the Purchase tables it extends", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-payment-desk.sql"));
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-purchase-permissions.sql"));
  });

  it("only adds: four new tables, one new column, never drops, deletes, updates or truncates, in one transaction", () => {
    expect(code).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
    expect(code.match(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)?.map((m) => m.replace(/.*"(\w+)"/, "$1")).sort()).toEqual(["pur_dept_margins", "pur_negotiations", "pur_payment_links", "pur_vendor_contracts"]);
    const alters = code.match(/ALTER TABLE "(\w+)" (ADD COLUMN|ADD CONSTRAINT)/g) ?? [];
    expect(alters.every((a) => a.startsWith('ALTER TABLE "pur_orders"'))).toBe(true);
    expect(code).toMatch(/ADD COLUMN IF NOT EXISTS "contract_id"/);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("can run twice: every create is IF NOT EXISTS and the one constraint is added only when it is missing", () => {
    for (const m of code.match(/CREATE (UNIQUE )?INDEX [^\n]*/g) ?? []) expect(m).toMatch(/IF NOT EXISTS/);
    for (const m of code.match(/CREATE TABLE [^\n]*/g) ?? []) expect(m).toMatch(/IF NOT EXISTS/);
    expect(code).toMatch(/duplicate_object/);
  });

  it("keeps a payment link to exactly one of an order or a receipt, and one link per advice and side", () => {
    expect(code).toMatch(/pur_payment_links_target_ck/);
    expect(code).toMatch(/pur_payment_links_order_uq/);
    expect(code).toMatch(/pur_payment_links_grn_uq/);
  });
});
