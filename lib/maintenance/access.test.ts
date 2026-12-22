import { describe, expect, it } from "vitest";
import { deptsFor, mayViewRequest, requestDepts } from "./access";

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

describe("requestDepts and mayViewRequest (a head of department sees their own department's requests)", () => {
  it("sees every department when maintenance.view is held everywhere, only the person's own when limited, none without it", () => {
    expect(requestDepts({ grants: { "maintenance.view": true } })).toBeNull();
    expect(requestDepts({ grants: { "maintenance.view": ["ENV"] } })).toEqual(["ENV"]);
    expect(requestDepts({ grants: {} })).toEqual([]);
  });
  it("lets a person see a request of their own department, or one they raised themselves, and no other", () => {
    expect(mayViewRequest(["ENV"], "u1", { deptCode: "ENV", raisedBy: "u2" })).toBe(true);
    expect(mayViewRequest(["ENV"], "u1", { deptCode: "RPT", raisedBy: "u1" })).toBe(true);
    expect(mayViewRequest(["ENV"], "u1", { deptCode: "RPT", raisedBy: "u2" })).toBe(false);
    expect(mayViewRequest(["ENV"], "u1", { deptCode: "RPT", raisedBy: null })).toBe(false);
    expect(mayViewRequest([], "u1", { deptCode: "ENV", raisedBy: "u2" })).toBe(false);
    expect(mayViewRequest(null, "u1", { deptCode: "RPT", raisedBy: null })).toBe(true);
  });
});
