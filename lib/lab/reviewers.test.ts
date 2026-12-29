import { describe, expect, it } from "vitest";
import { CHOOSE_REVIEWER, defaultReviewer, NO_REVIEWER, pickReviewer, WRONG_REVIEWER, type ReviewerChoice } from "./reviewers";

const asst: ReviewerChoice = { id: "a1", name: "Demo Assistant", kind: "ASSISTANT" };
const asst2: ReviewerChoice = { id: "a2", name: "Demo Assistant Two", kind: "ASSISTANT" };
const head: ReviewerChoice = { id: "h1", name: "Demo Head", kind: "HEAD" };

describe("who a test report's reviewer is (Issue #106)", () => {
  it("nobody is picked beforehand unless the department has exactly one Assistant Manager who may review", () => {
    expect(defaultReviewer([asst, head])).toBe("a1");
    expect(defaultReviewer([asst, asst2, head])).toBeNull();
    expect(defaultReviewer([head])).toBeNull(); // a head alone is not an obvious pick: a person has to choose
    expect(defaultReviewer([])).toBeNull();
  });

  it("the reviewer asked for must be on the list; with nobody asked, the obvious pick is used, otherwise a plain sentence says what to do", () => {
    expect(pickReviewer([asst, head], "h1")).toEqual({ id: "h1", name: "Demo Head" });
    expect(pickReviewer([asst, head], "someone-else")).toEqual({ problem: WRONG_REVIEWER });
    expect(pickReviewer([asst, head], null)).toEqual({ id: "a1", name: "Demo Assistant" });
    expect(pickReviewer([asst, asst2], "")).toEqual({ problem: CHOOSE_REVIEWER });
    expect(pickReviewer([], "a1")).toEqual({ problem: NO_REVIEWER });
    expect(pickReviewer([], null)).toEqual({ problem: NO_REVIEWER });
  });

  it("the sentences are plain words and do not blame the person", () => {
    for (const t of [NO_REVIEWER, CHOOSE_REVIEWER, WRONG_REVIEWER]) expect(t).not.toMatch(/\b(error|invalid|exception|null|undefined)\b/i);
  });
});
