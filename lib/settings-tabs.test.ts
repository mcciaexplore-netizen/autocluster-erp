import { describe, expect, it } from "vitest";
import { buildGrants, can } from "@/lib/auth/can";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { SETTINGS_PERMS } from "@/components/layout/nav";
import { SETTINGS_TABS, settingsLanding, tabOpens } from "./settings-tabs";

const asRole = (name: string) => {
  const r = DEFAULT_ROLES.find((x) => x.name === name)!;
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions: [...r.permissions] }], { allDepartments: true, departments: [] });
  return (p: Parameters<typeof can>[1]) => can({ grants }, p);
};

describe("Settings landing (/settings)", () => {
  it("sends each role without General to its first tab", () => {
    expect(settingsLanding(asRole("Admin"))).toBeNull();
    expect(settingsLanding(asRole("HR"))).toBe("/settings/openings");
    expect(settingsLanding(asRole("Marketing"))).toBe("/settings/website");
    expect(settingsLanding(asRole("Venue manager"))).toBe("/settings/venues");
  });

  it("Settings > Attendance is for whoever runs Attendance as HR (attendance.admin): Admin and HR, nobody else", () => {
    const tab = SETTINGS_TABS.find((t) => t.href === "/settings/attendance")!;
    expect(tab.perm).toBe("attendance.admin");
    const who = DEFAULT_ROLES.filter((r) => tabOpens(tab, asRole(r.name))).map((r) => r.name).sort();
    expect(who).toEqual(["Admin", "HR"]);
    // HR holds no General permission, so Attendance must be one of the tabs that opens Settings for them.
    expect(SETTINGS_PERMS).toContain("attendance.admin");
  });

  it("Settings > Organisation is for whoever sets up the organisation (org.setup): the Admin, nobody else (not even the AGM or MD levels)", () => {
    const tab = SETTINGS_TABS.find((t) => t.href === "/settings/organisation")!;
    expect(tab.perm).toBe("org.setup");
    const who = DEFAULT_ROLES.filter((r) => tabOpens(tab, asRole(r.name))).map((r) => r.name);
    expect(who).toEqual(["Admin"]);
    expect(SETTINGS_PERMS).toContain("org.setup");
  });

  it("Settings > CRM is the module's own tab, for whoever may change settings, and CRM's settings are no longer on General", () => {
    const tab = SETTINGS_TABS.find((t) => t.href === "/settings/crm")!;
    expect(tab.label).toBe("CRM");
    expect(tab.perm).toBe("settings.edit");
    const who = DEFAULT_ROLES.filter((r) => tabOpens(tab, asRole(r.name))).map((r) => r.name);
    expect(who).toContain("Admin");
    expect(SETTINGS_TABS.filter((t) => t.href === "/settings/crm")).toHaveLength(1);
  });

  it("Settings > Projects is the module's own tab, for whoever may change settings", () => {
    const tab = SETTINGS_TABS.find((t) => t.href === "/settings/projects")!;
    expect(tab.label).toBe("Projects");
    expect(tab.perm).toBe("settings.edit");
    expect(SETTINGS_TABS.filter((t) => t.href === "/settings/projects")).toHaveLength(1);
  });

  it("every default role whose menu shows Settings can open the page it lands on", () => {
    for (const r of DEFAULT_ROLES) {
      const may = asRole(r.name);
      if (!SETTINGS_PERMS.some(may)) continue;
      const href = settingsLanding(may) ?? "/settings";
      const tab = SETTINGS_TABS.find((t) => t.href === href)!;
      expect(tabOpens(tab, may), `${r.name} lands on ${href}`).toBe(true);
    }
  });

  it("every permission that shows the Settings menu has a tab of its own", () => {
    const tabPerms = new Set(SETTINGS_TABS.flatMap((t) => ([] as string[]).concat(t.perm)));
    expect(SETTINGS_PERMS.filter((p) => !tabPerms.has(p))).toEqual([]);
  });
});
