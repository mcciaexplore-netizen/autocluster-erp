import { describe, expect, it } from "vitest";
import { waitsForUpload } from "./upload-wait";

const b = (label: string, more: { role?: string; opens?: boolean } = {}) => ({ label, role: more.role ?? null, opens: more.opens ?? false });

describe("buttons while a file is uploading", () => {
  it("anything that could save waits", () => {
    for (const l of ["Save", "Save and give a challan number", "Save and send for approval", "Confirm and number it", "Record delivery", "Ask 2 vendors"]) expect(waitsForUpload(b(l))).toBe(true);
  });
  it("leaving, closing and taking off never wait", () => {
    for (const l of ["Cancel", "Close", " Remove ", "Remove this row", "Dismiss report.pdf", "Go back"]) expect(waitsForUpload(b(l))).toBe(false);
  });
  it("a tab, a list and a menu never wait", () => {
    expect(waitsForUpload(b("Details", { role: "tab" }))).toBe(false);
    expect(waitsForUpload(b("Choose", { role: "combobox" }))).toBe(false);
    expect(waitsForUpload(b("Demo Store", { opens: true }))).toBe(false);
  });
});
