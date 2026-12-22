import { describe, expect, it } from "vitest";
import { navFor } from "@/components/layout/nav";
import { buildGrants } from "@/lib/auth/can";
import { ADMIN_DEPT_CODES, canAdmin } from "./access";

const hodGrants = (departments: string[], allDepartments = false) =>
  buildGrants([{ scopeOwnDepartments: true, permissions: ["admin.view", "admin.manage"] }], { allDepartments, departments });

describe("who works in Admin", () => {
  it("names both codes of the Admin department", () => {
    expect([...ADMIN_DEPT_CODES]).toEqual(["ADMIN", "ADM"]);
  });

  it("a head of department's right counts only in the Admin department, under either of its codes", () => {
    for (const code of ADMIN_DEPT_CODES) expect(canAdmin({ grants: hodGrants([code]) }, "admin.view"), code).toBe(true);
    expect(canAdmin({ grants: hodGrants(["ENV"]) }, "admin.view")).toBe(false);
    expect(canAdmin({ grants: hodGrants(["ENV", "ADMIN"]) }, "admin.manage")).toBe(true);
    // Someone limited to no department at all holds the right nowhere.
    expect(canAdmin({ grants: hodGrants([]) }, "admin.view")).toBe(false);
  });

  it("a right held everywhere (Level 10, Accounts, the AGM, the MD) counts, and so does a person who belongs to all departments", () => {
    const everywhere = buildGrants([{ scopeOwnDepartments: false, permissions: ["admin.view"] }], { allDepartments: false, departments: [] });
    expect(canAdmin({ grants: everywhere }, "admin.view")).toBe(true);
    expect(canAdmin({ grants: everywhere }, "admin.manage")).toBe(false);
    expect(canAdmin({ grants: hodGrants([], true) }, "admin.view")).toBe(true);
    expect(canAdmin(null, "admin.view")).toBe(false);
  });

  it("the sidebar follows the same rule, so a head of another department is not shown a door that is shut", () => {
    expect(navFor(hodGrants(["ADMIN"]))).toContain("/admin");
    expect(navFor(hodGrants(["ADM"]))).toContain("/admin");
    expect(navFor(hodGrants(["ENV"]))).not.toContain("/admin");
    expect(navFor(hodGrants([]))).not.toContain("/admin");
  });
});
