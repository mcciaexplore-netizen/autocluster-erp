import { describe, expect, it } from "vitest";
import { ACDRI_PROJECT_STAGES } from "@/lib/crm/acdri-stages";
import {
  byColumnThenOrder, columnOfProject, columnOfStage, currentStepOf, DEFAULT_COLUMN_OF_KEY, DEFAULT_COLUMNS, mayActOnStep, peopleOfStep, stepsFor, stepsToReopen, type Actor, type StageLike,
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
    it("a named person is in, with the holders of the level; a step with no owner waits for nobody in particular", () => {
      expect(peopleOfStep({ ownerLevel: 8, ownerUserId: "vikram" }, holders, envPeople).sort()).toEqual(["sanjay", "vikram"]);
      expect(peopleOfStep({ ownerLevel: null, ownerUserId: null }, holders, envPeople)).toEqual([]);
    });
  });
});
