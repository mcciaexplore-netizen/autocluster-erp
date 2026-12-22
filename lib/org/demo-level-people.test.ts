/** Issue #81: "Try it as" shows ACDRI's 13 authority levels by name, one made-up "Demo ..." person each, holding only that level's role. */
import { describe, expect, it } from "vitest";
import { DEMO_USERS, demoEmail, DEMO_EMAIL_DOMAIN, LEVEL_DEMO_USERS, TRY_AS_ROLES } from "@/db/demo-users";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";

describe("demo people for the 13 authority levels", () => {
  const levelPeople = LEVEL_DEMO_USERS.filter((u) => u.roles[0].startsWith("Level "));

  it("has exactly one person for each of the 13 levels, holding only that level's role", () => {
    expect(levelPeople).toHaveLength(13);
    for (const l of AUTHORITY_LEVELS) {
      const mine = levelPeople.filter((u) => u.roles.includes(l.roleName));
      expect(mine, l.roleName).toHaveLength(1);
      expect(mine[0].roles, `${mine[0].name} holds only ${l.roleName}`).toEqual([l.roleName]);
    }
    // No old generic role (Manager, Sales, Planner, Operator, Viewer, Marketing, Training coordinator...) on any of them.
    const generic = ["Manager", "Sales", "Planner", "Operator", "Viewer", "Marketing", "Training coordinator", "Accounts", "Store", "HOD", "Venue manager"];
    for (const u of LEVEL_DEMO_USERS) for (const g of generic) expect(u.roles, u.name).not.toContain(g);
  });

  it("every level person is a made-up 'Demo ...' name with a made-up .example address, and no name repeats", () => {
    const names = LEVEL_DEMO_USERS.map((u) => u.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) {
      expect(n, n).toMatch(/^Demo [A-Z][A-Za-z ]+$/);
      expect(demoEmail(n), n).toMatch(new RegExp(`@${DEMO_EMAIL_DOMAIN.replace(/\./g, "\\.")}$`));
    }
    expect(DEMO_EMAIL_DOMAIN).toMatch(/\.example$/);
    // None of the 13 shares a name with the older demo people the other demos are written to.
    const older = DEMO_USERS.filter((u) => !LEVEL_DEMO_USERS.includes(u)).map((u) => u.name);
    for (const n of names) expect(older).not.toContain(n);
  });

  it("the department-scoped levels 4, 5 and 6 show their departments; the others work in all", () => {
    for (const u of levelPeople) {
      const no = Number(/^Level (\d+):/.exec(u.roles[0])![1]);
      if (no >= 4 && no <= 6) expect(u.depts, u.name).toEqual(["RPL", "ENV"]);
      else expect(u.depts, u.name).toBe("all");
    }
  });

  it("'Try it as' lists the ERP Admin, then the 13 levels in ACDRI's order by name, then HR, and nobody else", () => {
    expect(TRY_AS_ROLES.map((r) => r.role)).toEqual([
      "Admin (ERP)",
      ...AUTHORITY_LEVELS.map((l) => `${l.no} ${l.name}`),
      "HR",
    ]);
    // Each button signs in as one of the people above; the older demo people have no button (they keep the CRM, Lab and other demo data).
    for (const r of TRY_AS_ROLES) expect(r.name === "Demo Admin" || LEVEL_DEMO_USERS.some((u) => u.name === r.name)).toBe(true);
  });
});
