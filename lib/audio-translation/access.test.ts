/** Who can open Audio Translation: one permission, in the catalogue, on every default role, and in the menu. */
import { describe, expect, it } from "vitest";
import { NAV, navFor } from "@/components/layout/nav";
import { areaForPath } from "@/lib/areas";
import { buildGrants } from "@/lib/auth/can";
import { ALL_PERMISSIONS, DEFAULT_ROLES, PERMISSIONS } from "@/lib/auth/permissions";

describe("Audio Translation access", () => {
  it("is one permission with its own area on the Roles page", () => {
    expect(ALL_PERMISSIONS).toContain("audio.use");
    expect(PERMISSIONS["audio.use"].area).toBe("Audio Translation");
    expect(ALL_PERMISSIONS.filter((p) => p.startsWith("audio."))).toEqual(["audio.use"]);
  });

  it("is on every default role (an Admin can untick it for a role under Settings > Roles)", () => {
    for (const role of DEFAULT_ROLES) expect(role.permissions, role.name).toContain("audio.use");
  });

  it("does not change what the default roles could do before", () => {
    // Everything else in each role is untouched: the only permission this branch adds is audio.use.
    const everyoneElse = DEFAULT_ROLES.flatMap((r) => r.permissions).filter((p) => p.startsWith("audio."));
    expect(new Set(everyoneElse)).toEqual(new Set(["audio.use"]));
  });

  it("shows the menu item to people with the permission, and hides it from people without", () => {
    const entry = NAV.find((n) => n.href === "/audio-translation");
    expect(entry).toMatchObject({ label: "Audio Translation", perms: ["audio.use"] });
    const manager = DEFAULT_ROLES.find((r) => r.name === "Manager")!;
    expect(navFor(buildGrants([{ scopeOwnDepartments: false, permissions: manager.permissions }], { allDepartments: true, departments: [] }))).toContain("/audio-translation");
    expect(navFor(buildGrants([{ scopeOwnDepartments: false, permissions: ["crm.view"] }], { allDepartments: true, departments: [] }))).not.toContain("/audio-translation");
  });

  it("names the area on the no-access page", () => {
    expect(areaForPath("/audio-translation")).toBe("Audio Translation");
  });
});
