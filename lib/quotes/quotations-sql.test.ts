/**
 * db/manual/2026-12-quotations-module.sql and 2026-12-quotations-permissions.sql (Module 4): the first only ADDS (ACDRI's rule:
 * database changes add things) and is safe to run twice; the second only grants the new permissions to the roles that start with
 * them. Both are listed in ORDER.txt after the CRM files. The quotation, rate and form data is created by the app, never by these files.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const structureFile = "db/manual/2026-12-quotations-module.sql";
const grantsFile = "db/manual/2026-12-quotations-permissions.sql";
const structure = readFileSync(structureFile, "utf8");
const grants = readFileSync(grantsFile, "utf8");
const codeOf = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");
const code = codeOf(structure);
const grantCode = codeOf(grants);
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-quotations-module.sql (the structure)", () => {
  it("is listed in ORDER.txt, once, after the CRM files", () => {
    expect(order.filter((f) => f === "2026-12-quotations-module.sql")).toHaveLength(1);
    for (const earlier of ["2026-12-foundation.sql", "2026-12-crm-module.sql", "2026-12-crm-customer-list.sql"]) {
      expect(order.indexOf("2026-12-quotations-module.sql"), earlier).toBeGreaterThan(order.indexOf(earlier));
    }
  });

  it("only adds: no DROP, DELETE, TRUNCATE, UPDATE or INSERT, no changing or renaming a column", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /\bINSERT\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
  });

  it("is safe to run twice: every table, column and index says IF NOT EXISTS", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBeGreaterThan(10);
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/ADD COLUMN /g)).toBeGreaterThan(20);
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    // A constraint has no IF NOT EXISTS: any that is added must be guarded.
    expect(count(/ADD CONSTRAINT /g)).toBe(count(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint/g));
  });

  it("starts with a comment saying what it is, and wraps its changes in one transaction", () => {
    expect(structure.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("makes room for each thing Module 4 stores", () => {
    for (const t of ["flow_requests", "flow_steps", "quote_facilities", "quote_dept_settings", "quote_discount_kinds", "quote_signoffs", "quote_revisions", "quote_negotiations", "quote_rates", "quote_rate_contracts", "company_issues", "trf_forms", "trf_outbox"]) {
      expect(code, t).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    }
    // The old quotation table is extended, not replaced: the layout column keeps every existing quotation as it was.
    expect(code).toMatch(/ALTER TABLE "quotations"/);
    expect(code).toContain('"layout"');
    expect(code).toContain('"crm_company_id"'); // the customer a draft shadow customer stands in for
  });

  it("adds the two running-number choices to Settings, empty (nothing is chosen for ACDRI), and no default value", () => {
    for (const c of ["quote_counter_scope", "quote_counter_reset"]) {
      expect(code, c).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS "${c}" text\\s*(,|;)`));
      expect(code, c).not.toMatch(new RegExp(`"${c}"[^,;]*DEFAULT`));
    }
  });

  it("holds no person, password, key or company name of its own", () => {
    expect(code).not.toMatch(/@[a-z0-9-]+\.(com|in|org)/i);
    expect(code).not.toMatch(/password|secret|api[_-]?key|token\s*=/i);
  });
});

describe("db/manual/2026-12-quotations-permissions.sql (the grants)", () => {
  it("is listed in ORDER.txt, once, right after the structure file", () => {
    expect(order.filter((f) => f === "2026-12-quotations-permissions.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-quotations-permissions.sql")).toBeGreaterThan(order.indexOf("2026-12-quotations-module.sql"));
  });

  it("only adds role permissions, and a pair already there is left alone (safe to run twice)", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+TABLE/i, /CREATE\s+TABLE/i]) expect(grantCode).not.toMatch(bad);
    const inserts = grantCode.match(/INSERT INTO "role_permissions"/g)?.length ?? 0;
    expect(inserts).toBe(3);
    expect(grantCode.match(/ON CONFLICT DO NOTHING/g)?.length).toBe(inserts);
    expect(grantCode).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("gives org.requests to every role, quotes.rates to Admin, Manager and Levels 2 and 4, quotes.trf to Admin, Manager, Sales and Levels 1 and 2", () => {
    const part = (perm: string) => grantCode.split("INSERT INTO").find((p) => p.includes(`'${perm}'`)) ?? "";
    expect(part("org.requests")).not.toMatch(/WHERE/);
    expect(part("quotes.rates")).toMatch(/r\.name IN \('Admin', 'Manager'\) OR r\.authority_level IN \(2, 4\)/);
    expect(part("quotes.trf")).toMatch(/r\.name IN \('Admin', 'Manager', 'Sales'\) OR r\.authority_level IN \(1, 2\)/);
  });

  it("matches the default roles in the app (permissions.ts and the authority levels), so a new install and an updated one agree", async () => {
    const { DEFAULT_ROLES } = await import("@/lib/auth/permissions");
    const holders = (perm: string) => DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name);
    expect(holders("quotes.rates")).toEqual(expect.arrayContaining(["Admin", "Manager", "Level 2: Quotation", "Level 4: HOD"]));
    expect(holders("quotes.rates")).toHaveLength(4);
    expect(holders("quotes.trf")).toEqual(expect.arrayContaining(["Admin", "Manager", "Sales", "Level 1: Customer Support", "Level 2: Quotation"]));
    expect(holders("quotes.trf")).toHaveLength(5);
    expect(holders("org.requests")).toHaveLength(DEFAULT_ROLES.length);
  });
});
