/** db/manual/2026-12-orders-amounts.sql (Pratham's list, item 7): it only adds orders.amounts to role_permissions. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("db/manual/2026-12-orders-amounts.sql", "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-orders-amounts.sql", () => {
  it("is listed in ORDER.txt once, after the foundation file that makes the level roles", () => {
    expect(order.filter((f) => f === "2026-12-orders-amounts.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-orders-amounts.sql")).toBeGreaterThan(order.indexOf("2026-12-foundation.sql"));
  });

  it("only inserts: no DELETE, UPDATE, DROP, TRUNCATE or ALTER, in one transaction", () => {
    for (const bad of [/\bDELETE\b/i, /\bUPDATE\b/i, /\bDROP\b/i, /\bTRUNCATE\b/i, /\bALTER\b/i, /\bCREATE\b/i]) expect(code).not.toMatch(bad);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
    expect(code).toContain("ON CONFLICT DO NOTHING");
  });

  it("copies from the sale-price right and leaves out the Store role and Level 8, and nothing else", () => {
    expect(code).toContain("'orders.amounts'");
    expect(code).toMatch(/rp\."permission" = 'money\.sale_prices'/);
    expect(code).toMatch(/r\."name" <> 'Store'/);
    expect(code).toMatch(/coalesce\(r\."authority_level", 0\) <> 8/);
  });
});
