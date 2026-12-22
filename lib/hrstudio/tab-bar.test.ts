/** Issue #87: the HR tab bar wraps onto more rows on narrow screens; it does not run off the right edge or scroll sideways. */
import fs from "node:fs";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync("components/hrstudio/components/WorkspaceShell.tsx", "utf8");
const nav = /<nav\s+aria-label="HR Studio"\s+className="([^"]*)"/.exec(source)?.[1] ?? "";
const list = /style=\{\{ "--hrs-cols": columns \} as CSSProperties\}\s+className="([^"]*)"/.exec(source)?.[1] ?? "";

describe("the HR tab bar on narrow screens (Issue #87)", () => {
  it("does not scroll sideways at any width, and has no tile row that runs past the edge", () => {
    expect(nav).not.toBe("");
    expect(nav).not.toMatch(/overflow-x-(auto|scroll)/);
    expect(nav).not.toMatch(/(^|\s)-mx-/); // no negative margin pulling the row past the page edge
    expect(list).not.toBe("");
    expect(list).not.toMatch(/grid-flow-col|auto-cols-/); // one long row of fixed tiles
  });

  it("wraps tiles onto more rows from the smallest screen up, with tiles wide enough for the longest tab name", () => {
    // From the smallest screen: as many tiles per row as fit, at least 7.5rem (120px) each; from sm up, 9.5rem as before.
    const base = /(^|\s)grid-cols-\[repeat\(auto-fill,minmax\((\d+(?:\.\d+)?)rem,1fr\)\)\]/.exec(list);
    expect(base, "an auto-fill grid with no breakpoint prefix").not.toBeNull();
    expect(Number(base![2])).toBeGreaterThanOrEqual(7.5);
    expect(list).toMatch(/sm:grid-cols-\[repeat\(auto-fill,minmax\(9\.5rem,1fr\)\)\]/);
    // Wide screens still fill two even rows.
    expect(list).toMatch(/xl:grid-cols-\[repeat\(var\(--hrs-cols\),minmax\(0,1fr\)\)\]/);
  });

  it("keeps every tile one size and lets a long name wrap at a space rather than spill out", () => {
    expect(source).toMatch(/className=\{cn\(\s*"flex h-12 w-full items-center justify-center rounded-xl border px-2 text-center text-sm leading-tight font-medium/);
    expect(source).toMatch(/<li key=\{item\.id\} className="min-w-0">/);
  });
});
