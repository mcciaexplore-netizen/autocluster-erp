/**
 * 8 enquiries as the website sends them (one per kind of form), received through the same code as
 * POST /api/public/v1/enquiries: routed to their department, with the form's own fields kept. Spread
 * over the last 10 days. No emails are sent and no GST lookup is made.
 */
import type { DB, Tx } from "../db/client";
import { receiveWebsiteEnquiry, websiteEnquirySchema } from "../lib/crm/website-enquiry";

const DAY = 86400_000;

const ENQUIRIES: { daysAgo: number; body: Record<string, unknown> }[] = [
  {
    daysAgo: 0,
    body: {
      serviceId: "prototype-production", kind: "manufacturing", name: "Ketan Bhosale", company: "Bhosale Precision Works", companyType: "MSME",
      email: "ketan@bhosale-precision.example", phone: "9000100038", subject: "Gearbox bracket, 200 pieces",
      message: "We need 200 brackets machined from EN8 as per our drawing. Please quote with CMM report.",
      fields: { partName: "Gearbox bracket", material: "EN8", quantity: "200", tolerance: "±0.02 mm", deliveryDate: "Within 4 weeks", processRequested: "CNC milling, CNC turning", cmmReportRequired: true },
    },
  },
  {
    daysAgo: 1,
    body: {
      serviceId: "rapid-prototyping", kind: "manufacturing", name: "Ananya Kulkarni", company: "Kinetic Design Studio", companyType: "",
      email: "ananya@kineticdesign.example", phone: "9000100039", subject: "SLA prototypes of a dashboard vent",
      message: "Four SLA prints of a dashboard air vent for a design review next month.",
      fields: { partName: "Dashboard vent", material: "Clear resin", quantity: "4", deliveryDate: "Next 10 days", processRequested: "SLA" },
    },
  },
  {
    daysAgo: 2,
    body: {
      serviceId: "environmental-testing", kind: "testing", name: "Rahul Pawar", company: "Deccan Electricals Pvt Ltd", companyType: "OEM",
      email: "rahul.pawar@deccanelectricals.example", phone: "9000100040", subject: "Salt spray test, 96 hours",
      message: "Salt spray test on 6 painted enclosures as per IS 9000 Part 11. Witness by our quality team.",
      fields: { sampleDescription: "Painted MS enclosures", standardOrTest: "IS 9000 Part 11, 96 h", sampleCount: "6", nablScope: true, witnessRequired: true, witnessBody: "Our QA team" },
    },
  },
  {
    daysAgo: 3,
    body: {
      serviceId: "rubber-polymer-testing", kind: "testing", name: "Sneha Joshi", company: "Demo Seals", companyType: "MSME",
      email: "sneha@demoseals.example", phone: "9000100041", subject: "Hardness and tensile on O-rings",
      message: "Hardness (Shore A) and tensile testing on two batches of NBR O-rings.",
      fields: { sampleDescription: "NBR O-rings", batchId: "B-2211, B-2212", standardOrTest: "ASTM D2240, ASTM D412", sampleCount: "10", sampleReturnable: false },
    },
  },
  {
    daysAgo: 4,
    body: {
      serviceId: "ev-battery-testing", kind: "testing", name: "Imran Shaikh", company: "VoltRide Mobility", companyType: "",
      email: "imran@voltride.example", phone: "9000100042", subject: "Battery pack vibration test",
      message: "Vibration and thermal cycling for a 48 V scooter battery pack, AIS 156.",
      fields: { sampleDescription: "48 V Li-ion pack", standardOrTest: "AIS 156", sampleCount: "2", preConditioningRequired: true, conditioningParameters: "25 °C, 50% SOC", conformityRequired: true },
    },
  },
  {
    daysAgo: 5,
    body: {
      serviceId: "venue-hire", kind: "general", name: "Priya Deshmukh", company: "Pune Plastics Association", companyType: "",
      email: "events@puneplastics.example", phone: "9000100043", subject: "Members' meet in March",
      message: "We'd like the auditorium for a half-day members' meet of about 150 people in March. Is a member rate possible?",
    },
  },
  {
    daysAgo: 7,
    body: {
      serviceId: "training", kind: "general", name: "Vaibhav Jadhav", company: "", companyType: "",
      email: "vaibhav.jadhav@mail.example", phone: "9000100044", subject: "CNC programming course",
      message: "When does the next CNC programming course start, and is there a weekend batch?",
    },
  },
  {
    daysAgo: 9,
    body: {
      serviceId: "general", kind: "general", name: "Meghna Rao", company: "Trident Auto Parts", companyType: "OEM",
      email: "meghna.rao@tridentauto.example", phone: "9000100045", subject: "Visit for our supplier team",
      message: "Could our supplier development team visit the labs next week to see what you can test?",
    },
  },
];

/**
 * The price type (MSME or OEM) of each demo website enquiry's company, by company name (Issue #113): the form's own company type when it
 * says OEM, else MSME. The CRM demo gives the companies this type in the CRM's customer types. An enquiry with no company is kept as a
 * customer under the person's own name, so that name is the key.
 */
export const DEMO_WEBSITE_RATE_TYPES: Record<string, "MSME" | "OEM"> = Object.fromEntries(
  ENQUIRIES.map((e) => [String(e.body.company ?? "").trim() || String(e.body.name), e.body.companyType === "OEM" ? "OEM" : "MSME"] as const),
);

export async function loadWebsiteEnquiriesDemo(db: DB | Tx, now = new Date(), log: (m: string) => void = () => {}) {
  for (const e of ENQUIRIES) {
    const at = new Date(now.getTime() - e.daysAgo * DAY - (e.daysAgo ? 3 * 3600_000 : 0));
    const body = websiteEnquirySchema.parse({ consent: true, ...e.body, source: "https://www.example.org/contact" });
    const r = await receiveWebsiteEnquiry(db as DB, body, at, { notify: false, gst: async () => ({ found: false, reason: "not-configured" }) });
    log(`  ${r.reference}  ${e.body.name}  (${e.body.serviceId})`);
  }
}
