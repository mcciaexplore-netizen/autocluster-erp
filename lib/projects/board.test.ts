import { describe, expect, it } from "vitest";
import { ACDRI_PROJECT_STAGES } from "@/lib/crm/acdri-stages";
import {
  byColumnThenOrder, columnOfProject, columnOfStage, currentStepOf, DEFAULT_COLUMN_OF_KEY, DEFAULT_COLUMNS, mayActOnStep, ownerLabel, ownerLevelsOf, peopleOfStep, stepsFor, stepsToReopen, type Actor, type StageLike,
} from "./board";

const cols = DEFAULT_COLUMNS;
const stage = (key: string, sortOrder: number, path = "ALL", boardColumn: string | null = null, ownerLevel: number | null = null): StageLike => ({ id: `id-${key}`, key, name: key, sortOrder, path, boardColumn, ownerLevel, ownerUserId: null });

describe("the Project board", () => {
  it("has ACDRI's six columns, then Customer feedback after Payment", () => {
    expect(cols.map((c) => c.name)).toEqual(["Material in", "Planning", "Execution", "Invoice", "Material out", "Payment", "Customer feedback"]);
    expect(cols.map((c) => c.sortOrder)).toEqual([...cols.map((c) => c.sortOrder)].sort((a, b) => a - b));
  });

  it("every default column of a stage is one of the columns", () => {
    const keys = new Set(cols.map((c) => c.key));
    for (const [k, c] of Object.entries(DEFAULT_COLUMN_OF_KEY)) expect(keys.has(c), `${k} -> ${c}`).toBe(true);
  });

  it("a stage's column is the one chosen in Settings; '' means on purpose none; unchosen falls back to the default of its key", () => {
    expect(columnOfStage({ key: "planning", boardColumn: "payment" })).toBe("payment");
    expect(columnOfStage({ key: "planning", boardColumn: "" })).toBeNull();
    expect(columnOfStage({ key: "planning", boardColumn: null })).toBe("planning");
    expect(columnOfStage({ key: "os_purchase_request", boardColumn: null })).toBeNull();
    expect(columnOfStage({ key: null, boardColumn: null })).toBeNull();
  });

  it("ACDRI's stages: an in-house job has no outsourced-only steps; an outsourced job adds the vendor steps", () => {
    const all = ACDRI_PROJECT_STAGES.map((s, i) => stage(s.key, (i + 1) * 10, s.path));
    all.push(stage("os_work_at_vendor", 155, "OUTSOURCED"));
    const inHouse = stepsFor(all, false, cols).map((s) => s.key);
    const outsourced = stepsFor(all, true, cols).map((s) => s.key);
    expect(inHouse).not.toContain("os_vendor_po");
    expect(outsourced).toEqual(expect.arrayContaining(["os_vendor_po", "os_material_dispatch", "os_work_at_vendor", "os_grn"]));
    expect(inHouse.length).toBeLessThan(outsourced.length);
    // early purchase steps are Purchase's own work, not board steps
    expect(outsourced).not.toContain("os_purchase_request");
  });

  it("steps are ordered by column from left to right, then by their order in the list", () => {
    const list = [stage("invoice", 10), stage("planning", 20), stage("material_in", 30), stage("execution", 5)];
    expect(stepsFor(list, false, cols).map((s) => s.key)).toEqual(["material_in", "planning", "execution", "invoice"]);
    expect([...list].sort(byColumnThenOrder(cols)).map((s) => s.key)).toEqual(["material_in", "planning", "execution", "invoice"]);
  });

  it("a step whose column was deleted is not on the board", () => {
    expect(stepsFor([stage("planning", 1, "ALL", "gone")], false, cols)).toEqual([]);
  });

  it("the current step is the first one still pending, and the project sits in that step's column", () => {
    const steps = [
      { stageId: "a", status: "DONE", column: "material_in" },
      { stageId: "b", status: "PENDING", column: "planning" },
      { stageId: "c", status: "PENDING", column: "execution" },
    ];
    expect(currentStepOf(steps)?.stageId).toBe("b");
    expect(columnOfProject(steps, cols)).toBe("planning");
    expect(columnOfProject(steps.map((s) => ({ ...s, status: "DONE" })), cols)).toBe("execution");
    expect(columnOfProject([], cols)).toBe("feedback");
    expect(currentStepOf(steps.map((s) => ({ ...s, status: "DONE" })))).toBeNull();
  });

  it("moving back resets that step and every step after it", () => {
    const steps = ["a", "b", "c", "d"].map((stageId) => ({ stageId, status: "DONE" }));
    expect(stepsToReopen(steps, "c").map((s) => s.stageId)).toEqual(["c", "d"]);
    expect(stepsToReopen(steps, "zzz")).toEqual([]);
  });

  describe("who may mark a step done", () => {
    const me: Actor = { userId: "u1", levels: [7], deptCodes: ["ENV"] };
    it("the named person, or anyone at the owner level", () => {
      expect(mayActOnStep({ ownerLevel: 7, ownerUserId: null }, me, ["MEC"])).toBe(true);
      expect(mayActOnStep({ ownerLevel: 9, ownerUserId: null }, me, ["MEC"])).toBe(false);
      expect(mayActOnStep({ ownerLevel: 9, ownerUserId: "u1" }, me, [])).toBe(true);
      expect(mayActOnStep({ ownerLevel: 9, ownerUserId: "someone-else" }, me, [])).toBe(false);
    });
    it("levels 4 to 6 only for projects of their own departments", () => {
      const hod: Actor = { userId: "u2", levels: [4], deptCodes: ["ENV"] };
      expect(mayActOnStep({ ownerLevel: 4, ownerUserId: null }, hod, ["ENV", "MEC"])).toBe(true);
      expect(mayActOnStep({ ownerLevel: 4, ownerUserId: null }, hod, ["MEC"])).toBe(false);
    });
    it("a step with no owner at all is for anyone who may work on steps", () => {
      expect(mayActOnStep({ ownerLevel: null, ownerUserId: null }, me, [])).toBe(true);
    });

    describe("a step with several owner levels (Issue #107: Invoice is for Level 3 and Level 11)", () => {
      const invoice = { ownerLevel: 3, ownerLevels: [3, 11], ownerUserId: null };
      const at = (level: number): Actor => ({ userId: `u-${level}`, levels: [level], deptCodes: [] });
      it("anyone holding any of the levels may act; anyone else may not", () => {
        expect(mayActOnStep(invoice, at(3), [])).toBe(true);
        expect(mayActOnStep(invoice, at(11), [])).toBe(true);
        expect(mayActOnStep(invoice, at(1), [])).toBe(false);
        expect(mayActOnStep(invoice, at(4), ["ENV"])).toBe(false);
        expect(mayActOnStep(invoice, { userId: "u-x", levels: [1, 11], deptCodes: [] }, [])).toBe(true);
      });
      it("the department rule is per level: a department level needs the project's department, another level does not", () => {
        const mixed = { ownerLevel: 4, ownerLevels: [4, 7], ownerUserId: null };
        const hodOfOther: Actor = { userId: "h", levels: [4], deptCodes: ["MEC"] };
        const hodOfOwn: Actor = { userId: "h2", levels: [4], deptCodes: ["ENV"] };
        expect(mayActOnStep(mixed, hodOfOther, ["ENV"])).toBe(false);
        expect(mayActOnStep(mixed, hodOfOwn, ["ENV"])).toBe(true);
        expect(mayActOnStep(mixed, { userId: "m", levels: [7], deptCodes: [] }, ["ENV"])).toBe(true);
        expect(mayActOnStep(mixed, { userId: "both", levels: [4, 7], deptCodes: ["MEC"] }, ["ENV"])).toBe(true);
      });
      it("a named person still may, and an empty list falls back to the one older owner level", () => {
        expect(mayActOnStep({ ...invoice, ownerUserId: "named" }, { userId: "named", levels: [], deptCodes: [] }, [])).toBe(true);
        expect(mayActOnStep({ ownerLevel: 3, ownerLevels: [], ownerUserId: null }, at(3), [])).toBe(true);
        expect(mayActOnStep({ ownerLevel: 3, ownerLevels: [], ownerUserId: null }, at(11), [])).toBe(false);
        expect(mayActOnStep({ ownerLevel: 3, ownerUserId: null }, at(3), [])).toBe(true); // no list at all
        expect(mayActOnStep({ ownerLevel: null, ownerLevels: [], ownerUserId: null }, at(1), [])).toBe(true); // no owner at all
      });
    });
  });

  describe("the owner levels of a step", () => {
    it("the list when it has any (sorted, each once), otherwise the one older level, otherwise none", () => {
      expect(ownerLevelsOf({ ownerLevel: 3, ownerLevels: [11, 3, 11] })).toEqual([3, 11]);
      expect(ownerLevelsOf({ ownerLevel: 3, ownerLevels: [] })).toEqual([3]);
      expect(ownerLevelsOf({ ownerLevel: 3, ownerLevels: null })).toEqual([3]);
      expect(ownerLevelsOf({ ownerLevel: 3 })).toEqual([3]);
      expect(ownerLevelsOf({ ownerLevel: null, ownerLevels: [] })).toEqual([]);
    });
    it("the step line names every level, then the named person if there is one", () => {
      const names = new Map([["u1", "Demo Person"]]);
      expect(ownerLabel({ ownerLevel: 3, ownerLevels: [3, 11], ownerUserId: null }, names)).toBe("Level 3: ERP / Sales Order, Level 11: Finance");
      expect(ownerLabel({ ownerLevel: 7, ownerLevels: [], ownerUserId: null }, names)).toBe("Level 7: Material Planning");
      expect(ownerLabel({ ownerLevel: 3, ownerLevels: [3, 11], ownerUserId: "u1" }, names)).toBe("Demo Person (ERP / Sales Order, Finance)");
      expect(ownerLabel({ ownerLevel: null, ownerLevels: [], ownerUserId: "u1" }, names)).toBe("Demo Person");
      expect(ownerLabel({ ownerLevel: null, ownerLevels: [], ownerUserId: null }, names)).toBe("Anyone who works on steps");
    });
  });

  describe("the people a step is waiting for (the board's person filter)", () => {
    const holders = new Map<number, readonly string[]>([[6, ["rohan", "other-dept-exec"]], [8, ["sanjay"]], [4, ["head-env", "head-mec"]]]);
    const envPeople = new Set(["head-env", "rohan"]);
    it("holders of a level that is not limited to departments are all in", () => {
      expect(peopleOfStep({ ownerLevel: 8, ownerUserId: null }, holders, envPeople)).toEqual(["sanjay"]);
    });
    it("levels 4 to 6: only the holders who belong to the project's departments", () => {
      expect(peopleOfStep({ ownerLevel: 6, ownerUserId: null }, holders, envPeople)).toEqual(["rohan"]);
      expect(peopleOfStep({ ownerLevel: 4, ownerUserId: null }, holders, envPeople)).toEqual(["head-env"]);
    });
    it("several owner levels: the holders of every one, each limited to departments only where that level is (Issue #107)", () => {
      expect(peopleOfStep({ ownerLevel: 8, ownerLevels: [8, 4], ownerUserId: null }, holders, envPeople).sort()).toEqual(["head-env", "sanjay"]);
      expect(peopleOfStep({ ownerLevel: 6, ownerLevels: [4, 6], ownerUserId: null }, holders, envPeople).sort()).toEqual(["head-env", "rohan"]);
      expect(peopleOfStep({ ownerLevel: 8, ownerLevels: [], ownerUserId: null }, holders, envPeople)).toEqual(["sanjay"]);
    });
    it("a named person is in, with the holders of the level; a step with no owner waits for nobody in particular", () => {
      expect(peopleOfStep({ ownerLevel: 8, ownerUserId: "vikram" }, holders, envPeople).sort()).toEqual(["sanjay", "vikram"]);
      expect(peopleOfStep({ ownerLevel: null, ownerUserId: null }, holders, envPeople)).toEqual([]);
    });
  });
});

describe("the whole job with a vendor", () => {
  it("leaves out the lab's own steps, but keeps packing and a lab step that is already done", async () => {
    const { withoutLabSteps } = await import("./board");
    const steps = ["material_in", "planning", "execution", "raw_data_sheet", "quality_check", "material_packing", null].map((key) => ({ key, status: key === "planning" ? "DONE" : "PENDING" }));
    expect(withoutLabSteps(steps, true).map((x) => x.key)).toEqual(["material_in", "planning", "material_packing", null]);
    expect(withoutLabSteps(steps, false)).toHaveLength(7);
  });
});
