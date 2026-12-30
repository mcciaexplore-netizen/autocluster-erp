import { z } from "zod";
import "@/lib/plain-limits"; // a text that is too long is said in plain words
import { NEED_EMAIL, NEED_MOBILE } from "@/lib/crm/companies";
import { emailProblem, mobileProblem, normalizeMobile } from "@/lib/crm/contact";
import { STATE_NEEDED } from "@/lib/crm/stage-asks";
import { stateByCode } from "@/lib/india";
import { GST_NEEDED, PENDING_NEEDED, START_WITH } from "@/lib/crm/start-with";
import { parseRupees } from "@/lib/money-input";
import { gstinProblem } from "@/lib/validation/customer";

/** One item of an enquiry: the department (needed), one of its services, what is wanted and how many. */
export const leadItemSchema = z.object({
  deptCode: z.string().trim().min(1, { message: "Please choose the department." }),
  serviceId: z.number().int().nullable(),
  description: z.string().trim().max(500, { message: "Please keep the description under 500 characters." }),
  quantity: z.string().trim().max(60, { message: "Please keep the quantity under 60 characters, e.g. “20 parts”." }),
});
export type LeadItemValues = z.infer<typeof leadItemSchema>;

/** The enquiry form, as typed (strings), shared by the browser and the server. */
export const leadFormSchema = z
  .object({
    title: z.string().trim().min(1, { message: "Please enter the enquiry title, e.g. “3D printing of 20 prototype parts”." }).max(200, { message: "Please keep the title under 200 characters." }),
    sourceId: z.string().min(1, { message: "Please choose where the enquiry came from." }),
    deptCodes: z.array(z.string()).max(10),
    serviceIds: z.array(z.number().int()).max(100),
    expectedValue: z
      .string()
      .trim()
      .max(20)
      .refine((v) => !v || parseRupees(v) != null, { message: "Enter an amount in rupees, e.g. 50000 or 1,25,000." }),
    priority: z.number().int().min(0).max(3),
    assignedTo: z.string(),
    tagIds: z.array(z.string()).max(30),
    stageId: z.string().min(1, { message: "Please choose a stage." }),
    existingCustomer: z.boolean(),
    customerId: z.string(),
    companyName: z.string().trim().min(1, { message: "Please enter the company name." }).max(200),
    contactName: z.string().trim().min(1, { message: "Please enter the contact person's name." }).max(120),
    designation: z.string().trim().max(120),
    phone: z.string().trim().max(20).refine((v) => !mobileProblem(v), { message: "The mobile number should have 10 digits, starting with 6, 7, 8 or 9." }),
    email: z.string().trim().max(200).refine((v) => !emailProblem(v), { message: "This email address doesn't look right, e.g. name@company.com." }),
    city: z.string().trim().max(80),
    category: z.enum(["", "OEM", "TIER1", "TIER2", "MSME"]),
    isMcciaMember: z.enum(["", "yes", "no"]),
    mcciaMembershipId: z.string().trim().max(60),
    notes: z.string().max(5000),
    // ---- Module 3 (defaults keep older callers working)
    companyId: z.string().default(""),
    contactId: z.string().default(""),
    seniorContactId: z.string().default(""),
    enquiryDate: z.string().trim().default("").refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), { message: "Please choose the date the enquiry came in." }),
    sourceOtherReason: z.string().trim().max(300, { message: "Please keep the reason under 300 characters." }).default(""),
    items: z.array(leadItemSchema).max(20, { message: "Please keep to 20 items in one enquiry." }).default([]),
    customerTypeIds: z.array(z.string()).max(10).default([]),
    customerTypeOther: z.string().trim().max(200, { message: "Please keep it under 200 characters." }).default(""),
    // ---- "Start with" (new enquiries only): starting past Contacted answers its two questions here
    startWith: z.enum(START_WITH).default("NORMAL"),
    gstRegistered: z.enum(["", "yes", "no"]).default(""),
    gstin: z.string().trim().max(20).default(""),
    /** The customer's state, asked when there is no GST number to read it from. */
    stateCode: z.string().max(2).default(""),
    outsideIndia: z.boolean().default(false),
    pendingDetails: z.string().trim().max(2000, { message: "Please keep the pending details under 2,000 characters." }).default(""),
  })
  .superRefine((v, ctx) => {
    // Neither given: say what is missing on each box, the mobile number AND the email address (both are marked * on the form), not "one of them".
    if (!normalizeMobile(v.phone) && !v.email.trim()) {
      ctx.addIssue({ code: "custom", path: ["phone"], message: NEED_MOBILE });
      ctx.addIssue({ code: "custom", path: ["email"], message: NEED_EMAIL });
    }
    if (v.startWith !== "NORMAL") {
      if (!v.gstRegistered) ctx.addIssue({ code: "custom", path: ["gstRegistered"], message: GST_NEEDED });
      const gst = v.gstRegistered === "yes" ? gstinProblem(v.gstin.toUpperCase()) : null;
      if (gst) ctx.addIssue({ code: "custom", path: ["gstin"], message: gst });
      if (v.gstRegistered === "no" && !v.outsideIndia && !stateByCode(v.stateCode)) ctx.addIssue({ code: "custom", path: ["stateCode"], message: STATE_NEEDED });
      if (v.pendingDetails.length < 3) ctx.addIssue({ code: "custom", path: ["pendingDetails"], message: PENDING_NEEDED });
    }
    if (v.existingCustomer && !v.customerId) ctx.addIssue({ code: "custom", path: ["customerId"], message: "Please choose the customer, or turn off “Existing customer”." });
  });

