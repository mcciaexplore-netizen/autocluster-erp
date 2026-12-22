import { describe, expect, it } from "vitest";
import { Calendar, Users } from "lucide-react";
import { EMBED_CSS, EMBED_FRAME_NAME, EMBED_SCRIPT } from "@/components/hr-link/embed";
import { ATTENDANCE_TAB, HUB_SRC, HUB_TAB, withErpTabs } from "@/components/hr-link/tabs";
import { HR_STUDIO_RECRUITMENT_ON } from "@/components/hrstudio/features";
import { readFileSync } from "node:fs";

const base = [
  { id: "dashboard", label: "Overview", icon: Users, staff: false },
  { id: "leaves", label: "Leave & attendance", icon: Calendar, staff: false },
  { id: "recruitment", label: "Recruitment", icon: Users, staff: true },
  { id: "performance", label: "Performance", icon: Users, staff: true },
];
const ids = (items: { id: string }[]) => items.map((i) => i.id);

describe("HR Studio tab bar with the ERP1 modules", () => {
  it("with no answer yet, or no right to either: no module tab, and HR Studio's own tabs (its Recruitment included) stay as they are", () => {
    expect(ids(withErpTabs(base, null))).toEqual(["dashboard", "leaves", "recruitment", "performance"]);
    expect(ids(withErpTabs(base, { attendanceAdmin: false, hub: false }))).toEqual(["dashboard", "leaves", "recruitment", "performance"]);
  });
  it("Attendance admin appears only for an Attendance admin", () => {
    expect(ids(withErpTabs(base, { attendanceAdmin: true, hub: false }))).toEqual(["dashboard", "leaves", "recruitment", "performance", ATTENDANCE_TAB]);
  });
  it("the ERP modules tab appears only when the person has the hub flag, on its own and with the others, and opens /hr-hub", () => {
    expect(ids(withErpTabs(base, { attendanceAdmin: false, hub: true }))).toEqual(["dashboard", "leaves", "recruitment", "performance", HUB_TAB]);
    expect(ids(withErpTabs(base, { attendanceAdmin: true, hub: true }))).toEqual(["dashboard", "leaves", "recruitment", "performance", HUB_TAB, ATTENDANCE_TAB]);
    expect(withErpTabs(base, { attendanceAdmin: false, hub: true }).at(-1)).toMatchObject({ label: "ERP modules", staff: true });
    expect(HUB_SRC).toBe("/hr-hub");
  });
  it("never changes the list it is given", () => {
    const copy = JSON.stringify(ids(base));
    withErpTabs(base, { attendanceAdmin: true, hub: true });
    expect(JSON.stringify(ids(base))).toBe(copy);
  });
});

describe("HR Studio's own Recruitment tab is on (the website's applications stay in Job openings, not linked to it)", () => {
  it("is on, and the two places that list it (the tab bar and Company modules) both follow the switch", () => {
    expect(HR_STUDIO_RECRUITMENT_ON).toBe(true);
    const app = readFileSync("components/hrstudio/App.tsx", "utf8");
    const config = readFileSync("components/hrstudio/components/suite/Configuration.tsx", "utf8");
    expect(app).toContain('item.id !== "recruitment" || HR_STUDIO_RECRUITMENT_ON');
    expect(config).toContain('module !== "recruitment" || HR_STUDIO_RECRUITMENT_ON');
  });

  it("the code is kept, not deleted: the screen is still there to switch off again", () => {
    expect(readFileSync("components/hrstudio/components/modules/RecruitmentView.tsx", "utf8")).toContain("RecruitmentView");
  });
});
