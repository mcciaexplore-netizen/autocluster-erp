import { describe, expect, it } from "vitest";
import { orgSettingsSchema, readOrgSettings } from "../org-settings";
import { SETTING_FIELDS, SETTING_GROUPS, parseSettingsInput, settingsToForm } from "./settings-fields";

const defaults = settingsToForm(readOrgSettings({}));

describe("organisation settings form", () => {
  it("has a field for every setting, in a group", () => {
    expect(SETTING_FIELDS.map((f) => f.key).sort()).toEqual(Object.keys(orgSettingsSchema.shape).sort());
    expect(SETTING_GROUPS.flatMap((g) => g.keys).sort()).toEqual(Object.keys(orgSettingsSchema.shape).sort());
  });

  it("the limits on the screen are the limits of the schema", () => {
    for (const f of SETTING_FIELDS) {
      if (f.kind !== "number") continue;
      const shape = orgSettingsSchema.shape[f.key];
      expect(shape.safeParse(f.min).success, `${f.key} min`).toBe(true);
      expect(shape.safeParse(f.max).success, `${f.key} max`).toBe(true);
      expect(shape.safeParse(f.min - 1).success, `${f.key} below min`).toBe(false);
      expect(shape.safeParse(f.max + 1).success, `${f.key} above max`).toBe(false);
    }
  });

  it("the defaults pass", () => {
    const r = parseSettingsInput(defaults);
    expect(r.ok && r.settings).toEqual(readOrgSettings({}));
  });

  it("accepts typed numbers and trims text", () => {
    const r = parseSettingsInput({ ...defaults, authorityLinkDays: " 30 ", bulkLimit: 25, emailFromName: "  MCCIA Accounts ", msmeCc: " accounts@mccia.test " });
    expect(r.ok && r.settings).toMatchObject({ authorityLinkDays: 30, bulkLimit: 25, emailFromName: "MCCIA Accounts", msmeCc: "accounts@mccia.test" });
  });

  it("says what is wrong in plain words, per field", () => {
    const r = parseSettingsInput({ ...defaults, authorityLinkDays: "0", editLinkDays: "abc", staleAfterDays: "", bulkLimit: "1.5", maxFileMb: "51", msmeCc: "not an email", emailFromName: "x".repeat(81) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.authorityLinkDays).toMatch(/from 1 to 365/);
    expect(r.errors.editLinkDays).toMatch(/whole number/);
    expect(r.errors.staleAfterDays).toMatch(/enter a number/);
    expect(r.errors.bulkLimit).toMatch(/whole number/);
    expect(r.errors.maxFileMb).toMatch(/from 1 to 50/);
    expect(r.errors.msmeCc).toMatch(/email address/);
    expect(r.errors.emailFromName).toMatch(/under 80/);
    expect(Object.values(r.errors).join(" ")).not.toMatch(/expected|Too big|Invalid/i);
  });
});
