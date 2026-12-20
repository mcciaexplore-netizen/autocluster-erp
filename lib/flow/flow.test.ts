import { describe, expect, it } from "vitest";
import { emptyDirectory, type Directory } from "@/lib/org/approval-table";
import { afterApproval, askerIds, deciders, mayDecide, nobodyAtStart, startStage, tokensOf, type FlowState, type FlowStepRow } from "./flow";

const dir = (over: Partial<Directory> = {}): Directory => ({ ...emptyDirectory(), ...over });
const people = { hod: "u-hod", agm: "u-agm", md: "u-md", neha: "u-neha", admin: "u-admin", fin: "u-fin" };
const D = dir({
  heads: new Map([["ENV", [people.hod]]]),
  agm: [people.agm],
  md: [people.md],
  levelHolders: new Map([[10, [people.admin]], [11, [people.fin]]]),
});
// Row 1: HOD asks; first the AGM; final the MD.
const row1: FlowState = { status: "WAITING", stage: "FIRST", firstTokens: ["agm"], finalTokens: ["md"], requestedBy: people.neha, deptCode: "ENV" };
const step = (stage: string, action: string, userId: string | null): FlowStepRow => ({ stage, action, userId });

describe("the approval flow: first approval, then final approval", () => {
  it("starts at the first approval, or at the final one when the table has no first approver", () => {
    expect(startStage(["agm"])).toBe("FIRST");
    expect(startStage([])).toBe("FINAL");
    expect(tokensOf(row1)).toEqual(["agm"]);
    expect(tokensOf({ ...row1, stage: "FINAL" })).toEqual(["md"]);
  });

  it("only the first approver may decide at the first stage, then only the final approver", () => {
    expect(mayDecide(row1, [], people.agm, D)).toEqual({ ok: true });
    expect(mayDecide(row1, [], people.md, D).ok).toBe(false);
    expect(mayDecide(row1, [], people.hod, D).ok).toBe(false);
    const final = { ...row1, stage: "FINAL" as const };
    const steps = [step("FIRST", "APPROVE", people.agm)];
    expect(mayDecide(final, steps, people.md, D)).toEqual({ ok: true });
    expect(mayDecide(final, steps, people.agm, D).ok).toBe(false);
  });

  it("nobody approves their own request, even when the table lists them", () => {
    const own = { ...row1, requestedBy: people.agm };
    const r = mayDecide(own, [], people.agm, D);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/own request/);
  });

  it("the person who gave the first approval cannot also give the final one", () => {
    // Row 17 style: AGM first and AGM|MD final; the AGM already approved.
    const s: FlowState = { ...row1, stage: "FINAL", firstTokens: ["agm"], finalTokens: ["agm", "md"] };
    const r = mayDecide(s, [step("FIRST", "APPROVE", people.agm)], people.agm, D);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/first approval/);
    expect(mayDecide(s, [step("FIRST", "APPROVE", people.agm)], people.md, D).ok).toBe(true);
  });

  it("a finished request cannot be decided again", () => {
    for (const status of ["APPROVED", "REJECTED", "CANCELLED"] as const) expect(mayDecide({ ...row1, status }, [], people.agm, D).ok).toBe(false);
  });

  it("after the first approval the request waits for the final one; after the final it is approved", () => {
    expect(afterApproval(row1, [step("FIRST", "APPROVE", people.agm)], D)).toEqual({ status: "WAITING", stage: "FINAL" });
    const final = { ...row1, stage: "FINAL" as const };
    expect(afterApproval(final, [step("FIRST", "APPROVE", people.agm), step("FINAL", "APPROVE", people.md)], D)).toEqual({ status: "APPROVED", stage: "FINAL" });
  });

  it("a table with no final approver is approved by the first approval alone", () => {
    const s: FlowState = { ...row1, finalTokens: [] };
    expect(afterApproval(s, [step("FIRST", "APPROVE", people.agm)], D)).toEqual({ status: "APPROVED", stage: "FINAL" });
  });

  it("'both Admin and Finance' needs two different people; one person holding both counts once", () => {
    const both: FlowState = { ...row1, stage: "FINAL", firstTokens: [], finalTokens: ["level:10+level:11"] };
    expect(afterApproval(both, [step("FINAL", "APPROVE", people.admin)], D)).toEqual({ status: "WAITING", stage: "FINAL" });
    expect(afterApproval(both, [step("FINAL", "APPROVE", people.admin), step("FINAL", "APPROVE", people.fin)], D)).toEqual({ status: "APPROVED", stage: "FINAL" });
    const one = dir({ levelHolders: new Map([[10, ["same"]], [11, ["same"]]]) });
    expect(afterApproval(both, [step("FINAL", "APPROVE", "same")], one)).toEqual({ status: "WAITING", stage: "FINAL" });
  });

  it("'any one of' (AGM or MD) is met by either", () => {
    const either: FlowState = { ...row1, stage: "FINAL", firstTokens: [], finalTokens: ["agm", "md"] };
    expect(afterApproval(either, [step("FINAL", "APPROVE", people.md)], D).status).toBe("APPROVED");
    expect(afterApproval(either, [step("FINAL", "APPROVE", people.agm)], D).status).toBe("APPROVED");
  });

  it("lists who can decide now, and warns when a step points at nobody", () => {
    expect(deciders(row1, [], D)).toEqual([people.agm]);
    expect(deciders({ ...row1, status: "APPROVED" }, [], D)).toEqual([]);
    expect(nobodyAtStart(["agm"], ["md"], "ENV", dir())).toEqual(["agm"]);
    expect(nobodyAtStart(["agm"], ["md"], "ENV", D)).toEqual([]);
  });

  it("a request is refused only when NO choice in the cell can be met: the AGM alone is enough for 'the AGM, or Admin and Accounts both' (issue #37)", () => {
    const onlyAgm = dir({ agm: [people.agm] });
    const first = ["agm", "level:10+level:11"];
    expect(nobodyAtStart(first, ["md"], null, onlyAgm)).toEqual([]); // Level 10 and 11 hold nobody, the AGM is there
    expect(nobodyAtStart(first, ["md"], null, dir())).toEqual(["agm", "level:10", "level:11"]); // nobody at all: all three are named
    // 'Admin and Accounts both' alone, with only Admin there: the part nobody holds is named.
    expect(nobodyAtStart(["level:10+level:11"], [], null, dir({ levelHolders: new Map([[10, [people.admin]]]) }))).toEqual(["level:11"]);
    expect(nobodyAtStart(["level:10+level:11"], [], null, dir({ levelHolders: new Map([[10, [people.admin]], [11, [people.fin]]]) }))).toEqual([]);
  });

  it("the department head of the request's own department, not another one", () => {
    const s: FlowState = { ...row1, firstTokens: ["dept_head"], finalTokens: [] };
    expect(mayDecide(s, [], people.hod, D).ok).toBe(true);
    expect(mayDecide({ ...s, deptCode: "RPL" }, [], people.hod, D).ok).toBe(false);
  });
});

