import { describe, expect, it } from "vitest";
import { googleFormEnquiries, mapWebsiteEnquiry, parseCsv, websiteDetails, type WebsiteEnquiry } from "./website-import";

const NOW = new Date("2026-12-02T06:00:00Z");
const enquiry: WebsiteEnquiry = {
  id: "e1",
  createdAt: "2026-11-20T09:15:00.000Z",
  referenceCode: "AC-2026-7K9QXM",
  serviceId: "rubber-polymer-testing",
  kind: "testing",
  name: "  Rohan   Kulkarni ",
  company: "Sahyadri Auto Components",
  companyAddress: "MIDC Bhosari",
  gstin: "27aabcs1234k1z5",
  companyType: "MCCIA",
  email: "rohan@example.com",
  phone: "98220 12345",
  subject: "",
  message: "Need UTM tests on 5 rubber samples.",
  consentAt: "2026-11-20T09:15:00.000Z",
  fields: { sampleDescription: "EPDM gasket", sampleCount: "5", nablScope: true, witnessRequired: false, batchId: "" },
  cadFileToken: "tok-cad",
  resumeFileToken: null,
  status: "spam",
  source: "https://autoclusterpune.org/services/rubber",
};

describe("website enquiries → ERP", () => {
  it("maps fields, department, stage and attachments", () => {
    const m = mapWebsiteEnquiry(enquiry, NOW);
    expect(m).toMatchObject({
      ref: "AC-2026-7K9QXM",
      topic: "rubber-polymer-testing",
      title: "Rubber & polymer testing for Sahyadri Auto Components",
      contactName: "Rohan Kulkarni",
      isMcciaMember: true,
      category: null,
      dept: "RPL",
      gstin: "27AABCS1234K1Z5",
      stage: { slot: "lost", lostReason: "Spam" },
      attachments: [{ token: "tok-cad", label: "Drawing / CAD file" }],
      cameFrom: "https://autoclusterpune.org/services/rubber",
    });
    expect(m.createdAt.toISOString()).toBe("2026-11-20T09:15:00.000Z");
    expect(m.notes).toBe("Need UTM tests on 5 rubber samples.\n\nCompany address: MIDC Bhosari");
    expect(m.details).toEqual({ "Sample description": "EPDM gasket", "Sample count": "5", "NABL scope required": true, "Witness required": false, "Type of company": "MCCIA member" });
    expect(mapWebsiteEnquiry({ ...enquiry, status: "quoted", serviceId: "ev-battery-testing", subject: "Cell cycling" }, NOW)).toMatchObject({ stage: { slot: "lastOpen" }, dept: "BAT", title: "Cell cycling" });
    expect(mapWebsiteEnquiry({ ...enquiry, status: undefined, serviceId: "careers", company: "" }, NOW)).toMatchObject({ stage: { slot: "first" }, dept: null, companyName: "Rohan Kulkarni" });
  });

  it("labels the form's extra answers like the website does", () => {
    expect(websiteDetails({ applicantType: "graduate", position: "VMC Operator", education: "" })).toEqual({ "Applicant type": "Fresh graduate", "Applying for": "VMC Operator" });
  });

  it("reads the Google Form export (quotes, line breaks, Indian dates) with a stable reference per row", () => {
    expect(parseCsv('a,b\n"x, y","line1\nline2"\n\n"say ""hi""",z\n')).toEqual([["a", "b"], ["x, y", "line1\nline2"], ['say "hi"', "z"]]);
    const csv = 'Timestamp,Name,Company,Email Address,Phone Number,Message\r\n21/11/2025 14:05:33,Neha Joshi,Kale Engg,neha@kale.example,9822000000,"Need a quote for 3D printing"\r\n,,Only A Company,,,\r\n,,,,,\r\n';
    const g = googleFormEnquiries(csv);
    expect(g.missingColumns).toEqual([]);
    expect(g.skipped).toBe(1);
    expect(g.enquiries).toHaveLength(1);
    expect(g.enquiries[0]).toMatchObject({ name: "Neha Joshi", company: "Kale Engg", serviceId: "general", createdAt: "2025-11-21T08:35:33.000Z" });
    expect(g.enquiries[0].referenceCode).toMatch(/^GF-[0-9A-F]{10}$/);
    expect(googleFormEnquiries(csv).enquiries[0].referenceCode).toBe(g.enquiries[0].referenceCode);
    expect(googleFormEnquiries("When,Who\n1,2\n").missingColumns).toEqual(["name", "email", "message"]);
  });
});
