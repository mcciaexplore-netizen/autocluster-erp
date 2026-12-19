import { describe, expect, it } from "vitest";
import { ACDRI_DEPARTMENTS } from "./departments";
import { APPROVAL_RULES, bothToken, cleanTokens, emptyDirectory, isApproved, isApproverToken, isRequesterToken, LEVEL_COUNT, mayRequest, nobodyMessage, parseToken, resolveApprovers, tokenLabel, type Directory } from "./approval-table";

const dir = (over: Partial<Directory> = {}): Directory => ({ ...emptyDirectory(), ...over });
const deptCodes = new Set(ACDRI_DEPARTMENTS.map((d) => d.code));

describe("ACDRI's approval table", () => {
  it("has 23 actions, numbered 1 to 23, each with its own key", () => {
    expect(APPROVAL_RULES).toHaveLength(23);
    expect(APPROVAL_RULES.map((r) => r.no)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1));
    expect(new Set(APPROVAL_RULES.map((r) => r.key)).size).toBe(23);
    expect(new Set(APPROVAL_RULES.map((r) => r.action)).size).toBe(23);
    expect(LEVEL_COUNT).toBe(13);
  });

  it("gives every action someone to ask, a first approval and a final approval, using only codes the page offers", () => {
    for (const r of APPROVAL_RULES) {
      expect(r.requestedBy.length, r.key).toBeGreaterThan(0);
      expect(r.first.length, r.key).toBeGreaterThan(0);
      expect(r.final.length, r.key).toBeGreaterThan(0);
      for (const t of r.requestedBy) expect(isRequesterToken(t), `${r.key}: asked by ${t}`).toBe(true);
      for (const t of [...r.first, ...r.final]) expect(isApproverToken(t), `${r.key}: ${t}`).toBe(true);
      for (const t of [...r.requestedBy, ...r.first, ...r.final].flatMap((x) => x.split("+"))) {
        const p = parseToken(t)!;
        if (p.kind === "dept" || p.kind === "head_of") expect(deptCodes.has(p.code), `${r.key}: ${t}`).toBe(true);
      }
    }
  });

  it("starts as ACDRI's table says (the rows that matter most)", () => {
    const row = (k: string) => APPROVAL_RULES.find((r) => r.key === k)!;
    // A special discount or rate needs the MD's approval, last.
    expect(row("quote_special_rate")).toMatchObject({ requestedBy: ["level:4"], first: ["agm"], final: ["md"] });
    expect(row("project_cancel")).toMatchObject({ first: ["agm"], final: ["md"] });
    // "AGM/MD" is any one of them.
    expect(row("quote_revision").final).toEqual(["agm", "md"]);
    expect(row("final_report_review")).toMatchObject({ first: ["dept_assistant"], final: ["dept_head"] });
    expect(row("emergency_goods_receipt")).toMatchObject({ requestedBy: ["level:8", "level:9"], first: ["dept_head"], final: ["level:11", "agm"] });
    expect(row("emergency_goods_receipt").note).toMatch(/limit/i);
    expect(row("incubation_extension")).toMatchObject({ requestedBy: ["dept:INC"], final: ["md"] });
    expect(row("hall_booking")).toMatchObject({ requestedBy: ["website", "level:10"], first: ["level:10"], final: ["level:10"] });
  });

  it("row 17 (rate contract): the first approval is the AGM alone, or Admin and Accounts both; Admin alone is not a choice", () => {
    const row = APPROVAL_RULES.find((r) => r.key === "rate_contract")!;
    expect(row.no).toBe(17);
    expect(row).toMatchObject({ requestedBy: ["level:4", "level:9"], first: ["agm", "level:10+level:11"], final: ["md"] });
    expect(row.first).not.toContain("level:10");
    expect(row.first).not.toContain("level:11");
    expect(tokenLabel("level:10+level:11")).toBe("both Level 10: Admin and Level 11: Finance");
  });

  it("names levels, departments and positions only, never a person (people are assigned in Settings > Organisation)", () => {
    for (const r of APPROVAL_RULES) for (const t of [...r.requestedBy, ...r.first, ...r.final]) expect(parseToken(t), `${r.key}: ${t}`).not.toBeNull();
  });
});

