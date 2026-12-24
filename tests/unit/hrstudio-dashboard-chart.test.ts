/** HR Studio's dashboard: a donut of people in each department, counts only, drawn from the same list as the figure beside it. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DashboardView from "@/components/hrstudio/components/modules/DashboardView";
import type { Employee } from "@/components/hrstudio/types";

const person = (i: number, department: string): Employee =>
  ({ id: `e${i}`, name: `Demo Person ${i}`, email: "", avatar: "", role: "Staff", department, status: "Active", contact: "", hireDate: "2024-01-01", salary: { basic: 777_001, hra: 0, allowances: 0, deductions: 0 } }) as Employee;

const props = (employees: Employee[], staff = true) => ({
  canClock: false,
  staff,
  employees,
  attendance: [],
  leaveRequests: [],
  jobOpenings: [],
  assets: [],
  timezone: "Asia/Kolkata",
  availableSections: ["dashboard", "employees"],
  onNavigate: () => {},
  onQuickCheckIn: () => {},
  isCheckedIn: false,
  checkInTime: null,
});
const draw = (employees: Employee[], staff = true) => renderToStaticMarkup(createElement(DashboardView, props(employees, staff)));

describe("HR Studio dashboard: people in each department", () => {
  const people = [...Array(5).keys()].map((i) => person(i, "Demo Lab")).concat([...Array(3).keys()].map((i) => person(10 + i, "Demo Calibration")), [person(20, "Demo Office")]);

  it("is a donut with the number of people in the middle, the same as the figure beside it, and a legend naming each department", () => {
    const out = draw(people);
    expect(out).toContain('data-chart="donut"');
    expect(out).toMatch(/tabular-nums[^>]*>9<\/span>/);
    expect(out).toContain("<strong>9</strong>");
    expect(out).toContain("people in all");
    expect(out).toContain("Demo Lab (56%)");
    expect(out).toContain("Demo Calibration (33%)");
    expect(out).toContain("Demo Office (11%)");
    expect(out).toContain('aria-label="Legend"');
  });

  it("says counts only: no name and no pay is in the chart", () => {
    const out = draw(people);
    const chart = out.slice(out.indexOf('data-chart="donut"'), out.indexOf('class="department-bars"'));
    expect(chart).not.toContain("Demo Person");
    expect(chart).not.toContain("777");
  });

  it("with more than 8 departments, the smallest are one slice, and the total is still everyone", () => {
    const many = [...Array(10).keys()].map((i) => person(i, `Demo Dept ${i}`)).concat([person(50, "Demo Dept 0")]);
    const out = draw(many);
    expect(out).toMatch(/tabular-nums[^>]*>11<\/span>/);
    expect(out).toContain("3 other departments (27%)");
  });

  it("the list of bars is still there beneath the chart", () => {
    const out = draw(people);
    expect(out.indexOf('data-chart="donut"')).toBeLessThan(out.indexOf('class="department-bars"'));
    expect(out).toContain("department-bar");
  });

  it("a person who is not staff sees only their own profile: no chart; and no people, no chart", () => {
    expect(draw([person(1, "Demo Lab")], false)).not.toContain("data-chart");
    expect(draw([])).not.toContain("data-chart");
    expect(draw([])).toContain("Add your first employee");
  });
});
