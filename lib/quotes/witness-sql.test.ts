/**
 * db/manual/2026-12-quote-witness-charges.sql (Issue #112): it only ADDS (ACDRI's rule: database changes add things), is safe to run twice, starts the
 * percentage at 10 taken on the amount after discounts, and gives the new permission to the Admin role and nobody else. It is the last file in ORDER.txt
 * of the push that adds it, and it never changes a quotation that already exists.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";

const file = "db/manual/2026-12-quote-witness-charges.sql";
const sql = readFileSync(file, "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-quote-witness-charges.sql", () => {
  it("is listed in ORDER.txt, once", () => {
    expect(order.filter((f) => f === "2026-12-quote-witness-charges.sql")).toHaveLength(1);
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE, no changing or renaming a column, and no row of a quotation is touched", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
    // The only INSERT is the permission.
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
    expect(code).toMatch(/INSERT INTO "role_permissions"/);
  });

  it("is safe to run twice, and runs as one unit", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/ADD COLUMN /g)).toBe(5);
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(code).toMatch(/ON CONFLICT DO NOTHING/);
    expect(code.trim().startsWith("BEGIN;")).toBe(true);
    expect(code.trim().endsWith("COMMIT;")).toBe(true);
  });

  it("starts the setting at 10, on the amount after discounts; a quotation holds nothing until it is saved with the charge", () => {
    expect(code).toMatch(/"settings" ADD COLUMN IF NOT EXISTS "quote_witness_pct" numeric\(5, 2\) DEFAULT '10'/);
    expect(code).toMatch(/"quote_witness_base" text NOT NULL DEFAULT 'AFTER_DISCOUNT'/);
    expect(code).toMatch(/"quotations" ADD COLUMN IF NOT EXISTS "witness_pct" numeric\(5, 2\);/);
    expect(code).toMatch(/"quotations" ADD COLUMN IF NOT EXISTS "witness_charge" numeric\(14, 2\) NOT NULL DEFAULT 0;/);
  });

  it("gives quotes.witness to the Admin role only, which is also what a fresh install's default roles say", () => {
    expect(code).toMatch(/'quotes\.witness' FROM "roles" r WHERE r\.name = 'Admin'/);
    expect(code).not.toMatch(/authority_level/);
    const holders = DEFAULT_ROLES.filter((r) => r.permissions.includes("quotes.witness")).map((r) => r.name);
    expect(holders).toEqual(["Admin"]);
  });
});
