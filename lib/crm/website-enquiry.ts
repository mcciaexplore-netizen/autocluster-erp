/**
 * A website enquiry arriving through POST /api/public/v1/enquiries becomes a CRM enquiry:
 * source "Website", the topic routed to a department and person (Settings > Website), company
 * details from the GSTIN when given, attachments linked, "Created via website" in its history.
 * Plain Node (no Next.js): the route and the tests both call receiveWebsiteEnquiry().
 */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../../db/client";
import { noticeNewEnquiry } from "../../db/crm-enquiry-notices";
import { createLead } from "../../db/lead-writer";
import { activityLog, crmSources, customers } from "../../db/schema";
import { lookupGstin, saveGstCompany, GSTIN_RE, type GstLookup } from "../gst-lookup";
import { MOBILE_REGEX } from "../india";
import { CAREERS_SERVICE_ID } from "../careers/applications";
import { confirmWebsiteFiles } from "../website-files";
import { mapWebsiteEnquiry, WEBSITE_SERVICES, type WebsiteEnquiry } from "../website-import";
import { EMAIL_RE, normalizeMobile } from "./contact";
import { notifyNewWebsiteEnquiry } from "./website-notify";
import { routeFor } from "./website-routing";

const text = (max: number) => z.string().trim().max(max, `Please keep this under ${max} characters.`);
const optional = (max: number) => text(max).optional().default("");

/** The website form, as the website's server sends it (field names as in the website code). */
export const websiteEnquirySchema = z
  .object({
    serviceId: z.string().refine((s) => s in WEBSITE_SERVICES, "Please choose what your enquiry is about."),
    kind: optional(40),
    name: text(120).min(1, "Please enter your name."),
    company: optional(160),
    companyAddress: optional(300),
    gstin: optional(20).transform((g) => g.toUpperCase()).refine((g) => !g || GSTIN_RE.test(g), "This GSTIN doesn't look right. It has 15 characters, e.g. 27AAACA1234A1Z5."),
    companyType: z.enum(["", "MSME", "MCCIA", "OEM"]).optional().default(""),
    email: text(200).min(1, "Please enter your email address.").refine((e) => EMAIL_RE.test(e.toLowerCase()), "This email address doesn't look right, e.g. name@company.com."),
    phone: text(30).refine((p) => MOBILE_REGEX.test(normalizeMobile(p) ?? ""), "The mobile number should have 10 digits, starting with 6, 7, 8 or 9."),
    subject: optional(150),
    message: text(4000).min(1, "Please tell us a little about what you need."),
    consent: z.literal(true, { message: "Please agree to be contacted about your enquiry." }),
    fields: z.record(z.string().max(60), z.union([z.string().max(2000), z.boolean()])).optional().default({}),
    cadFileToken: z.string().max(100).nullish(),
    resumeFileToken: z.string().max(100).nullish(),
    /** Incubation Centre registration: the pitch deck. */
    pptFileToken: z.string().max(100).nullish(),
    /** The website page the visitor came from. */
    source: z.string().max(500).nullish(),
  })
  .refine((v) => Object.keys(v.fields).length <= 40, { message: "Too many form fields.", path: ["fields"] });

export type WebsiteEnquiryBody = z.output<typeof websiteEnquirySchema>;

async function websiteSourceId(db: DB): Promise<string> {
  const [row] = await db.select({ id: crmSources.id }).from(crmSources).where(eq(crmSources.name, "Website"));
  if (row) return row.id;
  const [last] = await db.select({ n: crmSources.sortOrder }).from(crmSources).orderBy(asc(crmSources.sortOrder));
  const [added] = await db.insert(crmSources).values({ name: "Website", sortOrder: (last?.n ?? 0) + 1 }).returning({ id: crmSources.id });
  return added.id;
}

export interface ReceiveOptions {
  /** Replaceable in tests: does the uploaded file exist in storage? */
  fileExists?: Parameters<typeof confirmWebsiteFiles>[3];
  /** Replaceable in tests: the GST lookup. */
  gst?: (db: DB, gstin: string, now: Date) => Promise<GstLookup>;
  /** Send the emails (default yes). */
  notify?: boolean;
}

