import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { HISTORY_KINDS, isHistoryKind } from "./history";

describe("the History pop-up's kinds of record", () => {
  it("each needs a real permission, and a name for the title", () => {
    for (const [kind, k] of Object.entries(HISTORY_KINDS)) {
      expect(k.perms.length, kind).toBeGreaterThan(0);
      for (const p of k.perms) expect(ALL_PERMISSIONS, `${kind}: ${p}`).toContain(p);
      expect(k.label.length, kind).toBeGreaterThan(2);
    }
  });

  it("know the Organisation kinds, and refuse any other (a module adds its own kind when it uses the pop-up)", () => {
    for (const k of ["approval_rule", "department", "org_leaders", "org_setting"]) expect(isHistoryKind(k), k).toBe(true);
    for (const k of ["lead", "quotation", "", "toString", "__proto__", "constructor"]) expect(isHistoryKind(k), k).toBe(false);
  });

  it("the kinds are the ones the Organisation actions write to the Activity log", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("lib/actions/org.ts", "utf8");
    for (const k of Object.keys(HISTORY_KINDS)) expect(src, k).toContain(`entityType: "${k}"`);
  });
});
