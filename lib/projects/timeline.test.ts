import { describe, expect, it } from "vitest";
import { skippedAheadOf } from "./board";
import { CRM_TIMELINE_TYPES, mergeTimeline, promiseState, PROJECT_KIND_LABEL, skippedAheadFrom, type TimelineItem } from "./timeline";

const item = (source: "CRM" | "PROJECT", at: string, summary: string): TimelineItem => ({ source, kind: "X", at, who: "Someone", summary, reason: null, promiseDate: null, special: false, skippedAhead: [] });

describe("the project timeline", () => {
  it("puts the enquiry's story and the project's story in the order things happened", () => {
    const merged = mergeTimeline([item("CRM", "2026-12-01T10:00:00Z", "Enquiry came"), item("CRM", "2026-12-10T10:00:00Z", "Confirmed")], [item("PROJECT", "2026-12-10T10:05:00Z", "Project opened"), item("PROJECT", "2026-12-05T10:00:00Z", "Early event")]);
    expect(merged.map((m) => m.summary)).toEqual(["Enquiry came", "Early event", "Confirmed", "Project opened"]);
  });

  it("keeps stage moves and confirmation from the enquiry, not notes or contact logs", () => {
    expect(CRM_TIMELINE_TYPES).toEqual(expect.arrayContaining(["STAGE", "CONFIRMED", "QUOTATION", "NEGOTIATION"]));
    expect(CRM_TIMELINE_TYPES as readonly string[]).not.toContain("NOTE");
    expect(CRM_TIMELINE_TYPES as readonly string[]).not.toContain("CONTACT");
  });

  it("has plain words for the project's own events", () => {
    for (const k of ["OPENED", "STEP_DONE", "STEP_BACK", "PROMISE", "HOLD", "RESUME", "CANCELLED", "INWARD", "CHALLAN", "DELIVERY", "TEST"]) expect(PROJECT_KIND_LABEL[k], k).toBeTruthy();
  });

  it("says which earlier steps were still waiting when a later step was done (skipped ahead)", () => {
    const steps = [
      { stageId: "a", name: "Material in", status: "DONE" },
      { stageId: "b", name: "Inward register", status: "PENDING" },
      { stageId: "c", name: "Planning", status: "PENDING" },
      { stageId: "d", name: "Execution", status: "PENDING" },
    ];
    expect(skippedAheadOf(steps, "b")).toEqual([]);
    expect(skippedAheadOf(steps, "d")).toEqual(["Inward register", "Planning"]);
    expect(skippedAheadOf(steps, "a")).toEqual([]);
    expect(skippedAheadOf(steps, "nope")).toEqual([]);
    // Steps marked in the same go do not count as skipped.
    expect(skippedAheadOf(steps, "d", new Set(["b", "c"]))).toEqual([]);
    expect(skippedAheadOf(steps, "d", new Set(["b"]))).toEqual(["Planning"]);
  });

  it("reads the skipped-ahead names from a step event and ignores anything else", () => {
    expect(skippedAheadFrom({ skippedAhead: ["Planning", "Material in"] })).toEqual(["Planning", "Material in"]);
    expect(skippedAheadFrom({ skippedAhead: "Planning" })).toEqual([]);
    expect(skippedAheadFrom({ skippedAhead: [1, null, "", "Planning"] })).toEqual(["Planning"]);
    expect(skippedAheadFrom(null)).toEqual([]);
    expect(skippedAheadFrom({})).toEqual([]);
  });

  it("says how the promise date stands", () => {
    expect(promiseState("2026-12-19", null)).toBeNull();
    expect(promiseState("2026-12-19", "2026-12-17")).toEqual({ label: "2 days late", tone: "late" });
    expect(promiseState("2026-12-19", "2026-12-18")).toEqual({ label: "1 day late", tone: "late" });
    expect(promiseState("2026-12-19", "2026-12-19")).toEqual({ label: "Due today", tone: "soon" });
    expect(promiseState("2026-12-19", "2026-12-20")).toEqual({ label: "Due in 1 day", tone: "soon" });
    expect(promiseState("2026-12-19", "2026-12-22")).toEqual({ label: "Due in 3 days", tone: "soon" });
    expect(promiseState("2026-12-19", "2026-12-30")).toEqual({ label: "On time", tone: "ok" });
  });
});
