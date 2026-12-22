import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGrants } from "@/lib/auth/can";
import { navFor } from "@/components/layout/nav";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";
import { DEFAULT_ROLES, type Permission } from "@/lib/auth/permissions";

const FILE = "2026-12-hr-no-crm.sql";
const sql = readFileSync(`db/manual/${FILE}`, "utf8").replace(/\r/g, "");
const code = sql.replace(/--.*$/gm, "").trim();

describe("Issue #79: the HR role has no CRM and no Customers", () => {
  const hr = DEFAULT_ROLES.find((r) => r.name === "HR")!;
  const grantsOf = (r: { scopeOwnDepartments: boolean; permissions: readonly string[] }) => buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: [...r.permissions] }], { allDepartments: true, departments: [] });

  it("the preset holds no enquiry, CRM company or customer right, and the menu has no CRM, Customers or Customer list", () => {
    for (const p of hr.permissions) expect(p, p).not.toMatch(/^(crm\.|customers\.)/);
    const menu = navFor(grantsOf(hr));
    for (const href of ["/crm", "/customers", "/customer-list"]) expect(menu, href).not.toContain(href);
    // What HR is for stays: job openings, careers applications, HR Studio, approvals, attendance.
    for (const p of ["openings.manage", "careers.applications", "hr.manage", "approvals.hr_approve", "attendance.admin"] as Permission[]) expect(hr.permissions, p).toContain(p);
  });

  it("authority Levels 2, 3 and 11 keep editing the CRM, unchanged", () => {
    for (const n of [2, 3, 11]) expect(AUTHORITY_LEVELS.find((l) => l.no === n)!.permissions, `Level ${n}`).toContain("crm.edit");
  });

  it("the SQL file removes exactly crm.view, crm.edit and customers.view of the app's own role named HR, in one transaction, and nothing else", () => {
    expect(code.startsWith("BEGIN;")).toBe(true);
    expect(code.endsWith("COMMIT;")).toBe(true);
    const statements = code.replace(/^BEGIN;/, "").replace(/COMMIT;$/, "").split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements).toHaveLength(1);
    const [only] = statements;
    expect(only).toMatch(/^DELETE FROM "role_permissions" rp\s+USING "roles" r\s+WHERE /);
    expect(only).toMatch(/r\."name" = 'HR'/);
    expect(only).toMatch(/r\."is_system" = true/);
    expect(only).toMatch(/rp\."permission" IN \('crm\.view', 'crm\.edit', 'customers\.view'\)/);
    // Nothing that could reach another role, another permission or another table.
    expect(code).not.toMatch(/\b(UPDATE|INSERT|DROP|TRUNCATE|ALTER|CREATE)\b/i);
    expect(only.match(/'[^']*'/g)).toEqual(["'HR'", "'crm.view'", "'crm.edit'", "'customers.view'"]);
  });

  it("is listed once in ORDER.txt, after the file that gave the rights (later files may follow it), and that earlier file is not edited to hide it", () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(order.filter((f) => f === FILE)).toHaveLength(1);
    expect(order.indexOf(FILE)).toBeGreaterThan(order.indexOf("2026-12-go-live-halls.sql"));
    expect(order.indexOf("2026-12-go-live-halls.sql")).toBeGreaterThanOrEqual(0);
    expect(readFileSync("db/manual/2026-12-go-live-halls.sql", "utf8")).toMatch(/\('crm\.view'\), \('crm\.edit'\), \('customers\.view'\)/);
  });
});
