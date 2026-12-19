/**
 * db/manual/2026-12-crm-customer-list.sql: gives the Admin role the new crm.customer_list permission in a database that already exists
 * (roles are database rows, so a new permission reaches no role by itself). It must only add and be safe to run twice.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("db/manual/2026-12-crm-customer-list.sql", "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe("db/manual/2026-12-crm-customer-list.sql", () => {
  it("is listed in ORDER.txt, once, after the CRM module file", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === "2026-12-crm-customer-list.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-crm-customer-list.sql")).toBeGreaterThan(order.indexOf("2026-12-crm-module.sql"));
  });
  it("only adds one permission for the Admin role, and leaves a pair that is already there alone", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s/i, /CREATE\s/i]) expect(code).not.toMatch(bad);
    expect(code).toContain("'crm.customer_list'");
    expect(code).toContain("r.name = 'Admin'");
    expect(code).toContain("ON CONFLICT DO NOTHING");
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
  });
  it("names no person, password or key, and no package script runs it", () => {
    for (const bad of ["password", "secret", "api_key", "@"]) expect(sql.toLowerCase()).not.toContain(bad);
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    for (const [name, cmd] of Object.entries(pkg.scripts)) expect(cmd, name).not.toContain("2026-12-crm-customer-list");
  });
});
