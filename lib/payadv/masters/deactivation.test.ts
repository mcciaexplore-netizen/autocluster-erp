import { describe, expect, it } from "vitest";
import { IN_PROGRESS_STATUS, inProgressWarning } from "./deactivation";

describe("inProgressWarning (the original wording)", () => {
  it("names the staff member case", () => {
    expect(inProgressWarning("staff", 2)).toBe("This staff member has 2 submission(s) still in progress that depend on them - deactivating won't affect those submissions, but confirm you want to proceed.");
  });
  it("names the authority case", () => {
    expect(inProgressWarning("authority", 1)).toBe("This authority has 1 submission(s) still in progress that depend on them - deactivating won't affect those submissions, but confirm you want to proceed.");
  });
  it("in progress means SUBMITTED", () => expect(IN_PROGRESS_STATUS).toBe("SUBMITTED"));
});
