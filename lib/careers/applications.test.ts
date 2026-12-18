import { describe, expect, it } from "vitest";
import { applicationPrefix, matchOpening } from "./applications";

const OPENINGS = [
  { id: "a", title: "BDCO: Quotation & ERP Executive", status: "PUBLISHED" },
  { id: "b", title: "VMC Operator", status: "RETIRED" },
  { id: "c", title: "VMC Operator", status: "PUBLISHED" },
  { id: "d", title: "Lab Assistant: Rubber & Polymer Lab", status: "PUBLISHED" },
];

describe("job applications", () => {
  it("matches the role typed on the website to an opening: case, punctuation, & or and, and a team code don't matter", () => {
    expect(matchOpening("Quotation and ERP Executive", OPENINGS)?.id).toBe("a");
    expect(matchOpening("bdco: quotation & erp executive", OPENINGS)?.id).toBe("a");
    expect(matchOpening("vmc operator", OPENINGS)?.id).toBe("c"); // the published one first
    expect(matchOpening("Lab Assistant: Rubber and Polymer Lab", OPENINGS)?.id).toBe("d");
    expect(matchOpening("Quotation Executive", OPENINGS)).toBeNull();
    expect(matchOpening("", OPENINGS)).toBeNull();
  });
  it("numbers applications in their own series next to enquiries", () => {
    expect(applicationPrefix("ACDRI/EN")).toBe("ACDRI/JA");
    expect(applicationPrefix(null)).toBe("JA");
  });
});
