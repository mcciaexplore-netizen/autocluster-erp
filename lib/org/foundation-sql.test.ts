/**
 * db/manual/2026-12-foundation.sql is written from the lists the app uses (scripts/gen-foundation-sql.ts). It must still agree with them,
 * it must only ADD (ACDRI's rule: database changes add things), and it must be listed in ORDER.txt.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { APPROVAL_RULES, HR_ADMIN_HEAD_ROWS, REQUESTER_ROWS } from "./approval-table";
import { ACDRI_DEPARTMENTS } from "./departments";

const sql = readFileSync("db/manual/2026-12-foundation.sql", "utf8");
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const levels = DEFAULT_ROLES.filter((r) => r.authorityLevel != null);

describe("db/manual/2026-12-foundation.sql", () => {
  it("is listed in ORDER.txt", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order).toContain("2026-12-foundation.sql");
    expect(order.filter((f) => f === "2026-12-foundation.sql")).toHaveLength(1);
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE of existing rows, no changing a column", () => {
    // Without the comments, and without "ON DELETE CASCADE" / "ON DELETE SET NULL" (what happens to a new table's rows, not to existing rows).
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL)/g, "");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bDELETE\b/i);
    expect(code).not.toMatch(/\bTRUNCATE\b/i);
    expect(code).not.toMatch(/\bUPDATE\b/i);
    expect(code).not.toMatch(/ALTER\s+COLUMN/i);
    expect(code).not.toMatch(/RENAME/i);
    // Every statement that creates something says IF NOT EXISTS, so running it twice is safe.
    expect(code.match(/CREATE TABLE /g)?.length).toBe(code.match(/CREATE TABLE IF NOT EXISTS /g)?.length);
    expect(code.match(/ADD COLUMN /g)?.length).toBe(code.match(/ADD COLUMN IF NOT EXISTS /g)?.length);
    expect(code.match(/CREATE (UNIQUE )?INDEX /g)?.length).toBe(code.match(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g)?.length);
    expect(sql.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  // This file was applied before these permissions existed (or were given to these levels). A later file gives each one to existing databases,
  // and on a new database the files run in ORDER.txt's order, so foundation + these files = what the app gives each level (issue #37).
  const LATER: { permission: string; file: string; levels: number[] | "all"; statement: RegExp }[] = [
    // Module 11: every role opens Documents & NABL
    { permission: "documents.view", file: "2026-12-documents-permissions.sql", levels: "all", statement: /SELECT r\.id, 'documents\.view' FROM "roles" r\s+ON CONFLICT/ },
    { permission: "org.requests", file: "2026-12-quotations-permissions.sql", levels: "all", statement: /SELECT r\.id, 'org\.requests' FROM "roles" r\s+ON CONFLICT/ },
    { permission: "quotes.rates", file: "2026-12-quotations-permissions.sql", levels: [2, 4], statement: /'quotes\.rates' FROM "roles" r WHERE .*authority_level IN \(2, 4\)/ },
    { permission: "quotes.trf", file: "2026-12-quotations-permissions.sql", levels: [1, 2], statement: /'quotes\.trf' FROM "roles" r WHERE .*authority_level IN \(1, 2\)/ },
    { permission: "crm.edit", file: "2026-12-crm-levels-edit.sql", levels: [2, 3, 11], statement: /'crm\.edit' FROM "roles" r WHERE r\.authority_level IN \(2, 3, 11\)/ },
    // Module 5, Projects
    { permission: "projects.view", file: "2026-12-projects-permissions.sql", levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13], statement: /'projects\.view' FROM "roles" r\s+WHERE[\s\S]*?authority_level IN \(1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13\)/ },
    { permission: "projects.edit", file: "2026-12-projects-permissions.sql", levels: [1, 2, 4, 5], statement: /'projects\.edit' FROM "roles" r WHERE .*authority_level IN \(1, 2, 4, 5\)/ },
    { permission: "projects.steps", file: "2026-12-projects-permissions.sql", levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 11], statement: /'projects\.steps' FROM "roles" r\s+WHERE[\s\S]*?authority_level IN \(1, 2, 3, 4, 5, 6, 7, 8, 9, 11\)/ },
    { permission: "projects.plan", file: "2026-12-projects-permissions.sql", levels: [4], statement: /'projects\.plan' FROM "roles" r WHERE .*authority_level = 4/ },
    { permission: "projects.run", file: "2026-12-projects-permissions.sql", levels: [4, 5, 6], statement: /'projects\.run' FROM "roles" r WHERE .*authority_level IN \(4, 5, 6\)/ },
    { permission: "projects.material", file: "2026-12-projects-permissions.sql", levels: [7, 8], statement: /'projects\.material' FROM "roles" r WHERE .*authority_level IN \(7, 8\)/ },
    // Module 6, Lab work
    { permission: "lab.view", file: "2026-12-lab-permissions.sql", levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13], statement: /'lab\.view' FROM "roles" r\s+WHERE[\s\S]*?authority_level IN \(1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13\)/ },
    { permission: "lab.feasibility", file: "2026-12-lab-permissions.sql", levels: [2, 4, 5], statement: /'lab\.feasibility' FROM "roles" r WHERE .*authority_level IN \(2, 4, 5\)/ },
    { permission: "lab.prepare", file: "2026-12-lab-permissions.sql", levels: [4, 6], statement: /'lab\.prepare' FROM "roles" r WHERE .*authority_level IN \(4, 6\)/ },
    { permission: "lab.review", file: "2026-12-lab-permissions.sql", levels: [4, 5], statement: /'lab\.review' FROM "roles" r WHERE .*authority_level IN \(4, 5\)/ },
    { permission: "lab.authorise", file: "2026-12-lab-permissions.sql", levels: [4], statement: /'lab\.authorise' FROM "roles" r WHERE .*authority_level = 4/ },
    { permission: "lab.send", file: "2026-12-lab-permissions.sql", levels: [1, 4], statement: /'lab\.send' FROM "roles" r WHERE .*authority_level IN \(1, 4\)/ },
    { permission: "lab.settings", file: "2026-12-lab-permissions.sql", levels: [], statement: /'lab\.settings' FROM "roles" r WHERE r\.name = 'Admin'/ }, // no level: Admin only
    // Module 7, Invoicing
    { permission: "invoicing.view", file: "2026-12-invoicing-permissions.sql", levels: [3, 4, 11, 12, 13], statement: /'invoicing\.view' FROM "roles" r\s+WHERE[\s\S]*?authority_level IN \(3, 4, 11, 12, 13\)/ },
    { permission: "invoicing.so", file: "2026-12-invoicing-permissions.sql", levels: [3], statement: /'invoicing\.so' FROM "roles" r WHERE .*authority_level = 3/ },
    { permission: "invoicing.raise", file: "2026-12-invoicing-permissions.sql", levels: [3, 11], statement: /'invoicing\.raise' FROM "roles" r WHERE .*authority_level IN \(3, 11\)/ },
    { permission: "invoicing.notes", file: "2026-12-invoicing-permissions.sql", levels: [11], statement: /'invoicing\.notes' FROM "roles" r WHERE .*authority_level = 11/ },
    { permission: "invoicing.einvoice", file: "2026-12-invoicing-permissions.sql", levels: [11], statement: /'invoicing\.einvoice' FROM "roles" r WHERE .*authority_level = 11/ },
    { permission: "invoicing.payments", file: "2026-12-invoicing-permissions.sql", levels: [11], statement: /'invoicing\.payments' FROM "roles" r WHERE .*authority_level = 11/ },
    { permission: "invoicing.cancel", file: "2026-12-invoicing-permissions.sql", levels: [3, 4, 11], statement: /'invoicing\.cancel' FROM "roles" r WHERE .*authority_level IN \(3, 4, 11\)/ },
    { permission: "invoicing.settings", file: "2026-12-invoicing-permissions.sql", levels: [11], statement: /'invoicing\.settings' FROM "roles" r WHERE .*authority_level = 11/ },
    { permission: "invoicing.override", file: "2026-12-invoicing-permissions.sql", levels: [11], statement: /'invoicing\.override' FROM "roles" r WHERE .*authority_level = 11/ },
    // Pratik's answers for Module 7: Customer Support and the Assistant Manager see invoices; Customer Support sends them.
    { permission: "invoicing.view", file: "2026-12-invoicing-answers.sql", levels: [1, 5], statement: /'invoicing\.view' FROM "roles" r WHERE r\.authority_level IN \(1, 5\)/ },
    { permission: "invoicing.send", file: "2026-12-invoicing-answers.sql", levels: [1], statement: /'invoicing\.send' FROM "roles" r WHERE .*authority_level = 1/ },
    { permission: "purchase.view", file: "2026-12-purchase-permissions.sql", levels: [4, 5, 7, 8, 9, 10, 11, 12, 13], statement: /'purchase\.view' FROM "roles" r\s+WHERE[\s\S]*?authority_level IN \(4, 5, 7, 8, 9, 10, 11, 12, 13\)/ },
    { permission: "purchase.request", file: "2026-12-purchase-permissions.sql", levels: [4, 10], statement: /'purchase\.request' FROM "roles" r WHERE .*authority_level IN \(4, 10\)/ },
    { permission: "purchase.vendors", file: "2026-12-purchase-permissions.sql", levels: [9], statement: /'purchase\.vendors' FROM "roles" r WHERE .*authority_level = 9/ },
    { permission: "purchase.quotes", file: "2026-12-purchase-permissions.sql", levels: [9], statement: /'purchase\.quotes' FROM "roles" r WHERE .*authority_level = 9/ },
    { permission: "purchase.po", file: "2026-12-purchase-permissions.sql", levels: [9], statement: /'purchase\.po' FROM "roles" r WHERE .*authority_level = 9/ },
    { permission: "purchase.grn", file: "2026-12-purchase-permissions.sql", levels: [8], statement: /'purchase\.grn' FROM "roles" r WHERE .*authority_level = 8/ },
    { permission: "purchase.emergency", file: "2026-12-purchase-permissions.sql", levels: [8, 9], statement: /'purchase\.emergency' FROM "roles" r WHERE .*authority_level IN \(8, 9\)/ },
    { permission: "purchase.import", file: "2026-12-purchase-permissions.sql", levels: [8], statement: /'purchase\.import' FROM "roles" r WHERE .*authority_level = 8/ },
    // Module 10, Admin
    { permission: "admin.view", file: "2026-12-admin-permissions.sql", levels: [4, 5, 10, 11, 12, 13], statement: /'admin\.view' FROM "roles" r WHERE .*authority_level IN \(4, 5, 10, 11, 12, 13\)/ },
    { permission: "admin.manage", file: "2026-12-admin-permissions.sql", levels: [4, 5, 10], statement: /'admin\.manage' FROM "roles" r WHERE .*authority_level IN \(4, 5, 10\)/ },
    { permission: "admin.rates", file: "2026-12-admin-permissions.sql", levels: [10], statement: /'admin\.rates' FROM "roles" r WHERE .*authority_level IN \(10\)/ },
    { permission: "admin.settings", file: "2026-12-admin-permissions.sql", levels: [], statement: /'admin\.settings' FROM "roles" r WHERE r\.name = 'Admin'/ }, // no level: Admin only
    { permission: "training.view", file: "2026-12-training-permissions.sql", levels: [4, 5, 10, 11, 12, 13], statement: /'training\.view' FROM "roles" r WHERE .*authority_level IN \(4, 5, 10, 11, 12, 13\)/ },
    { permission: "training.manage", file: "2026-12-training-permissions.sql", levels: [4, 5], statement: /'training\.manage' FROM "roles" r WHERE .*authority_level IN \(4, 5\)/ },
    { permission: "training.settings", file: "2026-12-training-permissions.sql", levels: [], statement: /'training\.settings' FROM "roles" r WHERE r\.name = 'Admin'/ },
    { permission: "incubation.view", file: "2026-12-incubation-permissions.sql", levels: [4, 5, 10, 11, 12, 13], statement: /'incubation\.view' FROM "roles" r WHERE .*authority_level IN \(4, 5, 10, 11, 12, 13\)/ },
    { permission: "incubation.manage", file: "2026-12-incubation-permissions.sql", levels: [4, 5], statement: /'incubation\.manage' FROM "roles" r WHERE .*authority_level IN \(4, 5\)/ },
    { permission: "incubation.money", file: "2026-12-incubation-permissions.sql", levels: [11], statement: /'incubation\.money' FROM "roles" r WHERE .*authority_level = 11/ },
    { permission: "incubation.settings", file: "2026-12-incubation-permissions.sql", levels: [], statement: /'incubation\.settings' FROM "roles" r WHERE r\.name = 'Admin'/ },
    { permission: "admin.request", file: "2026-12-admin-requests.sql", levels: [4, 10], statement: /'admin\.request' FROM "roles" r WHERE .*authority_level IN \(4, 10\)/ },
    // Module 11, the Management dashboard
    { permission: "dashboard.view", file: "2026-12-dashboard-permissions.sql", levels: [4, 5, 11, 12, 13], statement: /'dashboard\.view' FROM "roles" r WHERE .*authority_level IN \(4, 5, 11, 12, 13\)/ },
    { permission: "dashboard.targets", file: "2026-12-dashboard-permissions.sql", levels: [11], statement: /'dashboard\.targets' FROM "roles" r WHERE .*authority_level IN \(11\)/ },
    { permission: "dashboard.view_spend", file: "2026-12-dashboard-spend-permission.sql", levels: [11, 12, 13], statement: /'dashboard\.view_spend' FROM "roles" r WHERE .*authority_level IN \(11, 12, 13\)/ },
    // Module 9, Maintenance and calibration
    { permission: "maintenance.view", file: "2026-12-maintenance-permissions.sql", levels: [4, 5, 6, 7, 8, 9, 10, 12, 13], statement: /'maintenance\.view' FROM "roles" r\s+WHERE[\s\S]*?authority_level IN \(4, 5, 6, 7, 8, 9, 10, 12, 13\)/ },
    { permission: "maintenance.equipment", file: "2026-12-maintenance-permissions.sql", levels: [4, 9, 10], statement: /'maintenance\.equipment' FROM "roles" r WHERE .*authority_level IN \(4, 9, 10\)/ },
    // Pratik's answers for Module 9: the Assistant Manager can add machines for their own department too.
    { permission: "maintenance.equipment", file: "2026-12-maintenance-answers.sql", levels: [5], statement: /'maintenance\.equipment' FROM "roles" r WHERE r\.authority_level = 5/ },
    { permission: "maintenance.calibration", file: "2026-12-maintenance-permissions.sql", levels: [4, 5, 9, 10], statement: /'maintenance\.calibration' FROM "roles" r WHERE .*authority_level IN \(4, 5, 9, 10\)/ },
    { permission: "maintenance.request", file: "2026-12-maintenance-permissions.sql", levels: [4, 5, 10], statement: /'maintenance\.request' FROM "roles" r WHERE .*authority_level IN \(4, 5, 10\)/ },
    { permission: "maintenance.manage", file: "2026-12-maintenance-permissions.sql", levels: [8, 9, 10], statement: /'maintenance\.manage' FROM "roles" r WHERE .*authority_level IN \(8, 9, 10\)/ },
    { permission: "maintenance.amc", file: "2026-12-maintenance-permissions.sql", levels: [9, 10], statement: /'maintenance\.amc' FROM "roles" r WHERE .*authority_level IN \(9, 10\)/ },
    { permission: "maintenance.settings", file: "2026-12-maintenance-permissions.sql", levels: [], statement: /'maintenance\.settings' FROM "roles" r WHERE r\.name = 'Admin'/ }, // no level: Admin only
    // Pratham's list, item 7: the Orders & Billing amounts go to every level that sees sale prices (all of them) except Level 8, Store
    { permission: "orders.amounts", file: "2026-12-orders-amounts.sql", levels: [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13], statement: /SELECT rp\."role_id", 'orders\.amounts'[\s\S]*?rp\."permission" = 'money\.sale_prices'[\s\S]*?coalesce\(r\."authority_level", 0\) <> 8/ },
  ];
  const givenLater = (permission: string, level: number) => LATER.some((l) => l.permission === permission && (l.levels === "all" || l.levels.includes(level)));

  it("has the 13 levels, each with the permissions the app gives it: in this file, or given by a later file in ORDER.txt", () => {
    expect(levels).toHaveLength(13);
    for (const r of levels) {
      expect(sql, r.name).toContain(`(${q(r.name)}, ${q(r.description)}, ${r.scopeOwnDepartments}, ${r.authorityLevel})`);
      for (const p of r.permissions) {
        const here = sql.includes(`(${q(r.name)}, ${q(p)})`);
        expect(here || givenLater(p, r.authorityLevel!), `${r.name}: ${p} is neither in this file nor given by a later file`).toBe(true);
      }
    }
    // What is in this file is still given by the app (an admin may have changed roles since, but the app's list is the starting point).
    const tuples = sql.match(/^ {2}\('Level \d+: [^']*(?:''[^']*)*', '[a-z_.]+'\)/gm) ?? [];
    const inFile = levels.reduce((n, r) => n + r.permissions.filter((p) => sql.includes(`(${q(r.name)}, ${q(p)})`)).length, 0);
    expect(tuples).toHaveLength(inFile);
  });

  it("the later files that give levels their other permissions are real, listed after this file in ORDER.txt, and say what the table above says", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    for (const l of LATER) {
      expect(order.indexOf(l.file), l.file).toBeGreaterThan(order.indexOf("2026-12-foundation.sql"));
      expect(readFileSync(`db/manual/${l.file}`, "utf8").replace(/\r/g, ""), `${l.file}: ${l.permission}`).toMatch(l.statement);
      // The app really gives it to those levels, and to no level that neither this table nor this file lists.
      for (const r of levels) {
        // A permission that a later file gave to more levels (two files for one permission) is listed by any of them.
        const listed = LATER.filter((x) => x.permission === l.permission).some((x) => x.levels === "all" || x.levels.includes(r.authorityLevel!));
        const inFoundation = sql.includes(`(${q(r.name)}, ${q(l.permission)})`);
        expect(r.permissions.includes(l.permission as never), `${r.name}: ${l.permission}`).toBe(listed || inFoundation);
      }
    }
  });

  it("puts a level's permissions only where the role is new (an admin's edits are never put back)", () => {
    expect(sql).toMatch(/WITH new_roles AS \(\s*INSERT INTO "roles"[\s\S]*ON CONFLICT \("name"\) DO NOTHING\s*RETURNING/);
    expect(sql).toMatch(/FROM new_roles n\s*JOIN \(VALUES/);
  });

  it("has every department of ACDRI's list, and none of MET or CMM", () => {
    for (const d of ACDRI_DEPARTMENTS) expect(sql, d.code).toContain(`(${q(d.code)}, ${q(d.name)}, ${q(d.description)}, ${d.sortOrder}, ${d.isLab}, ${d.sameAs ? q(d.sameAs) : "NULL"})`);
    expect(sql).not.toMatch(/\('MET'|\('CMM'/);
  });

  it("has the 23 approval rows as the app has them, and gives the Admin role the new permission", () => {
    // This file was applied before Issue #31, so it still says "dept_head" where the app now says "hr_admin_head" (rows 18, 20, 21);
    // db/manual/2026-12-org-hr-admin-head.sql moves those three cells.
    const asApplied = (key: string, step: "first" | "final", a: string[]) =>
      step === "first" && REQUESTER_ROWS.find((x) => x.key === key)?.appliedFirst
        ? REQUESTER_ROWS.find((x) => x.key === key)!.appliedFirst!
        : HR_ADMIN_HEAD_ROWS.some((h) => h.key === key && h.step === step) ? a.map((t) => (t === "hr_admin_head" ? "dept_head" : t)) : a;
    // Row 5's "asked by" cell was widened later too (Levels 3 and 11): db/manual/2026-12-invoicing-answers.sql moves it, and
    // db/manual/2026-12-invoice-cancel-steps.sql moves "asked by" and the first approval again (Pratham's item 16).
    const askedAsApplied = (key: string, a: string[]) => REQUESTER_ROWS.find((x) => x.key === key)?.applied ?? a;
    for (const r of APPROVAL_RULES) {
      const arr = (a: string[]) => `ARRAY[${a.map(q).join(", ")}]::text[]`;
      expect(sql, r.key).toContain(`(${q(r.key)}, ${r.no}, ${q(r.action)}, ${arr(askedAsApplied(r.key, r.requestedBy))}, ${arr(asApplied(r.key, "first", r.first))}, ${arr(asApplied(r.key, "final", r.final))}, ${q(r.note)})`);
    }
    expect(sql).toContain(`SELECT r.id, 'org.setup' FROM "roles" r WHERE r.name = 'Admin'`);
  });

  it("is written by hand-run script only: no package script, build command or install step runs scripts/gen-foundation-sql.ts", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    for (const [name, cmd] of Object.entries(pkg.scripts)) expect(cmd, `package.json script "${name}"`).not.toContain("gen-foundation-sql");
    for (const hook of ["preinstall", "install", "postinstall", "prepare", "prebuild", "postbuild", "predev", "pretest"]) expect(pkg.scripts[hook], hook).toBeUndefined();
    const vercel = readFileSync("vercel.json", "utf8");
    expect(vercel).not.toContain("gen-foundation-sql");
    expect(readFileSync("scripts/vercel-db-manual.mjs", "utf8")).not.toContain("gen-foundation-sql");
  });

  it("holds no password or key, and no person: its only INSERTs are roles, permissions, departments and approval rows", () => {
    for (const bad of ["password", "secret", "api_key", "team_members"]) expect(sql.toLowerCase()).not.toContain(bad);
    const into = [...sql.matchAll(/INSERT INTO "?([a-z_]+)"?/g)].map((m) => m[1]);
    expect([...new Set(into)].sort()).toEqual(["approval_rules", "departments", "role_permissions", "roles"]);
  });
});
