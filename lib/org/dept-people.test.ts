import { describe, expect, it } from "vitest";
import { reasonIfNeeded, withReason } from "@/lib/reason";
import { deptPeopleNeedReason, leadersNeedReason, personNeedsReason } from "./dept-people";

const none = { head: null, assistants: [] as string[] };

describe("when a department's people need a reason", () => {
  it("not for filling an empty place the first time", () => {
    expect(deptPeopleNeedReason(none, { head: "a", assistants: [] })).toBe(false);
    expect(deptPeopleNeedReason(none, { head: "a", assistants: ["b", "c"] })).toBe(false);
    expect(deptPeopleNeedReason({ head: "a", assistants: [] }, { head: "a", assistants: ["b"] })).toBe(false);
    expect(deptPeopleNeedReason({ head: null, assistants: ["b"] }, { head: "a", assistants: ["b"] })).toBe(false);
    expect(deptPeopleNeedReason({ head: "a", assistants: ["b", "c"] }, { head: "a", assistants: ["c", "b"] })).toBe(false); // nothing changed
  });
  it("for changing or removing somebody already there", () => {
    const now = { head: "a", assistants: ["b"] };
    for (const next of [{ head: "x", assistants: ["b"] }, { head: null, assistants: ["b"] }, { head: "a", assistants: [] }, { head: "a", assistants: ["x"] }, { head: "a", assistants: ["b", "c"] }]) expect(deptPeopleNeedReason(now, next)).toBe(true);
  });
  it("a place for one person (HR & Admin head, alternate signatory): the first one no, a change or removal yes", () => {
    expect(personNeedsReason(null, "a")).toBe(false);
    expect(personNeedsReason("a", "a")).toBe(false);
    expect(personNeedsReason("a", "b")).toBe(true);
    expect(personNeedsReason("a", null)).toBe(true);
  });
  it("the AGM and the MD: each on its own", () => {
    expect(leadersNeedReason({ AGM: [], MD: [] }, { AGM: ["a", "b"], MD: ["c"] })).toBe(false);
    expect(leadersNeedReason({ AGM: ["a"], MD: [] }, { AGM: ["a"], MD: ["c"] })).toBe(false);
    for (const next of [{ AGM: ["x"], MD: ["c"] }, { AGM: [], MD: ["c"] }, { AGM: ["a", "b"], MD: ["c"] }]) expect(leadersNeedReason({ AGM: ["a"], MD: [] }, next)).toBe(true);
  });
  it("a reason typed although none is needed is kept; a missing one adds nothing to the sentence", () => {
    expect(reasonIfNeeded(false, " As per the  chart ")).toEqual({ ok: true, reason: "As per the chart" });
    expect(reasonIfNeeded(false, undefined)).toEqual({ ok: true, reason: null });
    expect(reasonIfNeeded(true, "")).toMatchObject({ ok: false });
    expect(withReason("Done.", null)).toBe("Done.");
  });
});
