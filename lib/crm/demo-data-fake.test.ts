/**
 * Issue #33: demo data must be plainly made up. No demo mobile number may be a real person's, and no demo company may sound like a real
 * group. Every mobile number in the demo scripts (and in the import template's example row) is in the 90001 00000 range, which is plainly
 * a made-up block, and none of the well-known Indian group names appears there.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IMPORT_COLUMNS } from "./import";

const demoScripts = readdirSync("scripts").filter((f) => /^demo-.*\.ts$/.test(f));
const mobile = /(?<![0-9A-Za-z])[6-9][0-9]{9}(?![0-9A-Za-z])/g;
const REAL_GROUPS = ["kalyani", "tata", "bajaj", "mahindra", "kirloskar", "thermax", "cummins", "godrej", "force motors", "bharat forge", "piaggio", "sandvik", "atlas copco", "greaves", "finolex", "ashok leyland", "lumax", "maruti", "bosch", "siemens", "hero motocorp"];

describe("demo data is plainly made up (issue #33)", () => {
  it("there are demo scripts to check", () => {
    expect(demoScripts).toContain("demo-crm3.ts");
    expect(demoScripts).toContain("demo-crm.ts");
  });

  it.each(demoScripts)("%s: every mobile number is in the made-up 90001 00000 block", (file) => {
    const found = readFileSync(`scripts/${file}`, "utf8").match(mobile) ?? [];
    for (const n of found) expect(n.startsWith("90001"), `${file}: ${n}`).toBe(true);
  });

  it.each(demoScripts)("%s: no well-known Indian group is named", (file) => {
    const text = readFileSync(`scripts/${file}`, "utf8").toLowerCase();
    for (const g of REAL_GROUPS) expect(new RegExp(`\\b${g}\\b`).test(text), `${file}: ${g}`).toBe(false);
  });

  it("the import template's example row is made up too", () => {
    const example = (key: string) => IMPORT_COLUMNS.find((c) => c.key === key)!.example;
    expect(example("phone").startsWith("90001")).toBe(true);
    expect(example("companyName")).toBe("Demo Tooling Works Pvt Ltd");
    expect(example("email")).toMatch(/\.example$/);
  });

  it("three company names that sounded real are gone from every demo, test and sample file (they are now \"Demo Auto Components\", \"Demo Precision Moulds\" and \"Demo Auto Lights\")", () => {
    const names = [/sahyadri auto components/i, /pune precision moulds/i, /lumen auto lights/i, /\bKalyani Tooling\b(?! Pvt Ltd")/, /\blumax\b/i];
    const files = execFileSync("git", ["ls-files", "scripts", "tests", "lib", "components", "README.md", "DEMO-SCRIPT.md"], { encoding: "utf8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx|json|md)$/.test(f) && f !== "lib/crm/demo-data-fake.test.ts");
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const re of names) expect(re.test(text), `${f}: ${re}`).toBe(false);
    }
  });
});
