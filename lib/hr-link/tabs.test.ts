import { describe, expect, it } from "vitest";
import { Calendar, Users } from "lucide-react";
import { ATTENDANCE_TAB, HUB_SRC, HUB_TAB, RECRUITMENT_SRC, RECRUITMENT_TAB, withErpTabs } from "@/components/hr-link/tabs";
import type { ErpLinks } from "@/lib/hr-link/types";
import { existsSync, readFileSync } from "node:fs";

const base = [
  { id: "dashboard", label: "Overview", icon: Users, staff: false },
  { id: "leaves", label: "Leave & attendance", icon: Calendar, staff: false },
  { id: "recruitment", label: "Recruitment", icon: Users, staff: true },
  { id: "performance", label: "Performance", icon: Users, staff: true },
];
const ids = (items: { id: string }[]) => items.map((i) => i.id);
const links = (l: Partial<ErpLinks>): ErpLinks => ({ attendanceAdmin: false, hub: false, recruitment: false, openPositions: null, ...l });

describe("HR Studio tab bar with the ERP1 modules", () => {
  it("with no answer yet, or no right to any: no module tab and no Recruitment", () => {
    expect(ids(withErpTabs(base, null))).toEqual(["dashboard", "leaves", "performance"]);
    expect(ids(withErpTabs(base, links({})))).toEqual(["dashboard", "leaves", "performance"]);
  });
  it("Attendance admin appears only for an Attendance admin", () => {
    expect(ids(withErpTabs(base, links({ attendanceAdmin: true })))).toEqual(["dashboard", "leaves", "performance", ATTENDANCE_TAB]);
  });
  it("the ERP modules tab appears only when the person has the hub flag, on its own and with the others, and opens /hr-hub", () => {
    expect(ids(withErpTabs(base, links({ hub: true })))).toEqual(["dashboard", "leaves", "performance", HUB_TAB]);
    expect(ids(withErpTabs(base, links({ attendanceAdmin: true, hub: true })))).toEqual(["dashboard", "leaves", "performance", HUB_TAB, ATTENDANCE_TAB]);
    expect(withErpTabs(base, links({ hub: true })).at(-1)).toMatchObject({ label: "ERP modules", staff: true });
    expect(HUB_SRC).toBe("/hr-hub");
  });
  it("Recruitment (Issue #92) stays in its own place in the bar, only for people the ERP gives it to, and opens /hr/recruitment", () => {
    expect(ids(withErpTabs(base, links({ recruitment: true })))).toEqual(["dashboard", "leaves", "recruitment", "performance"]);
    expect(ids(withErpTabs(base, links({ recruitment: true, attendanceAdmin: true, hub: true })))).toEqual(["dashboard", "leaves", "recruitment", "performance", HUB_TAB, ATTENDANCE_TAB]);
    expect([RECRUITMENT_TAB, RECRUITMENT_SRC]).toEqual(["recruitment", "/hr/recruitment"]);
  });
  it("never changes the list it is given", () => {
    const copy = JSON.stringify(ids(base));
    withErpTabs(base, links({ attendanceAdmin: true, hub: true }));
    expect(JSON.stringify(ids(base))).toBe(copy);
  });
});

describe("HR Studio's Recruitment tab is the ERP's Recruitment page (Issue #92)", () => {
  const app = readFileSync("components/hrstudio/App.tsx", "utf8");
  it("the tab shows /hr/recruitment in the ERP frame; HR Studio's own jobs and candidates screen, and its AI review, are gone", () => {
    expect(app).toContain("currentTab === RECRUITMENT_TAB && <ErpEmbed src={RECRUITMENT_SRC}");
    expect(app).not.toContain("RecruitmentView");
    expect(app).not.toContain("/ai/evaluate");
    expect(existsSync("components/hrstudio/components/modules/RecruitmentView.tsx")).toBe(false);
  });
  it("it follows the ERP's rights, not HR Studio's company module switch", () => {
    const config = readFileSync("components/hrstudio/components/suite/Configuration.tsx", "utf8");
    expect(config).not.toMatch(/^\s*"recruitment",$/m);
    expect(app).not.toMatch(/"documents",\s*"recruitment"/);
  });
  it("the Overview's Open positions card counts the ERP's open openings when the ERP sends them", () => {
    expect(app).toContain("openPositions={erpLinks?.openPositions ?? null}");
    expect(readFileSync("components/hrstudio/components/modules/DashboardView.tsx", "utf8")).toContain("value: openPositions ?? jobOpenings.filter");
  });
});