describe("approval codes", () => {
  it("are read, checked and named in plain words", () => {
    expect(parseToken("level:4")).toEqual({ kind: "level", n: 4 });
    expect(parseToken("head_of:RPT")).toEqual({ kind: "head_of", code: "RPT" });
    expect(parseToken("dept:SKILL")).toEqual({ kind: "dept", code: "SKILL" });
    for (const bad of ["", "x", "level:0", "level:14", "level:4.5", "level:", "head_of:rpt", "head_of:R", "dept:", "AGM", "md "]) expect(parseToken(bad), bad).toBeNull();
    expect(tokenLabel("level:11")).toBe("Level 11: Finance");
    expect(tokenLabel("dept_head")).toBe("Head of the department");
    expect(tokenLabel("head_of:RPT", () => "Rapid Prototyping")).toBe("Head of Rapid Prototyping");
    expect(tokenLabel("dept:INC", () => "Incubation")).toBe("Anyone in Incubation");
    expect([tokenLabel("agm"), tokenLabel("md"), tokenLabel("website")]).toEqual(["AGM", "MD", "The website"]);
  });

  it("can be one choice that needs two or more people together (\"both\"), written one way and only for approvers", () => {
    expect(parseToken("level:10+level:11")).toEqual({ kind: "all", tokens: ["level:10", "level:11"] });
    expect(parseToken("agm+head_of:RPT+level:2")).toMatchObject({ kind: "all" });
    expect(isApproverToken("level:10+level:11")).toBe(true);
    expect(isRequesterToken("level:10+level:11")).toBe(false);
    for (const bad of ["level:10+", "+level:10", "level:10+level:10", "level:10+website", "level:10+dept:RPT", "level:10+level:99", "level:1+level:2+level:3+level:4+level:5", "level:10++level:11", "level:10+x"]) expect(parseToken(bad), bad).toBeNull();
    expect(bothToken(["level:11", "level:10"])).toBe("level:10+level:11");
    expect(tokenLabel("agm+level:11")).toBe("both AGM and Level 11: Finance");
  });

  it("cannot be mixed up: a requester code is not an approver code, and the other way round", () => {
    expect(isApproverToken("website")).toBe(false);
    expect(isApproverToken("dept:RPT")).toBe(false);
    expect(isRequesterToken("agm")).toBe(false);
    expect(isRequesterToken("dept_head")).toBe(false);
    expect(isRequesterToken("level:9")).toBe(true);
    expect(isApproverToken("level:9")).toBe(true);
  });

  it("are cleaned: only valid ones, each once", () => {
    expect(cleanTokens(["agm", "agm", "nope", 5, " md "], isApproverToken)).toEqual(["agm", "md"]);
    // A "both" choice has one written form, so the same two together are not listed twice, and a broken one is dropped.
    expect(cleanTokens(["level:11+level:10", "level:10+level:11", "level:10+level:10"], isApproverToken)).toEqual(["level:10+level:11"]);
  });
});

