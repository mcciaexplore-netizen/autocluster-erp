import { describe, expect, it } from "vitest";
import { z } from "zod";
import "@/lib/plain-limits";
import { fieldWords, tooLongMessage } from "@/lib/plain-limits";
import { leadFormSchema, EMPTY_LEAD_FORM } from "@/lib/validation/lead";
import { customerDetailsSchema } from "@/lib/validation/customer";

const first = (r: { success: boolean; error?: z.ZodError }) => r.error?.issues[0]?.message ?? "";

describe("a text that is too long is said in plain words (issue #38)", () => {
  it("a limit with no message of its own says how many letters, for which field", () => {
    const schema = z.object({ companyName: z.string().max(200), notes: z.string().max(5000), addressLine1: z.string().max(10) });
    expect(first(schema.safeParse({ companyName: "x".repeat(201), notes: "", addressLine1: "" }))).toBe("Please keep the company name to 200 letters or fewer.");
    expect(first(schema.safeParse({ companyName: "", notes: "x".repeat(5001), addressLine1: "" }))).toBe("Please keep the details to 5,000 letters or fewer.");
    expect(first(schema.safeParse({ companyName: "", notes: "", addressLine1: "x".repeat(11) }))).toBe("Please keep the first address line to 10 letters or fewer.");
  });

  it("never shows zod's own English for a limit, whatever the field is called", () => {
    const m = first(z.object({ someOtherField: z.string().max(3) }).safeParse({ someOtherField: "abcd" }));
    expect(m).toBe("Please keep the some other field to 3 letters or fewer.");
    expect(m).not.toMatch(/too big|expected|<=/i);
    expect(first(z.object({ tags: z.array(z.string()).max(2) }).safeParse({ tags: ["a", "b", "c"] }))).toBe("Please keep the tags to 2 items or fewer.");
  });

  it("a schema's own message is kept, and other problems are left as they were", () => {
    expect(first(z.string().max(3, { message: "Keep it short." }).safeParse("abcd"))).toBe("Keep it short.");
    expect(first(z.string().min(2, { message: "Too short, sorry." }).safeParse("a"))).toBe("Too short, sorry.");
    expect(first(z.number().safeParse("x"))).toMatch(/number/i);
  });

  it("the words come from the field's name, an item of a list is skipped", () => {
    expect(fieldWords(["items", 2, "description"])).toBe("the description");
    expect(fieldWords([])).toBe("this text");
    expect(fieldWords(["designation"])).toBe("the designation");
    expect(tooLongMessage(["title"], 200)).toBe("Please keep the title to 200 letters or fewer.");
  });

  it("the enquiry form says it in plain words, in the browser and on the server (same schema)", () => {
    const filled = { ...EMPTY_LEAD_FORM, title: "Salt spray test", sourceId: "s", stageId: "g", companyName: "Demo Works", contactName: "Asha", phone: "9876543210", email: "a@example.com" };
    expect(leadFormSchema.safeParse(filled).success).toBe(true);
    expect(first(leadFormSchema.safeParse({ ...filled, title: "T".repeat(3000) }))).toBe("Please keep the title under 200 characters.");
    expect(first(leadFormSchema.safeParse({ ...filled, companyName: "C".repeat(2000) }))).toBe("Please keep the company name to 200 letters or fewer.");
    expect(first(leadFormSchema.safeParse({ ...filled, contactName: "P".repeat(300) }))).toBe("Please keep the contact person's name to 120 letters or fewer.");
    expect(first(leadFormSchema.safeParse({ ...filled, notes: "N".repeat(20000) }))).toBe("Please keep the details to 5,000 letters or fewer.");
  });

  it("customer details have limits too, in plain words", () => {
    const r = customerDetailsSchema.safeParse({ companyName: "K".repeat(500) });
    expect(r.error?.issues.find((i) => i.path[0] === "companyName")?.message).toBe("Please keep the company name to 200 letters or fewer.");
  });
});
