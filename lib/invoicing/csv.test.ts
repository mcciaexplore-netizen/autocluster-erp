import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("the Dues and TDS files for Excel", () => {
  it("quotes commas, quotes and new lines, and a cell that starts like a formula is never run by Excel", () => {
    expect(toCsv([["Demo, Works", 'say "hi"', "a\nb", 12.5, null]])).toBe('"Demo, Works","say ""hi""","a\nb",12.5,');
    expect(toCsv([["=1+1"]])).not.toMatch(/^"?=/);
  });
});
