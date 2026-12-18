/**
 * Job openings for the demo (Settings > Job openings, and the website's /careers): five published,
 * one draft and one retired, so every state shows.
 */
import type { DB, Tx } from "../db/client";
import { jobOpenings } from "../db/schema";

const OPENINGS = [
  { title: "Enquiry & Documentation Executive", qualification: "Graduate, any stream", experience: "Fresher with good Excel skills, or 1–3 years", summary: "Logs customer enquiries, quotation status and order progress, and follows up with the quotation, lab and machine shop teams.", vacancies: null, status: "PUBLISHED" },
  { title: "Quotation & ERP Executive", qualification: "Graduate / Diploma (Mechanical)", experience: "1–3 years preferred", summary: "Prepares customer quotations from technical inputs, processes approved orders and invoices in the ERP, and works with the department heads and the lab team.", vacancies: null, status: "PUBLISHED" },
  { title: "Business Development Executive", qualification: "Graduate, marketing background", experience: "2–4 years", summary: "Promotes the machine shop, 3D printing and testing labs: customer visits, exhibitions, website and social updates, and payment follow-ups.", vacancies: 1, status: "PUBLISHED" },
  { title: "Lab Assistant, Rubber & Polymer Lab", qualification: "M.Sc (Polymer) / B.Sc (Chemistry)", experience: "Fresher", summary: "Supports polymer and material testing on FTIR, TGA, DSC, UTM and weathering instruments under ISO 17025 procedures.", vacancies: 3, status: "PUBLISHED" },
  { title: "VMC Operator", qualification: "ITI (NCVT) / Diploma", experience: "3–5 years", summary: "Sets up and runs VMC machines from technical drawings; hands-on 5-axis experience gets extra weight.", vacancies: 2, status: "PUBLISHED" },
  { title: "Metrology Engineer (CMM)", qualification: "B.E. / Diploma (Mechanical)", experience: "2–5 years on CMM", summary: "Programs and runs CMM inspections and writes the reports customers receive.", vacancies: 1, status: "DRAFT" },
  { title: "VMC Machine Operator (Trainee)", qualification: "Diploma (Mechanical) or ITI (Machinist)", experience: "Fresher", summary: "On-the-job training on VMCs under supervision, with a path to operator and machine setter.", vacancies: null, status: "RETIRED" },
] as const;

export async function loadOpeningsDemo(db: DB | Tx, now = new Date()) {
  const day = 86400_000;
  await db.insert(jobOpenings).values(
    OPENINGS.map((o, i) => ({
      ...o,
      sortOrder: i + 1,
      publishedAt: o.status === "DRAFT" ? null : new Date(now.getTime() - (40 - i * 5) * day),
      retiredAt: o.status === "RETIRED" ? new Date(now.getTime() - 3 * day) : null,
      updatedBy: "Demo",
      createdAt: new Date(now.getTime() - (45 - i * 5) * day),
      updatedAt: now,
    })),
  );
}
