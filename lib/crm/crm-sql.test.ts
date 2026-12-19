/**
 * db/manual/2026-12-crm-module.sql (Module 3): it must only ADD (ACDRI's rule: database changes add things), be safe to run twice,
 * and be listed in ORDER.txt. The enquiry, company and project data it makes room for is created by the app, never by this file.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "db/manual/2026-12-crm-module.sql";
const sql = readFileSync(file, "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");

describe("db/manual/2026-12-crm-module.sql", () => {
  it("is listed in ORDER.txt, once, after the Foundation file", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === "2026-12-crm-module.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-crm-module.sql")).toBeGreaterThan(order.indexOf("2026-12-foundation.sql"));
  });

  it("only adds: no DROP, DELETE, TRUNCATE, UPDATE or INSERT, no changing or renaming a column", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /\bINSERT\b/i, /ALTER\s+COLUMN/i, /RENAME/i]) expect(code).not.toMatch(bad);
  });

  it("is safe to run twice: everything it creates says IF NOT EXISTS, and each foreign key is guarded", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    expect(count(/ADD VALUE /g)).toBe(count(/ADD VALUE IF NOT EXISTS /g));
    // A constraint has no IF NOT EXISTS, so each one is added only when it is not there yet.
    expect(count(/ADD CONSTRAINT /g)).toBeGreaterThan(0);
    expect(count(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint/g)).toBe(count(/ADD CONSTRAINT /g));
  });

  it("starts with a comment saying what it is, and wraps its changes in one transaction", () => {
    expect(sql.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    // ALTER TYPE ... ADD VALUE stays outside the transaction.
    expect(code.indexOf("ADD VALUE")).toBeLessThan(code.indexOf("BEGIN;"));
  });

  it("makes room for each thing Module 3 stores", () => {
    for (const t of ["crm_customer_types", "crm_customer_tags", "crm_payment_terms", "project_stages", "crm_companies", "crm_contacts", "crm_contact_phones", "crm_contact_emails", "crm_certificates", "crm_ndas", "crm_lead_items", "lead_customer_types", "crm_lead_emails"]) {
      expect(code, t).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    }
    for (const c of ["company_id", "contact_id", "senior_contact_id", "enquiry_date", "pending_details", "source_other_reason", "confirmation_kind", "is_outsourced", "project_stage_id"]) expect(code, c).toContain(`"${c}"`);
    expect(code).toContain("certificate_alert_days");
    expect(code).toContain("'CRM'");
  });

  it("holds no person, password or key", () => {
    for (const bad of ["password", "secret", "api_key", "team_members"]) expect(sql.toLowerCase()).not.toContain(bad);
  });

  it("is only run by hand: no package script or build step names it", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    for (const [name, cmd] of Object.entries(pkg.scripts)) expect(cmd, `package.json script "${name}"`).not.toContain("2026-12-crm-module");
  });
});
