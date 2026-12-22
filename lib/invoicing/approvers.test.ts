import { describe, expect, it } from "vitest";
import { emptyDirectory, type Directory } from "@/lib/org/approval-table";
import { noOtherApproverNotice } from "./approvers";

const dir = (over: Partial<Record<"level11" | "agm" | "md" | "heads", string[]>>): Directory => ({
  ...emptyDirectory(),
  levelHolders: new Map([[11, over.level11 ?? []]]),
  heads: new Map([["ENV", over.heads ?? []]]),
  agm: over.agm ?? [],
  md: over.md ?? [],
});
// Row 5 now: the head of the department AND Level 11 (two different people) approve first, then the AGM or the MD.
const ROW5 = { first: ["dept_head+level:11"], final: ["agm", "md"] };
// A row with one name in the first cell, as row 5 was before (and as a row an admin edits back can be).
const SINGLE = { first: ["level:11"], final: ["agm", "md"] };

describe("asking to cancel: somebody other than the asker must be able to approve", () => {
  it("is fine when a head, another Level 11 person and an AGM or MD exist", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["hod"], level11: ["fiona"], agm: ["a"], md: ["m"] }))).toBeNull(); // Level 3 asks
    expect(noOtherApproverNotice(ROW5, "ENV", "fiona", dir({ heads: ["hod"], level11: ["fiona", "finn"], agm: ["a"] }))).toBeNull(); // Level 11 asks, another Level 11 gives theirs
  });
  it("a lone Level 11 asker gets a plain notice: the first approval needs two other people", () => {
    const m = noOtherApproverNotice(ROW5, "ENV", "fiona", dir({ heads: ["hod"], level11: ["fiona"], agm: ["a"], md: ["m"] }))!;
    expect(m).toContain("first approval");
    expect(m).toContain("two different people");
    expect(m).toContain("the head of the department and Level 11");
    expect(m).toContain("nobody approves their own request");
    expect(m).toContain("no other approver exists");
    expect(m).toContain("Settings > Organisation");
  });
  it("is refused when the department has no head, or nobody holds Level 11", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ level11: ["fiona"], agm: ["a"] }))).toContain("no other approver exists");
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["hod"], agm: ["a"] }))).toContain("no other approver exists");
  });
  it("a head who asks cannot be the head who approves; a second head is enough", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "hod", dir({ heads: ["hod"], level11: ["fiona"], agm: ["a"] }))).toContain("first approval");
    expect(noOtherApproverNotice(ROW5, "ENV", "hod", dir({ heads: ["hod", "hod2"], level11: ["fiona"], agm: ["a"] }))).toBeNull();
  });
  it("one person who holds both roles is only one of the two people needed", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["x"], level11: ["x"], agm: ["a"] }))).toContain("first approval");
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["x"], level11: ["x", "y"], agm: ["a"] }))).toBeNull();
  });
  it("the first and the final approval cannot come from the same person", () => {
    // hod + fiona approve first; the AGM x is also the head: x cannot give both, so another AGM or MD is needed
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["hod"], level11: ["fiona"], agm: ["hod"] }))).toContain("no other approver exists");
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["hod"], level11: ["fiona"], agm: ["hod", "a"] }))).toBeNull();
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["hod"], level11: ["fiona"], agm: ["fiona"], md: ["m"] }))).toBeNull(); // the MD can still give the final one
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["hod", "x"], level11: ["fiona"], agm: ["x"] }))).toBeNull(); // hod first, x final
    expect(noOtherApproverNotice(ROW5, "ENV", "rita", dir({ heads: ["x"], level11: ["fiona", "x"], agm: ["x"] }))).toContain("no other approver exists"); // x is the only head and the only AGM: x cannot give both
  });
  it("an asker who is the only AGM or MD, and nobody else can give the final approval, is told too", () => {
    expect(noOtherApproverNotice(ROW5, "ENV", "a", dir({ heads: ["hod"], level11: ["fiona"], agm: ["a"] }))).toContain("final approval");
  });
  it("a row with one name in the first cell still works as before", () => {
    expect(noOtherApproverNotice(SINGLE, "ENV", "fiona", dir({ level11: ["fiona", "finn"], agm: ["a"], md: ["m"] }))).toBeNull();
    expect(noOtherApproverNotice(SINGLE, "ENV", "fiona", dir({ level11: ["fiona"], agm: ["a"] }))).toContain("Nobody can give the first approval");
    expect(noOtherApproverNotice(SINGLE, "ENV", "rita", dir({ level11: ["x"], agm: ["x"] }))).toContain("no other approver exists");
    expect(noOtherApproverNotice(SINGLE, "ENV", "rita", dir({ level11: ["fiona", "x"], agm: ["x"] }))).toBeNull();
  });
  it("an action with no first approval only needs the final one", () => {
    expect(noOtherApproverNotice({ first: [], final: ["md"] }, null, "rita", dir({ md: ["m"] }))).toBeNull();
    expect(noOtherApproverNotice({ first: [], final: ["md"] }, null, "m", dir({ md: ["m"] }))).toContain("final approval");
  });
});
