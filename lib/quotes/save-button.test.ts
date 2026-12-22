import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Issue #95: after a refused Save the next Save replaced the page with "This page couldn't load" (browser error "Failed to execute
 * 'insertBefore' on 'Node'"). The Save button added a spinner next to its label text only while saving, so React had to insert a node "before"
 * the label's text node each time. When anything in the browser has replaced that text node, the insert fails. The button now never gains or
 * loses a child: the spinner is always there (hidden when idle) and the label is an element of its own.
 */
describe("the quotation sheet's Save button (issue #95)", () => {
  const src = readFileSync(path.join(__dirname, "../../components/quotations/acdri/builder.tsx"), "utf8").replace(/\r\n/g, "\n");
  const bar = src.slice(src.indexOf("onClick={save}"), src.indexOf("</Button>", src.indexOf("onClick={save}")));

  it("shows the spinner by class, never by adding and removing it", () => {
    expect(bar).toContain('<Loader2 className={pending ? "animate-spin" : "hidden"} aria-hidden />');
    expect(bar).not.toMatch(/pending \? <Loader2/);
  });
  it("keeps the label in its own element, not as bare text next to the spinner", () => {
    expect(bar).toMatch(/<span>\{mode === "new" \? "Save quotation"/);
    // nothing but the spinner, the label's span and comments between the button tags
    const body = bar.slice(bar.indexOf(">") + 1).replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/<Loader2[^>]*\/>/, "").replace(/<span>[\s\S]*<\/span>/, "");
    expect(body.trim()).toBe("");
  });
});
