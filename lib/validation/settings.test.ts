import { describe, expect, it } from "vitest";
import { crmSettingsSchema, settingsSchema } from "./settings";

describe("Settings > CRM has its own form, separate from General", () => {
  const crm = {
    leadPrefix: "acdri/en",
    leadWhatsappTemplate: "Hello {contact_name}, thank you for your enquiry.",
    leadEmailSubjectTemplate: "Your enquiry",
    leadEmailBodyTemplate: "Dear {contact_name}, thank you for writing to us.",
    quoteCreatedMoveToStageId: "",
  };
  it("takes the five CRM settings, tidied", () => {
    const r = crmSettingsSchema.safeParse(crm);
    expect(r.success).toBe(true);
    expect(crmSettingsSchema.safeParse({ ...crm, quoteCreatedMoveToStageId: "11111111-1111-4111-8111-111111111111" }).success).toBe(true);
  });
  it("refuses a bad prefix, a missing message, or a stage that is not an id, in plain words", () => {
    expect(crmSettingsSchema.safeParse({ ...crm, leadPrefix: "bad prefix!" })).toMatchObject({ success: false });
    expect(crmSettingsSchema.safeParse({ ...crm, leadPrefix: "" })).toMatchObject({ success: false });
    expect(crmSettingsSchema.safeParse({ ...crm, leadWhatsappTemplate: "short" })).toMatchObject({ success: false });
    expect(crmSettingsSchema.safeParse({ ...crm, quoteCreatedMoveToStageId: "not-an-id" })).toMatchObject({ success: false });
  });
  it("the General form no longer asks for any of them", () => {
    for (const k of Object.keys(crm)) expect(Object.keys(settingsSchema.shape), k).not.toContain(k);
  });
});