export type LeadFormValues = z.infer<typeof leadFormSchema>;

export const EMPTY_LEAD_FORM: LeadFormValues = {
  title: "",
  sourceId: "",
  deptCodes: [],
  serviceIds: [],
  expectedValue: "",
  priority: 0,
  assignedTo: "",
  tagIds: [],
  stageId: "",
  existingCustomer: false,
  customerId: "",
  companyName: "",
  contactName: "",
  designation: "",
  phone: "",
  email: "",
  city: "",
  category: "",
  isMcciaMember: "",
  mcciaMembershipId: "",
  notes: "",
  companyId: "",
  contactId: "",
  seniorContactId: "",
  enquiryDate: "",
  sourceOtherReason: "",
  items: [],
  customerTypeIds: [],
  customerTypeOther: "",
  startWith: "NORMAL",
  gstRegistered: "",
  gstin: "",
  stateCode: "",
  outsideIndia: false,
  pendingDetails: "",
};

/** Form values -> the writer's input. The items decide the departments and services (a lab-by-lab list of what is wanted). */
export function leadInputFromForm(v: LeadFormValues) {
  const items = v.items.map((i) => ({ deptCode: i.deptCode, serviceId: i.serviceId, description: i.description || null, quantity: i.quantity || null }));
  return {
    title: v.title,
    sourceId: v.sourceId || null,
    stageId: v.stageId || null,
    customerId: v.existingCustomer && v.customerId ? v.customerId : null,
    companyName: v.companyName,
    contactName: v.contactName,
    designation: v.designation || null,
    phone: v.phone || null,
    email: v.email || null,
    city: v.city || null,
    category: v.category || null,
    isMcciaMember: v.isMcciaMember === "" ? null : v.isMcciaMember === "yes",
    mcciaMembershipId: v.isMcciaMember === "yes" ? v.mcciaMembershipId || null : null,
    deptCodes: [...new Set(items.map((i) => i.deptCode))],
    serviceIds: [...new Set(items.flatMap((i) => (i.serviceId ? [i.serviceId] : [])))],
    items,
    companyId: v.companyId || null,
    contactId: v.contactId || null,
    seniorContactId: v.seniorContactId || null,
    enquiryDate: v.enquiryDate || null,
    sourceOtherReason: v.sourceOtherReason || null,
    customerTypeIds: v.customerTypeIds,
    customerTypeOther: v.customerTypeOther || null,
    /** The full form: a mobile AND an email, a department, and a reason for "Other" (see db/lead-writer.ts). */
    strict: true,
    expectedValuePaise: v.expectedValue ? parseRupees(v.expectedValue) : null,
    priority: v.priority,
    assignedTo: v.assignedTo || null,
    tagIds: v.tagIds,
    notes: v.notes.trim() || null,
  };
}