describe("who the table lets ask (the \"asked by\" column)", () => {
  const other = { hod2: "u-hod-rpt", hodAgain: "u-lvl4-other" };
  const A = dir({
    heads: new Map([["ENV", [people.hod]], ["RPT", [other.hod2]]]),
    levelHolders: new Map([[4, [people.hod, other.hod2, other.hodAgain]], [2, [people.neha]]]),
    members: new Map([["ENV", [people.neha]]]),
  });

  it("a level lists the people who hold it; the quotation person (Level 2) is not one of them", () => {
    expect(askerIds(["level:4"], A, null).sort()).toEqual([people.hod, other.hod2, other.hodAgain].sort());
    expect(askerIds(["level:4"], A, null)).not.toContain(people.neha);
  });

  it("for an action of one department, the people who work in that department come first", () => {
    expect(askerIds(["level:4"], A, "ENV")).toEqual([people.hod]);
    expect(askerIds(["level:4"], A, "RPT")).toEqual([other.hod2]);
  });

  it("when nobody of that department holds the level, everyone who holds it is told", () => {
    expect(askerIds(["level:4"], A, "MOB").sort()).toEqual([people.hod, other.hod2, other.hodAgain].sort());
  });

  it("a department token lists the people of that department; AGM and MD do not ask", () => {
    expect(askerIds(["dept:ENV"], A, null)).toEqual([people.neha]);
    expect(askerIds(["agm", "md"], A, null)).toEqual([]);
    expect(askerIds([], A, "ENV")).toEqual([]);
  });
});
