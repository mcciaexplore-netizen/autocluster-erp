import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Every page in app/ as a URL pattern ("/crm/enquiries/[id]"); route groups like (app) don't count. Same walk as scripts/check-pages.ts. */
function pages(dir = path.resolve("app"), base = ""): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      if (e.name === "api" || e.name.startsWith("_")) return [];
      const seg = /^\(.*\)$/.test(e.name) ? "" : `/${e.name}`;
      return pages(path.join(dir, e.name), base + seg);
    }
    return e.name === "page.tsx" ? [base || "/"] : [];
  });
}

describe("the page check (npm run test:pages) knows every record page", () => {
  it("has a way to open every page with an [id] or other address part (Issue #75)", () => {
    const source = fs.readFileSync("scripts/check-pages.ts", "utf8");
    const keys = [...source.matchAll(/^\s+"(\/[^"]*\[[^"]*)":/gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(20);
    // The same lookup the script uses: the first listed key the page's address starts with.
    const without = pages().filter((p) => p.includes("[") && !keys.some((k) => p.startsWith(k)));
    expect(without, "pages with no entry in the ids list of scripts/check-pages.ts").toEqual([]);
  });
});
