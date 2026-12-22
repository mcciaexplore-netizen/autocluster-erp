import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tidyUdyam, udyamProblem, websiteHref, websiteProblem } from "@/lib/india";

describe("Issue #77: a company's Website and Udyam number are checked like the PIN code and PAN", () => {
  it("a website is a web address that starts with https://, http:// or www.", () => {
    for (const ok of ["https://www.acdri.org", "http://acdri.org/about?x=1", "www.acdri.org", "WWW.ACDRI.ORG", "https://acdri.org:8443/x", "  https://acdri.org  ", "", "   "]) expect(websiteProblem(ok), ok).toBeNull();
  });

  it("anything else is refused with a message: javascript:, mailto:, data:, ftp:, plain words, no dot, spaces", () => {
    for (const bad of ["javascript:alert(document.domain)", "JavaScript:alert(1)", "mailto:a@b.co", "data:text/html,<b>x</b>", "ftp://acdri.org", "acdri", "acdri.org", "https://", "https://acdri", "www.", "https://ac dri.org", "https://javascript:alert(1).org", "//acdri.org"]) {
      expect(websiteProblem(bad), bad).toMatch(/web address that starts with https:\/\/ or www\./);
    }
  });

  it("only http and https addresses become links; www. addresses get https://", () => {
    expect(websiteHref("https://acdri.org")).toBe("https://acdri.org");
    expect(websiteHref("http://acdri.org")).toBe("http://acdri.org");
    expect(websiteHref("www.acdri.org")).toBe("https://www.acdri.org");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "acdri", "", null, undefined]) expect(websiteHref(bad as string | null | undefined), String(bad)).toBeNull();
  });

  it("an Udyam number is UDYAM-XX-00-0000000, in capitals or small letters, spaces ignored", () => {
    for (const ok of ["UDYAM-MH-26-0123456", "udyam-mh-26-0123456", " UDYAM-MH-26-0123456 ", "UDYAM - MH - 26 - 0123456", "", "  "]) expect(udyamProblem(ok), ok).toBeNull();
    expect(tidyUdyam(" udyam-mh-26-0123456 ")).toBe("UDYAM-MH-26-0123456");
  });

  it("anything else is refused with a message", () => {
    for (const bad of ["UDYAM-??", "UDYAM-MH-26-012345", "UDYAM-MH-26-01234567", "UDYAM-M-26-0123456", "UDYAM-MH-2-0123456", "MH-26-0123456", "UDYAM-MH-26-012345A", "12345"]) {
      expect(udyamProblem(bad), bad).toMatch(/UDYAM-MH-26-0123456/);
    }
  });

  it("the company form shows both messages, and the writer refuses both (not only the form)", () => {
    const form = readFileSync("components/crm/companies/company-form.tsx", "utf8");
    expect(form).toContain("websiteProblem(v.website)");
    expect(form).toContain("udyamProblem(v.udyamNo)");
    expect(form).toMatch(/label="Website" optional error=\{touched \? errors\.website/);
    const writer = readFileSync("db/crm-company-writer.ts", "utf8");
    expect(writer).toContain("websiteProblem(website)");
    expect(writer).toContain("udyamProblem(input.udyamNo)");
  });
});
