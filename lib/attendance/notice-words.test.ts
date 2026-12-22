import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { noticeWords } from "@/lib/attendance/notice-words";

describe("Issue #78: the notice period reads in plain English", () => {
  it("one day has 's, more days have s'", () => {
    expect(noticeWords(1)).toBe("1 day's notice");
    expect(noticeWords(2)).toBe("2 days' notice");
    expect(noticeWords(7)).toBe("7 days' notice");
    expect(noticeWords(30)).toBe("30 days' notice");
  });

  it("the Apply leave form, the server message and Settings all use it, and none builds the words by hand", () => {
    for (const file of ["components/attendance/leave/ApplyLeaveForm.tsx", "lib/attendance/leave-rules.ts", "components/attendance/admin/SettingsView.tsx"]) {
      const code = readFileSync(file, "utf8");
      expect(code, file).toContain("noticeWords(");
      expect(code, file).not.toMatch(/day\$\{[^}]*\}' notice|days' notice`/);
    }
  });
});
