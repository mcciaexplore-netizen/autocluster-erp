/**
 * Approval System: the list screens (what each list shows and which buttons it has).
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 * A few assertions also touch the manifest (appForType, parseReviewPath, parseRecommendationPath); they are kept here because the screen is what they test.
 */
import { describe, expect, it } from "vitest";
import { appForType, parseRecommendationPath, parseReviewPath } from "@/lib/approvals/approvals.manifest";
import { recommendationScreen, resolveScreen, reviewScreen, screenFor } from "@/lib/approvals/screens";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

describe("approvals/screens: the Expenditure lists", () => {
  eq("screens: 'expenses/pending' is each approver's own list (only what waits for them, decided in place) and 'expenses/waiting' is the list of every pending small expense", () => [screenFor(["expenses", "pending"])?.waitingForMe, screenFor(["expenses", "pending"])?.quickDecide, screenFor(["expenses", "waiting"])?.waitingForMe, screenFor(["expenses", "waiting"])?.statuses, screenFor(["expenses", "waiting"])?.types], [true, true, undefined, ["pending"], ["expenditure_small"]]);
});

describe("approvals/screens: the HR and Expenditure places under Approval System, each with Pending, Approved and Rejected", () => {
  eq("review: for an approver, Pending is what waits for them, with Approve and Reject on each row", () => [reviewScreen("hr", "pending", true).waitingForMe, reviewScreen("hr", "pending", true).quickDecide, reviewScreen("hr", "pending", true).types, reviewScreen("expenditure", "pending", true).types], [true, true, ["hr"], ["expenditure_large", "expenditure_small"]]);
  eq("review: for an approver, Approved and Rejected are what they approved and what they rejected", () => [reviewScreen("hr", "approved", true).approvedByMe, reviewScreen("hr", "rejected", true).rejectedByMe, reviewScreen("hr", "approved", true).statuses], [true, true, undefined]);
  eq("review: for someone who only oversees, the three lists are every request of that kind by its status, with no buttons", () => [reviewScreen("expenditure", "pending", false).statuses, reviewScreen("expenditure", "approved", false).statuses, reviewScreen("expenditure", "rejected", false).statuses, reviewScreen("expenditure", "pending", false).quickDecide ?? false, reviewScreen("expenditure", "pending", false).waitingForMe ?? false], [["pending"], ["approved"], ["rejected"], false, false]);
  eq("review: a path resolves to its list, and the fixed lists still resolve", () => [resolveScreen(["review", "hr", "approved"], true)?.title, resolveScreen(["inbox"], true)?.title, resolveScreen(["review", "nope", "approved"], true)], ["Approved", "Recommended Queue", undefined]);
  eq("review: what was recommended to the DG is everything that reached their step, with the buttons on what waits", () => [recommendationScreen("hr").reachedMe, recommendationScreen("hr").quickDecide, recommendationScreen("hr").statuses, recommendationScreen("hr").types, recommendationScreen("expenditure").types, resolveScreen(["review", "recommendation", "expenditure"], true)?.reachedMe], [true, true, undefined, ["hr"], ["expenditure_large", "expenditure_small"], true]);
});

describe("approvals/screens: Budget, the third place, decided by whoever the requester picked, and never recommended on to the DG", () => {
  eq("review: Budget is a place with Pending, Approved and Rejected; the DG's Recommended tabs stay HR and Expenditure", () => [parseReviewPath(["review", "budget", "pending"]), parseRecommendationPath(["review", "recommendation", "budget"]), reviewScreen("budget", "pending", true).types, reviewScreen("budget", "pending", true).quickDecide, reviewScreen("budget", "pending", true).categories], [{ key: "budget", tab: "pending" }, null, ["budget"], true, "none"]);
  eq("budget: a budget belongs to HR Approval, and its lists resolve (with no category filter)", () => [appForType("budget"), screenFor(["budget", "all"])?.types, screenFor(["budget", "pending"])?.statuses, screenFor(["budget", "all"])?.categories], ["hr", ["budget"], ["pending"], "none"]);
});

describe("approvals/screens: expense branch", () => {
  eq("expense branch: All Approvals shows the Branch column and filter", () => [resolveScreen(["watching", "all"], false)?.branch], [true]);
});
