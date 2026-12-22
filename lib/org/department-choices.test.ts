import { describe, expect, it } from "vitest";
import { departmentChoices } from "./department-choices";

const all = [
  { code: "AAA", name: "First", isActive: true },
  { code: "BBB", name: "Second, switched off", isActive: false },
  { code: "CCC", name: "Third", isActive: true },
];

describe("departments offered as a choice", () => {
  it("leaves out a department switched off in Settings > Organisation, and keeps the order", () => {
    expect(departmentChoices(all).map((d) => d.code)).toEqual(["AAA", "CCC"]);
  });
  it("keeps a switched-off department that the record being edited already holds", () => {
    expect(departmentChoices(all, ["BBB"]).map((d) => d.code)).toEqual(["AAA", "BBB", "CCC"]);
    expect(departmentChoices(all, ["ZZZ"]).map((d) => d.code)).toEqual(["AAA", "CCC"]);
  });
  it("gives back the same objects, so extra fields survive", () => {
    expect(departmentChoices(all)[0]).toBe(all[0]);
  });
  it("an empty list stays empty", () => {
    expect(departmentChoices([])).toEqual([]);
  });
});
