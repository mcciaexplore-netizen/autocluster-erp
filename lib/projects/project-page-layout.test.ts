/**
 * Issue #50: on a project's page the "Timeline: enquiry to payment" panel had a fixed height with its own scrollbar inside the panel, so a
 * long timeline was hidden in a small box. It now grows with its content and the whole page scrolls. The two panels sit in one grid row
 * (the default stretch), so the Timeline panel is always at least as tall as the Steps panel. These checks read the screen's source.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const text = readFileSync("components/projects/project-view.tsx", "utf8");
const lines = text.split(/\r?\n/);

/** The source of `function name(...) { ... }`, up to the next top-level function. */
function body(name: string): string {
  const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
  if (start < 0) throw new Error(`function ${name} not found`);
  const next = lines.findIndex((l, i) => i > start && /^(export )?(async )?function /.test(l));
  return lines.slice(start, next < 0 ? undefined : next).join("\n");
}

describe("the project page's Timeline panel grows with its content (issue #50)", () => {
  const timeline = body("Timeline");

  it("has no fixed height and no scrollbar of its own", () => {
    expect(timeline).not.toMatch(/\bmax-h-/);
    expect(timeline).not.toMatch(/\bh-\[/);
    expect(timeline).not.toMatch(/\boverflow-(y|auto|scroll)/);
  });

  it("still lists every event, one list item each", () => {
    expect(timeline).toContain("data.timeline.map(");
  });

  it("sits next to the Steps panel in one grid row that stretches both to the same height", () => {
    const grid = lines.find((l) => l.includes("grid grid-cols-1 gap-5 lg:grid-cols-2"));
    expect(grid).toBeTruthy();
    expect(grid).not.toMatch(/items-(start|center|end)/);
    const i = lines.findIndex((l) => l.includes("<Steps data={data} />"));
    expect(lines[i + 1]).toContain("<Timeline data={data} />");
  });
});
