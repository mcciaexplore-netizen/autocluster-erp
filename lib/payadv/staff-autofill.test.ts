import { describe, expect, it } from "vitest";
import { buildSubmitterPrefill, normalizeName, resolveAutoFillEmail, resolveSourceFieldAutoFill, resolveStaffBranch, resolveStaffDepartment, resolveStaffEmailByName } from "./staff-autofill";

describe("resolveSourceFieldAutoFill", () => {
  it("fills the target when the source has a value and the target is empty", () => {
    expect(resolveSourceFieldAutoFill("Priya Sharma", "", null)).toEqual({ type: "fill", value: "Priya Sharma" });
  });

  it("does nothing when the source is empty and the target is already empty", () => {
    expect(resolveSourceFieldAutoFill("", "", null)).toEqual({ type: "none" });
  });

  it("never overwrites a value the submitter manually typed into the target (not our last auto-fill)", () => {
    expect(resolveSourceFieldAutoFill("Priya Sharma", "Acme Supplies", null)).toEqual({ type: "none" });
  });

  it("re-derives a stale auto-fill to the new source value when the source changes", () => {
    expect(resolveSourceFieldAutoFill("Priya S. Sharma", "Priya Sharma", "Priya Sharma")).toEqual({ type: "fill", value: "Priya S. Sharma" });
  });

  it("clears a stale auto-fill when the source becomes empty", () => {
    expect(resolveSourceFieldAutoFill("", "Priya Sharma", "Priya Sharma")).toEqual({ type: "clear" });
  });

  it("does NOT clear/replace a manual edit made after an auto-fill, even when the source changes", () => {
    expect(resolveSourceFieldAutoFill("Priya S. Sharma", "Custom Payee", "Priya Sharma")).toEqual({ type: "none" });
  });

  it("does nothing (no-op) when the source changes but the target is already empty and the new source is also empty", () => {
    expect(resolveSourceFieldAutoFill("", "", "Priya Sharma")).toEqual({ type: "none" });
  });
});

describe("resolveAutoFillEmail", () => {
  it("fills the email when a match has one on file and the field is empty", () => {
    expect(resolveAutoFillEmail({ email: "ganeshm@example.org" }, "", null)).toEqual({ type: "fill", email: "ganeshm@example.org" });
  });

  it("does nothing when the matched staff member has no email, or there is no match, and the field is already empty", () => {
    expect(resolveAutoFillEmail({ email: null }, "", null)).toEqual({ type: "none" });
    expect(resolveAutoFillEmail(null, "", null)).toEqual({ type: "none" });
  });

  it("never overwrites an email the submitter manually typed, nor a resubmit prefill", () => {
    expect(resolveAutoFillEmail({ email: "ganeshm@example.org" }, "someone@else.com", null)).toEqual({ type: "none" });
    expect(resolveAutoFillEmail({ email: "ganeshm@example.org" }, "priya@example.com", null)).toEqual({ type: "none" });
  });

  it("updates a stale auto-fill to the newly matched person's email when the match changes", () => {
    expect(resolveAutoFillEmail({ email: "new@example.org" }, "ganeshm@example.org", "ganeshm@example.org")).toEqual({ type: "fill", email: "new@example.org" });
  });

  it("clears a stale auto-fill when the match changes to someone with no email, or to nobody", () => {
    expect(resolveAutoFillEmail({ email: null }, "ganeshm@example.org", "ganeshm@example.org")).toEqual({ type: "clear" });
    expect(resolveAutoFillEmail(null, "ganeshm@example.org", "ganeshm@example.org")).toEqual({ type: "clear" });
  });

  it("does NOT clear/replace a manual edit made after an auto-fill, even when the match changes", () => {
    expect(resolveAutoFillEmail({ email: "new@example.org" }, "custom@example.com", "ganeshm@example.org")).toEqual({ type: "none" });
  });

  it("does nothing when the match changes but the field is already empty and the new match also has no email", () => {
    expect(resolveAutoFillEmail({ email: null }, "", "ganeshm@example.org")).toEqual({ type: "none" });
  });
});

