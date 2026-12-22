import { describe, expect, it } from "vitest";
import { emptyDirectory, type Directory } from "@/lib/org/approval-table";
import { noOtherApproverNotice } from "./approvers";

const dir = (over: Partial<Record<"level11" | "agm" | "md", string[]>>): Directory => ({
  ...emptyDirectory(),
  levelHolders: new Map([[11, over.level11 ?? []]]),
  agm: over.agm ?? [],
  md: over.md ?? [],
});
// Row 5 as ACDRI wrote it: Finance (Level 11) approves first, then the AGM or the MD.
const ROW5 = { first: ["level:11"], final: ["agm", "md"] };

describe("asking to cancel: somebody other than the asker must be able to approve", () => {
  it("is fine when another Level 11 person and an AGM or MD exist", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "fiona", dir({ level11: ["fiona", "finn"], agm: ["a"], md: ["m"] }))).toBeNull();
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ level11: ["fiona"], agm: ["a"] }))).toBeNull(); // Level 3 asks, Finance approves
  });
  it("a lone Level 11 asker gets a plain notice that no other approver exists", () => {
    const m = noOtherApproverNotice(ROW5, "ENV", "fiona", dir({ level11: ["fiona"], agm: ["a"], md: ["m"] }))!;
    expect(m).toContain("first approval");
    expect(m).toContain("nobody approves their own request");
    expect(m).toContain("no other approver exists");
    expect(m).toContain("Settings > Organisation");
  });
  it("the same when nobody at all holds Level 11", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ agm: ["a"] }))).toContain("no other approver exists");
  });
  it("an asker who is the only AGM or MD, and nobody else can give the final approval, is told too", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "a", dir({ level11: ["fiona"], agm: ["a"] }))).toContain("final approval");
  });
  it("the first and the final approval cannot come from the same person", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ level11: ["x"], agm: ["x"] }))).toContain("no other approver exists"); // only x for both steps
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ level11: ["fiona", "x"], agm: ["x"] }))).toBeNull(); // fiona first, x final
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ level11: ["x"], agm: ["x", "y"] }))).toBeNull();
  });
  it("an action with no first approval only needs the final one", () => {
    expect(noOtherApproverNotice({ first: [], final: ["md"] }, null, "rita", dir({ md: ["m"] }))).toBeNull();
    expect(noOtherApproverNotice({ first: [], final: ["md"] }, null, "m", dir({ md: ["m"] }))).toContain("final approval");
  });
});
