import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Issue #86: menus, dropdowns and popovers appear above page content, HR Studio's error banner included. The banner used to be z-[100], above
 * the Switch role menu (z-50), and hid its lower rows. These read the source, because the layers are Tailwind classes.
 */
const read = (p: string) => readFileSync(p, "utf8");
const zOf = (src: string, anchor: RegExp): number => {
  const m = anchor.exec(src);
  if (!m) throw new Error(`not found: ${anchor}`);
  return Number(m[1]);
};

describe("layers: menus above HR Studio's banner (#86)", () => {
  const app = read("components/hrstudio/App.tsx");
  const banner = zOf(app, /className="sticky top-2 z-(?:\[)?(\d+)(?:\])? space-y-1"/);
  const menus: [string, RegExp][] = [
    ["dropdown menu", /cn\("z-(\d+) max-h-\(--radix-dropdown-menu-content-available-height\)/],
    ["popover", /"z-(\d+) flex w-72 origin-\(--radix-popover-content-transform-origin\)/],
    ["select", /cn\("relative z-(\d+) max-h-\(--radix-select-content-available-height\)/],
    ["tooltip", /"z-(\d+) inline-flex w-fit max-w-xs origin-\(--radix-tooltip-content-transform-origin\)/],
  ];

  it("the error banner is below every menu layer", () => {
    const files: Record<string, string> = { "dropdown menu": "components/ui/dropdown-menu.tsx", popover: "components/ui/popover.tsx", select: "components/ui/select.tsx", tooltip: "components/ui/tooltip.tsx" };
    for (const [name, re] of menus) expect(banner, `banner z-${banner} against the ${name}`).toBeLessThan(zOf(read(files[name]), re));
  });

  it("the banner is still above the page's own cards and sticky bars (z-10 to z-20 inside HR Studio), and keeps its Dismiss button", () => {
    expect(banner).toBeGreaterThan(20);
    expect(app).toContain("Dismiss");
    expect(app).not.toContain("top-2 z-[100]");
  });
});
