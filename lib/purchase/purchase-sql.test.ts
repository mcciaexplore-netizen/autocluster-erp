/**
 * db/manual/2026-12-purchase-module.sql and 2026-12-purchase-permissions.sql (Module 8, Purchase): the first only ADDS (ACDRI's rule:
 * database changes add things) and is safe to run twice; the second only grants the new permissions to the roles that start with them.
 * Both are listed in ORDER.txt after the Lab files. Vendors, requests, quotations, orders and receipts are made by the app, never by
 * these files; the only rows the structure file inserts are the settings row and the four number series.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";

const structure = readFileSync("db/manual/2026-12-purchase-module.sql", "utf8");
const grants = readFileSync("db/manual/2026-12-purchase-permissions.sql", "utf8");
const codeOf = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");
const code = codeOf(structure);
const grantCode = codeOf(grants);
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

const TABLES = [
  "pur_settings", "pur_number_series", "pur_counters", "pur_bands", "pur_vendor_profiles", "pur_vendor_services", "pur_requests", "pur_request_lines", "pur_request_files",
  "pur_quotes", "pur_pcs", "pur_orders", "pur_order_lines", "pur_order_versions", "pur_order_amendments", "pur_outbox", "pur_grns", "pur_grn_lines",
];

describe("db/manual/2026-12-purchase-module.sql (the structure)", () => {
  it("is listed in ORDER.txt, once, after the Lab files, and its grants come right after it", () => {
    expect(order.filter((f) => f === "2026-12-purchase-module.sql")).toHaveLength(1);
    for (const earlier of ["2026-12-foundation.sql", "2026-12-projects-module.sql", "2026-12-lab-module.sql", "2026-12-lab-permissions.sql"]) {
      expect(order.indexOf("2026-12-purchase-module.sql"), earlier).toBeGreaterThan(order.indexOf(earlier));
    }
    expect(order.indexOf("2026-12-purchase-permissions.sql")).toBe(order.indexOf("2026-12-purchase-module.sql") + 1);
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE, no changing or renaming a column", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
  });

  it("is safe to run twice: every table, column and index says IF NOT EXISTS, and every insert leaves a row that is already there alone", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBe(TABLES.length);
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    expect(count(/INSERT INTO /g)).toBe(2);
    expect(count(/ON CONFLICT[^;]*DO NOTHING/g)).toBe(count(/INSERT INTO /g));
  });

  it("starts with a comment saying what it is, and wraps its changes in one transaction", () => {
    expect(structure.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("makes room for each thing Module 8 stores, and changes an existing table only by one new empty column on inv_suppliers", () => {
    for (const t of TABLES) expect(code, t).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    expect(code.match(/ALTER TABLE/g)).toHaveLength(1);
    expect(code).toMatch(/ALTER TABLE "inv_suppliers" ADD COLUMN IF NOT EXISTS "vendor_id" uuid CONSTRAINT "inv_suppliers_vendor_id_vendors_id_fk" REFERENCES "vendors"\("id"\)/);
    expect(code).not.toMatch(/ALTER TABLE "vendors"/);
  });

  it("leaves what ACDRI has not chosen empty: how the numbers count and restart, the prefix, the PCS limit; the minimum is three suppliers", () => {
    const series = code.match(/CREATE TABLE IF NOT EXISTS "pur_number_series"[\s\S]*?\);/)![0];
    for (const c of ["prefix", "scope", "reset"]) {
      expect(series, c).toMatch(new RegExp(`"${c}" text,`));
      expect(series, c).not.toMatch(new RegExp(`"${c}"[^,;\\n]*DEFAULT`));
    }
    expect(series).toContain(`"pattern" text DEFAULT '{prefix}/{fy}/{seq4}' NOT NULL`);
    expect(code).toMatch(/"pcs_required_above_paise" bigint,/);
    expect(code).toMatch(/"min_suppliers" integer DEFAULT 3 NOT NULL/);
    expect(code).toContain(`INSERT INTO "pur_number_series" ("series") VALUES ('REQUEST'), ('PCS'), ('PO'), ('GRN')`);
  });

  it("no number is ever reused, one PCS per request, one quotation per vendor and request, and documents are kept (RESTRICT), not deleted with something else", () => {
    for (const [t, c] of [["pur_requests", "request_no"], ["pur_pcs", "pcs_no"], ["pur_orders", "po_no"], ["pur_grns", "grn_no"]]) {
      expect(code, t).toMatch(new RegExp(`CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "${t}" USING btree \\("${c}"\\)`));
    }
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "pur_pcs_request_uq" ON "pur_pcs" USING btree \("request_id"\)/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "pur_quotes_request_vendor_uq" ON "pur_quotes" USING btree \("request_id","vendor_id"\)/);
    expect(structure).toMatch(/"pur_orders"[\s\S]*?"vendor_id" uuid NOT NULL CONSTRAINT "pur_orders_vendor_id_vendors_id_fk" REFERENCES "vendors"\("id"\) ON DELETE RESTRICT/);
    expect(structure).toMatch(/"pur_grns"[\s\S]*?"order_id" uuid CONSTRAINT "pur_grns_order_id_pur_orders_id_fk" REFERENCES "pur_orders"\("id"\) ON DELETE RESTRICT/);
    // Every foreign key is named the way drizzle-kit names it, so "npm run db:manual-proof" finds no difference (Issue #42's lesson).
    expect(structure.match(/ REFERENCES "/g)?.length ?? 0).toBe(structure.match(/ CONSTRAINT "[a-z_0-9]+_fk" REFERENCES "/g)?.length ?? -1);
  });

  it("holds no person, password, key, company name or number of its own: those are typed in Settings", () => {
    expect(code).not.toMatch(/@[a-z0-9-]+\.(com|in|org)/i);
    expect(code).not.toMatch(/password|secret|api[_-]?key|token\s*=/i);
    expect(code).not.toMatch(/ACDRI|MCCIA|NABL|\bCIN\b|GSTIN\s*['"]/);
  });
});

describe("db/manual/2026-12-purchase-permissions.sql (the grants)", () => {
  it("only adds role permissions, and a pair already there is left alone (safe to run twice)", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+TABLE/i, /CREATE\s+TABLE/i]) expect(grantCode).not.toMatch(bad);
    const inserts = grantCode.match(/INSERT INTO "role_permissions"/g)?.length ?? 0;
    expect(inserts).toBe(9);
    expect(grantCode.match(/ON CONFLICT DO NOTHING/g)?.length).toBe(inserts);
    expect(grantCode).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("matches the default roles in the app (permissions.ts and the authority levels), so a new install and an updated one agree", () => {
    const part = (perm: string) => grantCode.split("INSERT INTO").find((p) => p.includes(`'${perm}'`)) ?? "";
    const sqlHolders = (perm: string) => {
      const p = part(perm);
      const names = (p.match(/r\.name IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.name = '([^']*)'/)?.[1] ?? "").split(",").map((x) => x.trim().replace(/'/g, "")).filter(Boolean);
      const lv = p.match(/r\.authority_level IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.authority_level = (\d+)/)?.[1] ?? "";
      return [...names, ...lv.split(",").map((x) => x.trim()).filter(Boolean).map((n) => DEFAULT_ROLES.find((r) => r.authorityLevel === Number(n))!.name)].sort();
    };
    for (const perm of ["purchase.view", "purchase.request", "purchase.vendors", "purchase.quotes", "purchase.po", "purchase.grn", "purchase.emergency", "purchase.import", "purchase.settings"]) {
      const inApp = DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name).sort();
      expect(sqlHolders(perm), perm).toEqual(inApp);
    }
  });
});