describe("who approves", () => {
  const holders = new Map([[4, ["u-hod"]], [11, ["u-fin1", "u-fin2"]]]);
  const d = dir({ levelHolders: holders, heads: new Map([["RPL", ["u-head-rpl"]]]), assistants: new Map([["RPL", ["u-asst-rpl"]]]), agm: ["u-agm"], md: [] });

  it("any one of the people the codes point at; nobody for a code that points at no one yet", () => {
    expect(resolveApprovers(["level:11"], {}, d)).toEqual({ userIds: ["u-fin1", "u-fin2"], nobody: [] });
    expect(resolveApprovers(["agm", "md"], {}, d)).toEqual({ userIds: ["u-agm"], nobody: ["md"] });
    expect(resolveApprovers(["level:7"], {}, d)).toEqual({ userIds: [], nobody: ["level:7"] });
  });

  it("'head of the department' follows the department the request is for", () => {
    expect(resolveApprovers(["dept_head"], { deptCode: "RPL" }, d).userIds).toEqual(["u-head-rpl"]);
    expect(resolveApprovers(["dept_assistant"], { deptCode: "RPL" }, d).userIds).toEqual(["u-asst-rpl"]);
    expect(resolveApprovers(["dept_head"], { deptCode: "ENV" }, d)).toEqual({ userIds: [], nobody: ["dept_head"] });
    expect(resolveApprovers(["dept_head"], {}, d)).toEqual({ userIds: [], nobody: ["dept_head"] });
    expect(resolveApprovers(["head_of:RPL", "level:4"], { deptCode: "ENV" }, d).userIds.sort()).toEqual(["u-head-rpl", "u-hod"]);
  });

  it("a \"both\" choice asks everyone in its parts, and warns about each part nobody holds", () => {
    const d2 = dir({ levelHolders: new Map([[10, ["u-admin"]]]), agm: ["u-agm"] });
    expect(resolveApprovers(["agm", "level:10+level:11"], {}, d2)).toEqual({ userIds: ["u-agm", "u-admin"], nobody: ["level:11"] });
    expect(nobodyMessage(["level:11"])).toBe("Nobody is assigned yet: Level 11: Finance.");
  });

  it("a person who holds several levels is one person, once", () => {
    const both = dir({ levelHolders: new Map([[2, ["u-1"]], [3, ["u-1"]]]) });
    expect(resolveApprovers(["level:2", "level:3"], {}, both).userIds).toEqual(["u-1"]);
  });

  describe("is a step approved? (any one choice is enough; a \"both\" choice needs two different people)", () => {
    const row17 = ["agm", "level:10+level:11"];
    const d3 = dir({ levelHolders: new Map([[10, ["u-admin"]], [11, ["u-fin", "u-both"]]]), agm: ["u-agm"] });
    const d4 = dir({ levelHolders: new Map([[10, ["u-both"]], [11, ["u-both"]]]), agm: ["u-agm"] });
    it("the AGM alone is enough", () => expect(isApproved(row17, ["u-agm"], {}, d3)).toBe(true));
    it("Admin alone is not enough, and neither is Accounts alone", () => {
      expect(isApproved(row17, ["u-admin"], {}, d3)).toBe(false);
      expect(isApproved(row17, ["u-fin"], {}, d3)).toBe(false);
    });
    it("Admin and Accounts together are enough", () => expect(isApproved(row17, ["u-admin", "u-fin"], {}, d3)).toBe(true));
    it("one person who holds both levels counts once, so is not enough", () => {
      expect(isApproved(row17, ["u-both"], {}, d4)).toBe(false);
      expect(isApproved(row17, ["u-both", "u-agm"], {}, d4)).toBe(true); // the AGM's own choice
    });
    it("nobody approved, or someone not named, is not enough", () => {
      expect(isApproved(row17, [], {}, d3)).toBe(false);
      expect(isApproved(row17, ["u-stranger"], {}, d3)).toBe(false);
      expect(isApproved([], ["u-agm"], {}, d3)).toBe(false);
    });
    it("a plain 'any one of these' cell: one of them is enough", () => expect(isApproved(["agm", "md"], ["u-md"], {}, dir({ agm: ["u-agm"], md: ["u-md"] }))).toBe(true));
  });

  it("says who is missing in plain words", () => {
    expect(nobodyMessage(["md", "level:7"])).toBe("Nobody is assigned yet: MD, Level 7: Material Planning.");
  });

  it("may a person ask? by a level they hold, a department they are in, or the website", () => {
    const row = APPROVAL_RULES.find((r) => r.key === "training_program")!;
    expect(mayRequest(row.requestedBy, { levels: [], deptCodes: ["SKILL"] })).toBe(true);
    expect(mayRequest(row.requestedBy, { levels: [4], deptCodes: ["RPT"] })).toBe(false);
    const hall = APPROVAL_RULES.find((r) => r.key === "hall_booking")!;
    expect(mayRequest(hall.requestedBy, { levels: [], deptCodes: [], viaWebsite: true })).toBe(true);
    expect(mayRequest(hall.requestedBy, { levels: [10], deptCodes: [] })).toBe(true);
    expect(mayRequest(hall.requestedBy, { levels: [4], deptCodes: [] })).toBe(false);
  });
});
