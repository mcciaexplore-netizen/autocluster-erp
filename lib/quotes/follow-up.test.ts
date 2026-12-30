import { describe, expect, it } from "vitest";
import { followUpDue, followUpNotice } from "./follow-up";

const q = (over = {}) => ({ sentOn: "2026-12-01", remindedOn: null as string | null, validUntil: "2026-12-31", ...over });
describe("follow-up reminders of a sent quotation", () => {
  it("start 3 days after it was sent, then every 7 days", () => {
    expect(followUpDue(q(), "2026-12-03")).toBe(false);
    expect(followUpDue(q(), "2026-12-04")).toBe(true);
    expect(followUpDue(q({ remindedOn: "2026-12-04" }), "2026-12-04")).toBe(false);
    expect(followUpDue(q({ remindedOn: "2026-12-04" }), "2026-12-10")).toBe(false);
    expect(followUpDue(q({ remindedOn: "2026-12-04" }), "2026-12-11")).toBe(true);
  });
  it("stop once the quotation has expired", () => {
    expect(followUpDue(q({ validUntil: "2026-12-04" }), "2026-12-04")).toBe(true);
    expect(followUpDue(q({ validUntil: "2026-12-03" }), "2026-12-04")).toBe(false);
  });
  it("make one notice of everything a person follows up that day, within the bell's limit", () => {
    expect(followUpNotice([{ text: "Quotation A", link: "/a" }])).toEqual({ title: "Follow up with a customer today", body: "Quotation A", link: "/a" });
    expect(followUpNotice([{ text: "A", link: "/a" }, { text: "B", link: "/b" }])).toEqual({ title: "2 follow-ups with customers today", body: "A; B", link: "/a" });
    expect(followUpNotice(Array.from({ length: 60 }, () => ({ text: "Quotation of Demo", link: "/a" }))).body).toHaveLength(500);
  });
});
