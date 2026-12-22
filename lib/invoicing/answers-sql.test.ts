import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "2026-12-invoicing-answers.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe(`db/manual/${file}`, () => {
  it("is listed once in ORDER.txt, after the two Invoicing files it follows", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-invoicing-permissions.sql"));
  });

  it("only adds, apart from one guarded UPDATE of approval row 5 that leaves an edited row alone", () => {
    expect(code).not.toMatch(/\b(DROP|DELETE|TRUNCATE)\b/i);
    expect(code).not.toMatch(/ALTER\s+COLUMN|RENAME/i);
    expect(code.match(/ADD COLUMN /g)?.length).toBe(code.match(/ADD COLUMN IF NOT EXISTS /g)?.length);
    const updates = code.match(/\bUPDATE\b[\s\S]*?;/g) ?? [];
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain(`"approval_rules"`);
    expect(updates[0]).toMatch(/WHERE "key" = 'invoice_or_order_cancel' AND "requested_by" = ARRAY\['level:4'\]::text\[\]/);
    expect(updates[0]).not.toMatch(/first_approvers|final_approvers/);
  });

  it("adds the two settings with the defaults the schema has, and runs inside one transaction", () => {
    expect(code).toContain(`"payment_receipts" boolean DEFAULT true NOT NULL`);
    expect(code).toContain(`"show_tax_summary" boolean DEFAULT false NOT NULL`);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });
});