export async function receiveWebsiteEnquiry(db: DB, body: WebsiteEnquiryBody, now: Date, o: ReceiveOptions = {}) {
  // Job applications are not sales enquiries: they never go into the CRM (db/job-application-writer.ts).
  if (body.serviceId === CAREERS_SERVICE_ID) throw new Error("A careers application can't become a CRM enquiry: use receiveJobApplication.");
  // Attachments must really be in storage before the enquiry is saved.
  const tokens = [body.cadFileToken, body.resumeFileToken, body.pptFileToken].filter((t): t is string => !!t);
  const confirmed = await confirmWebsiteFiles(db, tokens, now, o.fileExists);
  const byToken = new Map(confirmed.map((c) => [c.token, c.fileId]));

  const asRecord: WebsiteEnquiry = {
    id: "",
    createdAt: now.toISOString(),
    referenceCode: "",
    serviceId: body.serviceId,
    kind: body.kind,
    name: body.name,
    company: body.company,
    companyAddress: body.companyAddress,
    gstin: body.gstin,
    companyType: body.companyType,
    email: body.email,
    phone: body.phone,
    subject: body.subject,
    message: body.message,
    consentAt: now.toISOString(),
    fields: body.fields,
    cadFileToken: body.cadFileToken ?? null,
    resumeFileToken: body.resumeFileToken ?? null,
    pptFileToken: body.pptFileToken ?? null,
    source: body.source ?? null,
  };
  const m = mapWebsiteEnquiry(asRecord, now);

  // Company details from the GSTIN: an ERP customer first, then saved details, then the GST service.
  let customerId: string | null = null;
  if (m.gstin) {
    const found = await (o.gst ?? lookupGstin)(db, m.gstin, now).catch(() => ({ found: false, reason: "unavailable" }) as GstLookup);
    if (found.found) {
      if (found.source === "customer" && found.customerId) customerId = found.customerId;
      const c = found.company;
      if (c.legalName) m.details["Registered name (GST)"] = c.legalName;
      if (c.address) m.details["Registered address (GST)"] = c.address;
      if (c.status) m.details["GST status"] = c.status;
      if (found.source === "lookup") await saveGstCompany(db, c, "lookup", now).catch(() => undefined);
    }
    if (!customerId) {
      const [cust] = await db.select({ id: customers.id }).from(customers).where(eq(customers.gstin, m.gstin)).limit(1);
      customerId = cust?.id ?? null;
    }
  }

  const route = await routeFor(db, body.serviceId);
  const lead = await createLead(
    db,
    {
      title: m.title,
      sourceId: await websiteSourceId(db),
      customerId,
      companyName: m.companyName,
      contactName: m.contactName,
      phone: m.phone,
      email: m.email,
      category: m.category,
      isMcciaMember: m.isMcciaMember,
      deptCodes: route.deptCode ? [route.deptCode] : [],
      assignedTo: route.assigneeId,
      notes: m.notes,
    },
    {
      untrusted: true,
      createdAt: now,
      createdBy: "Website",
      createdMessage: `Created via website (${route.label})`,
      website: {
        websiteRef: null,
        websiteTopic: body.serviceId,
        websiteDetails: m.details,
        consentAt: now,
        cameFrom: m.cameFrom,
        files: m.attachments.filter((a) => byToken.has(a.token)).map((a) => ({ fileId: byToken.get(a.token)!, label: a.label })),
      },
    },
  );
  // History: in the Activity log as done by "Website".
  await db
    .insert(activityLog)
    .values({ userId: null, area: "CRM", action: "created via website", entityType: "lead", entityId: lead.id, summary: `Created via website: ${lead.leadNo}, ${route.label}, ${lead.companyName}`.slice(0, 600) })
    .catch(() => undefined);

  if (o.notify !== false) {
    await noticeNewEnquiry(db, lead.id);
    await notifyNewWebsiteEnquiry(db, lead.id);
  }
  return { reference: lead.leadNo, leadId: lead.id };
}
