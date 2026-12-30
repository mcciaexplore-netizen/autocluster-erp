import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { MODULE_KEYS } from "@/lib/modules";
import { moduleOfPage, noticeTarget } from "@/lib/notices";

describe("where a notice leads (Issue #125)", () => {
  it("opens its record, and does not open one of a module that is switched off", () => {
    expect(noticeTarget("/purchase/requests/1", [])).toEqual({ link: "/purchase/requests/1", offModule: null });
    expect(noticeTarget("/purchase/requests/1", ["purchase"])).toEqual({ link: null, offModule: "Purchase" });
    expect(noticeTarget("/attendance/time?week=2026-12-28", ["attendance"])).toEqual({ link: null, offModule: "Attendance" });
    expect(noticeTarget("/my-approvals", ["organisation"])).toEqual({ link: null, offModule: "Organisation" });
    expect(noticeTarget("/my-approvals?request=1", ["attendance"]).link).toBe("/my-approvals?request=1");
    expect(noticeTarget("/profile", [...MODULE_KEYS]).link).toBe("/profile");
  });
  it("never leaves this site", () => {
    for (const bad of [null, "", "https://example.test", "//example.test", "/\\example.test", "javascript:alert(1)"]) expect(noticeTarget(bad, []).link, String(bad)).toBeNull();
  });
  it("knows the module of every area of the ERP", () => {
    const open = ["notices", "profile", "settings", "soon", "customer-list"]; // customer-list is part of CRM's own rights, and no notice points there
    const areas = fs.readdirSync("app/(app)", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(areas.filter((a) => !open.includes(a) && !moduleOfPage(`/${a}`))).toEqual([]);
  });
  it("there is one bell: in the header of every page, and none of Attendance's own", () => {
    expect(fs.readFileSync("components/layout/app-shell.tsx", "utf8")).toContain("<NoticeBell");
    for (const f of ["app/(app)/attendance/(staff)/layout.tsx", "app/(app)/attendance/admin/layout.tsx"]) expect(fs.readFileSync(f, "utf8")).not.toMatch(/Bell/);
  });
});
