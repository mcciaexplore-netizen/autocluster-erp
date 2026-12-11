/** Who can open Auto Cluster Media, and who can correct an article: two permissions, in the catalogue, on the default roles, in the menu. */
import { describe, expect, it } from "vitest";
import { NAV, navFor } from "@/components/layout/nav";
import { areaForPath } from "@/lib/areas";
import { buildGrants, can } from "@/lib/auth/can";
import { ALL_PERMISSIONS, DEFAULT_ROLES, PERMISSIONS } from "@/lib/auth/permissions";

const grantsOf = (permissions: string[]) => buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });

describe("Auto Cluster Media access", () => {
  it("is two permissions with their own area on the Roles page", () => {
    expect(ALL_PERMISSIONS.filter((p) => p.startsWith("acmedia."))).toEqual(["acmedia.view", "acmedia.edit"]);
    expect(PERMISSIONS["acmedia.view"].area).toBe("Auto Cluster Media");
    expect(PERMISSIONS["acmedia.edit"].area).toBe("Auto Cluster Media");
  });

  it("every default role can open it; only Admin and Manager can correct an article", () => {
    for (const role of DEFAULT_ROLES) expect(role.permissions, role.name).toContain("acmedia.view");
    expect(DEFAULT_ROLES.filter((r) => r.permissions.includes("acmedia.edit")).map((r) => r.name)).toEqual(["Admin", "Manager"]);
  });

  it("an Admin can untick it for a role: without the permission there is no menu item and no access", () => {
    const manager = DEFAULT_ROLES.find((r) => r.name === "Manager")!;
    expect(navFor(grantsOf(manager.permissions))).toContain("/auto-cluster-media");
    expect(navFor(grantsOf(["crm.view"]))).not.toContain("/auto-cluster-media");
    expect(can({ grants: grantsOf(["crm.view"]) }, "acmedia.view")).toBe(false);
  });

  it("viewing does not allow correcting", () => {
    const viewer = DEFAULT_ROLES.find((r) => r.name === "Viewer")!;
    const grants = grantsOf(viewer.permissions);
    expect(can({ grants }, "acmedia.view")).toBe(true);
    expect(can({ grants }, "acmedia.edit")).toBe(false);
  });

  it("is one menu item, checked against the view permission", () => {
    expect(NAV.filter((n) => n.href === "/auto-cluster-media")).toEqual([expect.objectContaining({ label: "Auto Cluster Media", perms: ["acmedia.view"] })]);
  });

  it("names the area on the no-access page", () => {
    expect(areaForPath("/auto-cluster-media")).toBe("Auto Cluster Media");
  });
});
