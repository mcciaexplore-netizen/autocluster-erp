import { describe, expect, it } from "vitest";
import { linksInEmail, previewHtml } from "./preview";
import { emailBrandFor, renderSentBackEmail } from "./templates";

const org = { name: "Acme Chamber", address: "", letterheadTitle: null, settings: {} };
const sentBack = { displayNo: "A/1", documentLabel: "Payment Advice", submittedByName: "P", sentBackBy: "Admin", remarks: "R", payeeName: "X", amount: "1.00", editLink: "https://example.test/pd/edit/tok?a=1&b=2" };

describe("previewHtml", () => {
  const withLogo = renderSentBackEmail(sentBack, emailBrandFor(org, { width: 160, height: 38 })).html;
  const withoutLogo = renderSentBackEmail(sentBack, emailBrandFor(org, null)).html;

  it("points the CID logo at the organisation's https logo address", () => {
    const shown = previewHtml(withLogo, "https://logo.example.com/logo.png?x=1&y=2");
    expect(shown).not.toContain("cid:");
    expect(shown).toContain('<img src="https://logo.example.com/logo.png?x=1&amp;y=2" alt="Acme Chamber" width="160" height="38"');
  });

  it("removes the image when the organisation has no usable logo address (never a broken image)", () => {
    for (const url of [null, undefined, "", "not a url", "http://logo.example.com/logo.png", "javascript:alert(1)", "data:image/png;base64,AAAA"]) {
      const shown = previewHtml(withLogo, url);
      expect(shown).not.toContain("<img");
      expect(shown).not.toContain("cid:");
    }
  });

  it("leaves an email that had no logo untouched", () => {
    expect(previewHtml(withoutLogo, "https://logo.example.com/logo.png")).toBe(withoutLogo);
  });

  it("cannot be used to break out of the attribute", () => {
    const shown = previewHtml(withLogo, 'https://logo.example.com/a.png?q="><script>x</script>');
    expect(shown).not.toContain("<script>");
  });
});

describe("linksInEmail", () => {
  it("lists the addresses an email links to, once each, unescaped", () => {
    const html = renderSentBackEmail(sentBack, emailBrandFor(org, null)).html;
    expect(linksInEmail(html)).toEqual(["https://example.test/pd/edit/tok?a=1&b=2"]);
  });

  it("offers only http and https addresses", () => {
    expect(linksInEmail('<a href="javascript:alert(1)">x</a><a href="mailto:a@b.test">m</a><a href="/relative">r</a><a href="http://a.test/x">h</a><a href="https://b.test/y">s</a><a href="http://a.test/x">again</a>')).toEqual(["http://a.test/x", "https://b.test/y"]);
  });

  it("is empty for an email without links", () => {
    expect(linksInEmail("<p>No links here</p>")).toEqual([]);
  });
});
