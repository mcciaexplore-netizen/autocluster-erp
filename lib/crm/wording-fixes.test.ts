import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NEED_EMAIL, NEED_MOBILE } from "@/lib/crm/companies";
import { EMERGENCY_LIMIT_MAX, EMERGENCY_LIMIT_PROBLEM, emergencyLimitFromText } from "@/lib/org/limits";
import { EMPTY_LEAD_FORM, leadFormSchema } from "@/lib/validation/lead";

const filled = { ...EMPTY_LEAD_FORM, title: "Salt spray test", sourceId: "s", stageId: "g", companyName: "Demo Works", contactName: "Asha", phone: "9876543210", email: "a@example.com" };
const issues = (over: object) => {
  const r = leadFormSchema.safeParse({ ...filled, ...over });
  return r.success ? [] : r.error.issues.map((i) => [String(i.path[0]), i.message]);
};

describe("wording on forms (issue #39)", () => {
  it("an empty enquiry form says what is missing, the mobile number and the email address, each on its own box", () => {
    expect(issues({ phone: "", email: "" })).toEqual([["phone", NEED_MOBILE], ["email", NEED_EMAIL]]);
    expect(NEED_MOBILE).toMatch(/mobile number/i);
    expect(NEED_EMAIL).toMatch(/email address/i);
    // Nothing says "or" and "at least one" any more.
    expect(readFileSync("lib/validation/lead.ts", "utf8")).not.toMatch(/mobile number or an email address/);
  });

  it("with one of them given, the schema says nothing (the form's own check names the one that is missing)", () => {
    expect(issues({ phone: "", email: "a@example.com" })).toEqual([]);
    expect(issues({ phone: "9876543210", email: "" })).toEqual([]);
  });

  it("the lost dialog asks 'Why?' and needs the note as soon as Other is chosen, and says so under the box", () => {
    const src = readFileSync("components/crm/lost-dialog.tsx", "utf8");
    expect(src).toContain('label={other ? "Why?" : "Note"}');
    expect(src).toContain("required={other}");
    expect(src).toContain("optional={!other}");
    expect(src).toContain("isOtherName(reasons.find((r) => r.id === reasonId)?.name)");
    expect(src).toMatch(/noteError/);
  });

  it("other amounts a person types have a sensible top too (a quotation rate, a venue payment), with a plain message", () => {
    const quotations = readFileSync("lib/actions/quotations.ts", "utf8");
    expect(quotations).toMatch(/customRatePaise: z\.number\(\)\.int\(\)\.nonnegative\(\)\.max\(1_000_000_000, \{ message: "That rate is too large/);
    expect(quotations).toContain('message: "That number is too large. Please check it."');
    expect(readFileSync("lib/actions/venue-bookings.ts", "utf8")).toMatch(/amountPaise: z\.number\(\)\.int\(\)\.positive\("Enter the amount received\."\)\.max\(1_000_000_000, "That amount is too large/);
  });

  it("the emergency receipt limit has a top of Rs 10,00,000, said on the page before anyone is asked for a reason", () => {
    expect(EMERGENCY_LIMIT_MAX).toBe(1_000_000);
    expect(EMERGENCY_LIMIT_PROBLEM).toBe("Please enter a whole number of rupees, from 0 to 10,00,000.");
    for (const [text, want] of [["5000", 5000], ["5,000", 5000], [" 10,00,000 ", 1_000_000], ["0", 0], ["1000001", null], ["99999999999999", null], ["99,99,99,99,99,999", null], ["abc", null], ["-5", null], ["", null], ["1e5", null], ["12.5", null]] as const) {
      expect(emergencyLimitFromText(text), JSON.stringify(text)).toBe(want);
    }
    const card = readFileSync("components/settings/organisation/limits-card.tsx", "utf8");
    expect(card).toContain("emergencyLimitFromText(value)");
    expect(card.indexOf("EMERGENCY_LIMIT_PROBLEM")).toBeLessThan(card.indexOf("askReason(")); // refused before the reason box opens
  });
});
