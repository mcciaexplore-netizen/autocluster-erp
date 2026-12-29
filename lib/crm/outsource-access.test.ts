import { describe, expect, it } from "vitest";
import { buildGrants } from "@/lib/auth/can";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { mayMoveToOutsource } from "./outsource-access";

const who = (roleName: string, depts: string[], all = false) => {
  const r = DEFAULT_ROLES.find((x) => x.name === roleName);
  if (!r) throw new Error(`no role ${roleName}`);
  return { grants: buildGrants([{ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions }], { allDepartments: all, departments: depts }) };
};

describe("who may move an enquiry to Outsource", () => {
  it("the HOD and the Assistant Manager of the enquiry's department may", () => {
    expect(mayMoveToOutsource(who("Level 4: HOD", ["RPT"]), ["RPT"])).toBe(true);
    expect(mayMoveToOutsource(who("Level 5: Assistant Manager", ["RPT"]), ["RPT", "OTH"])).toBe(true);
  });
  it("another department's HOD, the Execution team and the Quotation person may not", () => {
    expect(mayMoveToOutsource(who("Level 4: HOD", ["OTH"]), ["RPT"])).toBe(false);
    expect(mayMoveToOutsource(who("Level 6: Execution Team", ["RPT"]), ["RPT"])).toBe(false);
    expect(mayMoveToOutsource(who("Level 2: Quotation", ["RPT"]), ["RPT"])).toBe(false);
  });
  it("nobody may for a person with no roles, or no person", () => {
    expect(mayMoveToOutsource({ grants: {} }, ["RPT"])).toBe(false);
    expect(mayMoveToOutsource(null, ["RPT"])).toBe(false);
  });
  it("an enquiry with no department is moved only by someone whose right covers every department", () => {
    expect(mayMoveToOutsource(who("Level 4: HOD", ["RPT"]), [])).toBe(false);
    expect(mayMoveToOutsource(who("Level 4: HOD", [], true), [])).toBe(true);
  });
});
