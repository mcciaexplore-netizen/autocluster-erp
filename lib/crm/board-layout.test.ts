/**
 * Issue #51: with ACDRI's 14 stages the CRM board was wider than the screen and the whole page scrolled sideways, and stage names were cut
 * off ("Feasibility C…"). Now only the board box scrolls sideways, the loading placeholder is clipped, and a stage name wraps to two lines
 * (the full name is also the hover text). The Projects board gets the same box. These checks read the screens' source, because the layout
 * is plain CSS classes, so a later change cannot quietly bring the problem back.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(f, "utf8");

/** The line of source that holds `marker`. */
function lineWith(text: string, marker: string): string {
  const line = text.split(/\r?\n/).find((l) => l.includes(marker));
  if (!line) throw new Error(`"${marker}" not found`);
  return line;
}

describe("only the board scrolls sideways (issue #51)", () => {
  it("the CRM board box scrolls on its own and cannot be wider than its page", () => {
    const l = lineWith(read("components/crm/crm-board.tsx"), "data-board-scroll");
    expect(l).toContain("overflow-x-auto");
    expect(l).toContain("max-w-full");
    expect(l).toContain("min-w-0");
    expect(l).toContain("overscroll-x-contain");
  });

  it("the Projects board box does the same", () => {
    const l = lineWith(read("components/projects/board-view.tsx"), "data-board-scroll");
    expect(l).toContain("overflow-x-auto");
    expect(l).toContain("max-w-full");
    expect(l).toContain("min-w-0");
  });

  it("both board boxes are the positioning parent of what is inside them, so hidden screen-reader text on a card cannot stretch the page", () => {
    // Text such as "Details missing" on a card is absolutely positioned (sr-only). A scroll box clips such text only when the box is
    // positioned itself; otherwise the text sits far to the right of the visible part and makes the WHOLE PAGE scroll sideways.
    for (const file of ["components/crm/crm-board.tsx", "components/projects/board-view.tsx"]) {
      expect(lineWith(read(file), "data-board-scroll"), file).toMatch(/[\s"]relative[\s"]/);
    }
  });

  it("the Approvals timeline page is one column on a phone, so a long line in its list cannot widen the page", () => {
    expect(lineWith(read("components/approvals/TimelineScreen.tsx"), "lg:grid-cols-[22rem_1fr]")).toContain("grid-cols-1");
  });

  it("the CRM loading placeholder is clipped, so five wide boxes cannot widen the page", () => {
    const text = read("components/crm/crm-skeleton.tsx");
    const row = lineWith(text, "Array.from({ length: 5 })");
    const wrapper = text.split(/\r?\n/)[text.split(/\r?\n/).indexOf(row) - 1];
    expect(wrapper).toContain("overflow-hidden");
    expect(wrapper).toContain("min-w-0");
  });
});

describe("a stage name is never cut to one line with dots (issue #51)", () => {
  const board = read("components/crm/crm-board.tsx");

  it("the column heading wraps to at most two lines and has the full name as hover text", () => {
    const l = lineWith(board, "title={stage.name}");
    expect(l).toContain("line-clamp-2");
    expect(l).not.toContain("truncate");
  });

  it("the phone stage tabs wrap to at most two lines and have the full name as hover text", () => {
    const tab = lineWith(board, "{s.name}</span>");
    expect(tab).toContain("line-clamp-2");
    expect(tab).not.toContain("truncate");
    expect(board).toMatch(/role="tab"\s+type="button"\s+title=\{s\.name\}/);
  });

  it("a Projects board column name wraps and has the full name as hover text", () => {
    const projects = read("components/projects/board-view.tsx");
    const h2 = lineWith(projects, "title={col.name}");
    expect(h2).not.toContain("truncate");
    expect(h2).toContain("overflow-wrap:anywhere");
  });
});
