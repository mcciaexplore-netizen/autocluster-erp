import { describe, expect, it } from "vitest";
import { deptsFor } from "./access";

const ALL = ["RPT", "ENV", "PSM"];

describe("deptsFor", () => {
  it("gives every department when the permission is held everywhere", () => {
    expect(deptsFor({ grants: { "maintenance.equipment": true } }, "maintenance.equipment", ALL)).toEqual(ALL);
  });
  it("gives only the person's own departments for a limited permission, and ignores codes that are not departments", () => {
    expect(deptsFor({ grants: { "maintenance.equipment": ["ENV", "OLD"] } }, "maintenance.equipment", ALL)).toEqual(["ENV"]);
  });
  it("gives nothing when the permission is not held", () => {
    expect(deptsFor({ grants: {} }, "maintenance.equipment", ALL)).toEqual([]);
  });
});