describe("resolveStaffEmailByName", () => {
  const rows = [
    { fullName: "Sunil Salunke", email: "sunils@example.org" },
    { fullName: "ABHA KHATAVKAR", email: "abhak@example.org" },
    { fullName: "RAJNIKANT  GAIKWAD", email: "engineer@example.org" },
    { fullName: "No Email Person", email: null },
  ];

  it("resolves case-insensitively and tolerant of collapsed whitespace", () => {
    expect(normalizeName("  RAJNIKANT   Gaikwad ")).toBe("rajnikant gaikwad");
    expect(resolveStaffEmailByName(rows, "sunil salunke")).toBe("sunils@example.org");
    expect(resolveStaffEmailByName(rows, "Rajnikant Gaikwad")).toBe("engineer@example.org");
    expect(resolveStaffEmailByName(rows, "Abha Khatavkar")).toBe("abhak@example.org");
  });

  it("returns null for no match, a blank name, or a matched row with no email", () => {
    expect(resolveStaffEmailByName(rows, "Nobody Here")).toBeNull();
    expect(resolveStaffEmailByName(rows, "   ")).toBeNull();
    expect(resolveStaffEmailByName(rows, "No Email Person")).toBeNull();
  });

  it("looks only in the roster it is given (another organisation's roster does not leak in)", () => {
    expect(resolveStaffEmailByName([{ fullName: "Other Org Person", email: "x@other.example" }], "Sunil Salunke")).toBeNull();
  });
});

describe("department and branch of a known person", () => {
  const departments = ["ADMIN", "RAMP", "OTHERS"];
  const branches = ["SB Road Office", "Tilak Road Office"];

  it("maps a listed department to its option, and an unlisted one to OTHERS with free text", () => {
    expect(resolveStaffDepartment("RAMP", departments)).toEqual({ option: "RAMP", submittedByDepartment: "RAMP" });
    expect(resolveStaffDepartment("International Trade", departments)).toEqual({ option: "OTHERS", submittedByDepartment: "International Trade" });
    expect(resolveStaffDepartment("OTHERS", departments)).toEqual({ option: "OTHERS", submittedByDepartment: "OTHERS" });
    expect(resolveStaffDepartment(null, departments)).toBeNull();
  });

  it("depends on the organisation's list", () => {
    expect(resolveStaffDepartment("RAMP", ["LEGAL"])).toEqual({ option: "OTHERS", submittedByDepartment: "RAMP" });
  });

  it("keeps a branch only while it is still one of the organisation's branches", () => {
    expect(resolveStaffBranch("SB Road Office", branches)).toBe("SB Road Office");
    expect(resolveStaffBranch("Old Branch", branches)).toBeNull();
    expect(resolveStaffBranch(null, branches)).toBeNull();
  });
});

describe("buildSubmitterPrefill", () => {
  const account = { fullName: "Mahesh Kabadi", email: "Maheshk@example.org " };
  const last = { name: "Mahesh K", department: "MEMBERSHIP", branch: "SB Road Office", authorityId: "auth-1", authorityActive: true };
  const branches = ["SB Road Office", "Tilak Road Office"];

  it("fills name, email, department, branch and authority from the latest earlier submission", () => {
    expect(buildSubmitterPrefill({ account, last, branches })).toEqual({
      submittedByName: "Mahesh K",
      submittedByEmail: "Maheshk@example.org",
      submittedByDepartment: "MEMBERSHIP",
      branch: "SB Road Office",
      recommendingAuthorityId: "auth-1",
    });
  });

  it("without any earlier submission, offers just the account name and login email", () => {
    expect(buildSubmitterPrefill({ account, last: null, branches })).toEqual({ submittedByName: "Mahesh Kabadi", submittedByEmail: "Maheshk@example.org" });
  });

  it("leaves out anything that is no longer valid: a retired branch, an inactive authority, a blank department", () => {
    expect(buildSubmitterPrefill({ account, last: { ...last, department: "  ", branch: "Old Branch", authorityActive: false }, branches })).toEqual({
      submittedByName: "Mahesh K",
      submittedByEmail: "Maheshk@example.org",
    });
    const prefill = buildSubmitterPrefill({ account, last: { ...last, branch: null, authorityId: null, authorityActive: null }, branches });
    expect(prefill).toEqual({ submittedByName: "Mahesh K", submittedByEmail: "Maheshk@example.org", submittedByDepartment: "MEMBERSHIP" });
    expect(prefill).not.toHaveProperty("branch");
    expect(prefill).not.toHaveProperty("recommendingAuthorityId");
  });

  it("falls back to the account name when the earlier submission has a blank name, and to an empty form without an email", () => {
    expect(buildSubmitterPrefill({ account, last: { ...last, name: "   " }, branches })?.submittedByName).toBe("Mahesh Kabadi");
    expect(buildSubmitterPrefill({ account: { fullName: "X", email: null }, last, branches })).toBeUndefined();
  });

  it("checks the branch against the organisation's own list", () => {
    expect(buildSubmitterPrefill({ account, last, branches: ["Mumbai HQ"] })).not.toHaveProperty("branch");
  });
});
