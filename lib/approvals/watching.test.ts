/**
 * Approval System: watchers (who is told about, and sees, requests they do not decide).
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import * as W from "@/lib/approvals/watching";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

describe("approvals/watching", () => {
  eq("watchers: each form covers its request types (Expenditure both expense forms, Budget its budgets and revisions)",
    () => [W.typesOfForm("hr"), W.typesOfForm("expenditure"), W.typesOfForm("budget"), W.formOfType("expenditure_small"), W.formOfType("expenditure_large"), W.formOfType("hr"), W.formOfType("budget")],
    [["hr"], ["expenditure_large", "expenditure_small"], ["budget"], "expenditure", "expenditure", "hr", "budget"]);
  const HR = { form: "hr", categoryId: null } as const, BUD = { form: "budget", categoryId: null } as const;
  const EXP_ALL = { form: "expenditure", categoryId: null } as const, EXP_ADMIN = { form: "expenditure", categoryId: "cat-admin" } as const, EXP_EVENT = { form: "expenditure", categoryId: "cat-event" } as const;
  eq("watchers: a watcher sees only what their rules match: HR and Budget all of them; Expenditure all, or only the categories named", () => [
    W.rulesMatch([HR], "hr", null), W.rulesMatch([HR], "budget", null), W.rulesMatch([BUD], "budget", null),
    W.rulesMatch([EXP_ALL], "expenditure_small", "cat-x"), W.rulesMatch([EXP_ALL], "expenditure_large", null),
    W.rulesMatch([EXP_ADMIN, EXP_EVENT], "expenditure_large", "cat-event"), W.rulesMatch([EXP_ADMIN, EXP_EVENT], "expenditure_small", "cat-admin"),
    W.rulesMatch([EXP_ADMIN], "expenditure_large", "cat-other"), W.rulesMatch([EXP_ADMIN], "expenditure_large", null), W.rulesMatch([EXP_ADMIN], "hr", null), W.rulesMatch([], "hr", null),
  ], [true, false, true, true, true, true, true, false, false, false, false]);
  const RAJ = { form: null, categoryId: null, watchedUserId: "u-raj" } as const;
  eq("watchers: a user rule matches every type from that person, and only from them", () => [
    W.rulesMatch([RAJ], "hr", null, "u-raj"), W.rulesMatch([RAJ], "budget", null, "u-raj"), W.rulesMatch([RAJ], "expenditure_small", "cat-x", "u-raj"),
    W.rulesMatch([RAJ], "hr", null, "u-other"), W.rulesMatch([RAJ], "hr", null), W.rulesMatch([RAJ, EXP_ADMIN], "expenditure_large", "cat-admin", "u-other"),
    W.isUserRule(RAJ), W.isUserRule(HR),
  ], [true, true, true, false, false, true, true, false]);
  eq("watchers: only Expenditure rules have categories", () => W.WATCH_FORMS.map(W.formHasCategories), [false, true, false]);
  eq("watchers: a new request tells each watcher once, never the person who raised it nor the approver already told", () => [
    W.watcherRecipients(["a", "b", "a", "r", "x"], "r", ["x"]), W.watcherRecipients([], "r", ["x"]), W.watcherRecipients(["x"], "r", ["x"]),
  ], [["a", "b"], [], []]);
  eq("watchers: the notice names the person and the form", () => [W.watcherNoticeTitle("Asha Rao", "expenditure_large"), W.watcherNoticeTitle("Asha Rao", "hr"), W.watcherNoticeTitle("Asha Rao", "budget")],
    ["Asha Rao submitted a new Expenditure request", "Asha Rao submitted a new HR request", "Asha Rao submitted a new Budget request"]);
  eq("watchers: All Approvals is one list", () => [W.isWatchingPath(["watching", "all"]), W.isWatchingPath(["watching", "hr"]), W.isWatchingPath(["watching"]), W.WATCHING_HREF], [true, false, false, "/approvals/watching/all"]);
});
