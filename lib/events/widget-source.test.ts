import { describe, expect, it } from "vitest";
import { WIDGET_JS } from "./widget-source";

describe("the events script for the main website", () => {
  it("is valid JavaScript", () => {
    expect(() => new Function(WIDGET_JS)).not.toThrow();
  });
  it("puts what the feed says on the page as plain text, never as HTML", () => {
    // Event names, places and tags are typed by staff; none of it may be able to run as markup on the website.
    for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) expect(WIDGET_JS).not.toContain(bad);
    expect(WIDGET_JS).toContain("textContent");
  });
  it("only uses web addresses for pictures, draws inside a shadow box and reads the public feed", () => {
    expect(WIDGET_JS).toMatch(/\^https\?:\\\/\\\//);
    expect(WIDGET_JS).toContain("attachShadow");
    expect(WIDGET_JS).toContain("/api/public/events");
  });
});
