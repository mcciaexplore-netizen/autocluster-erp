import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { emptyItem, emptyPerson, trfBodyXml, trfDocx, trfEmail, trfFileName, type TrfData } from "./trf";

const data = (over: Partial<TrfData> = {}): TrfData => ({
  enquiryNo: "DMC/EN/2026-27/0021",
  deptCode: "ENV",
  deptName: "Environmental Testing",
  header: { isoLine: "ISO line from Settings", orgName: "Test Institute", letterhead: "Letterhead line", website: "www.example.org" },
  intro: "Please read the sample rules first.",
  dateSampleSent: "2026-12-10",
  dateSampleReceived: null,
  customerName: "Demo Auto Lights Pvt Ltd",
  address: "Plot 5, Demo Estate, Pune",
  certificateName: "Demo Auto Lights",
  gstin: "27AAAAA0000A1Z5",
  technical: { name: "Asha Demo", cell: "9000000001", email: "asha@demolights.example" },
  account: emptyPerson(),
  hr: emptyPerson(),
  types: { msme: true, mccia: false, oem: false },
  returnable: "YES",
  statementOfConformity: "NO",
  decisionRule: "UNSET",
  preconditioning: "UNSET",
  preconditioningParams: "",
  witness: "UNSET",
  witnessingBody: "",
  items: [{ ...emptyItem(), description: "Headlamp housing <A&B>", quantity: "12", test: "Salt spray" }],
  instructions: "Handle with care.",
  extraQuestions: ["Is the sample painted?"],
  terms: "Samples are kept for 30 days.",
  hodName: "",
  footer: "Footer line from Settings",
  ...over,
});

describe("the Test Request Form", () => {
  it("is named after the enquiry", () => {
    expect(trfFileName("DMC/EN/2026-27/0021")).toBe("TRF-DMC-EN-2026-27-0021.docx");
    expect(trfFileName("///")).toBe("TRF-form.docx");
  });

  it("the Word body carries the customer, the sample, the department's extra question and ticked boxes, with special characters escaped", () => {
    const xml = trfBodyXml(data());
    for (const t of ["Demo Auto Lights Pvt Ltd", "27AAAAA0000A1Z5", "Salt spray", "Is the sample painted?", "Please read the sample rules first.", "Samples are kept for 30 days.", "Test Institute"]) expect(xml, t).toContain(t);
    expect(xml).toContain("Headlamp housing &lt;A&amp;B&gt;");
    expect(xml).not.toContain("<A&B>");
    expect(xml).toContain("\u2611"); // a ticked box (returnable = Yes)
  });

  it("nothing about the institute is written in the code: the header comes from Settings", () => {
    const xml = trfBodyXml(data({ header: { isoLine: "", orgName: "Another Institute", letterhead: "", website: "" } }));
    expect(xml).toContain("Another Institute");
    expect(xml).not.toContain("Test Institute");
  });

  it("builds a real Word package (a zip with the content types, the relationships and the document)", async () => {
    const bytes = await trfDocx(data());
    const zip = await JSZip.loadAsync(bytes);
    expect(Object.keys(zip.files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
    const doc = await zip.file("word/document.xml")!.async("string");
    expect(doc.startsWith("<?xml")).toBe(true);
    expect(doc).toContain("Demo Auto Lights Pvt Ltd");
    // Well formed: every opening paragraph is closed.
    expect(doc.match(/<w:p>/g)?.length).toBe(doc.match(/<\/w:p>/g)?.length);
  });

  it("the email names the enquiry and the customer, greets the contact, and signs with the institute from Settings", () => {
    const m = trfEmail(data(), "Asha");
    expect(m.subject).toBe("Test Request Form for your enquiry DMC/EN/2026-27/0021");
    expect(m.body).toContain("Dear Asha,");
    expect(m.body).toContain("Demo Auto Lights Pvt Ltd");
    expect(m.body.trim().endsWith("Test Institute")).toBe(true);
    expect(trfEmail(data(), "").body).toContain("Dear Sir or Madam,");
  });
});
