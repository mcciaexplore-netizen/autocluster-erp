import { describe, expect, it } from "vitest";
import { Calendar, Users } from "lucide-react";
import { EMBED_CSS, EMBED_FRAME_NAME, EMBED_SCRIPT } from "@/components/hr-link/embed";
import { ATTENDANCE_TAB, HUB_SRC, HUB_TAB, RECRUITMENT_TAB, withErpTabs } from "@/components/hr-link/tabs";
import { HIDE_NATIVE_RECRUITMENT } from "@/components/hr-link/config";

const base = [
  { id: "dashboard", label: "Overview", icon: Users, staff: false },
  { id: "leaves", label: "Leave & attendance", icon: Calendar, staff: false },
  { id: "recruitment", label: "Recruitment", icon: Users, staff: true },
  { id: "performance", label: "Performance", icon: Users, staff: true },
];
const ids = (items: { id: string }[]) => items.map((i) => i.id);

describe("HR Studio tab bar with the ERP1 modules", () => {
  it("the switch is on: HR Studio's native Recruitment is hidden (this test is written for that setting)", () => {
    expect(HIDE_NATIVE_RECRUITMENT).toBe(true);
  });
  it("with no answer yet, or no right to either module: no module tab, and the native Recruitment tab is not offered", () => {
    expect(ids(withErpTabs(base, null))).toEqual(["dashboard", "leaves", "performance"]);
    expect(ids(withErpTabs(base, { recruitment: false, attendanceAdmin: false, hub: false }))).toEqual(["dashboard", "leaves", "performance"]);
  });
  it("a recruiter gets the Recruitment module tab, named Recruitment, even when HR Studio's own level had no Recruitment tab for them", () => {
    const employeeLevel = base.filter((i) => !i.staff);
    const tabs = withErpTabs(employeeLevel, { recruitment: true, attendanceAdmin: false, hub: false });
    expect(ids(tabs)).toEqual(["dashboard", "leaves", RECRUITMENT_TAB]);
    expect(tabs.at(-1)).toMatchObject({ label: "Recruitment", staff: true });
  });
  it("Attendance admin appears only for an Attendance admin, and independently of Recruitment", () => {
    expect(ids(withErpTabs(base, { recruitment: false, attendanceAdmin: true, hub: false }))).toEqual(["dashboard", "leaves", "performance", ATTENDANCE_TAB]);
    expect(ids(withErpTabs(base, { recruitment: true, attendanceAdmin: true, hub: false }))).toEqual(["dashboard", "leaves", "performance", RECRUITMENT_TAB, ATTENDANCE_TAB]);
  });
  it("the ERP modules tab appears only when the person has the hub flag, on its own and with the others, and opens /hr-hub", () => {
    expect(ids(withErpTabs(base, { recruitment: false, attendanceAdmin: false, hub: true }))).toEqual(["dashboard", "leaves", "performance", HUB_TAB]);
    expect(ids(withErpTabs(base, { recruitment: true, attendanceAdmin: true, hub: true }))).toEqual(["dashboard", "leaves", "performance", HUB_TAB, RECRUITMENT_TAB, ATTENDANCE_TAB]);
    expect(withErpTabs(base, { recruitment: false, attendanceAdmin: false, hub: true }).at(-1)).toMatchObject({ label: "ERP modules", staff: true });
    expect(HUB_SRC).toBe("/hr-hub");
  });
  it("never changes the list it is given", () => {
    const copy = JSON.stringify(ids(base));
    withErpTabs(base, { recruitment: true, attendanceAdmin: true, hub: false });
    expect(JSON.stringify(ids(base))).toBe(copy);
  });
});

describe("the script that strips ERP1's chrome inside HR Studio's frame", () => {
  const run = (env: { self: unknown; top: unknown; name: string; headBroken?: boolean }) => {
    const appended: { text: string; attrs: string[] }[] = [];
    const win = { self: env.self, top: env.top, name: env.name };
    const doc = {
      createElement: () => {
        const el = { textContent: "", attrs: [] as string[], setAttribute(n: string) { this.attrs.push(n); } };
        return el;
      },
      get head() {
        if (env.headBroken) throw new Error("no head");
        return { appendChild: (el: { textContent: string; attrs: string[] }) => appended.push({ text: el.textContent, attrs: el.attrs }) };
      },
    };
    new Function("window", "document", EMBED_SCRIPT)(win, doc);
    return appended;
  };
  const outer = {};
  const inner = {};
  it("adds the style only when the page is in a frame AND the frame is the one HR Studio names", () => {
    const out = run({ self: inner, top: outer, name: EMBED_FRAME_NAME });
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe(EMBED_CSS);
    expect(out[0].text).toContain("[data-erp-chrome]{display:none!important}");
  });
  it("does nothing on a normal visit, in another frame, or in a frame with another name", () => {
    expect(run({ self: outer, top: outer, name: "" })).toHaveLength(0);
    expect(run({ self: outer, top: outer, name: EMBED_FRAME_NAME })).toHaveLength(0); // not framed: a window can be given the name by anyone
    expect(run({ self: inner, top: outer, name: "somebody-elses-frame" })).toHaveLength(0);
  });
  it("never throws, whatever the page looks like", () => {
    expect(() => run({ self: inner, top: outer, name: EMBED_FRAME_NAME, headBroken: true })).not.toThrow();
  });
});
