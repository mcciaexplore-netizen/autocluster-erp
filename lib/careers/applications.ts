/**
 * Job applications from the website's careers form (no database): statuses, numbers, and which opening an application
 * is for. Applications are not sales enquiries: they never go into the CRM (lib/crm/website-enquiry.ts sends them here).
 */

/**
 * HR > Recruitment's hiring stages (Issue #92), in pipeline order. The stored values stay the ones the applications already have:
 * NEW is "Applied" (where the website's applications land), SHORTLISTED is "Interview"; OFFERED is new.
 */
export const APPLICATION_STATUSES = ["NEW", "SHORTLISTED", "OFFERED", "HIRED", "REJECTED"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const isApplicationStatus = (v: unknown): v is ApplicationStatus => typeof v === "string" && (APPLICATION_STATUSES as readonly string[]).includes(v);

export const APPLICATION_STATUS: Record<ApplicationStatus, { label: string; cls: string }> = {
  NEW: { label: "Applied", cls: "bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-950 dark:text-sky-100 dark:border-sky-800" },
  SHORTLISTED: { label: "Interview", cls: "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-800" },
  OFFERED: { label: "Offered", cls: "bg-violet-100 text-violet-900 border-violet-200 dark:bg-violet-950 dark:text-violet-100 dark:border-violet-800" },
  HIRED: { label: "Hired", cls: "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-100 dark:border-emerald-800" },
  REJECTED: { label: "Rejected", cls: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700" },
};

/** The website's careers form id (serviceId). */
export const CAREERS_SERVICE_ID = "careers";

/** "ACDRI/EN" (the enquiry prefix) → "ACDRI/JA": applications are numbered like enquiries, in their own series. */
export function applicationPrefix(enquiryPrefix: string | null | undefined): string {
  const org = (enquiryPrefix ?? "").split("/")[0]?.trim();
  return org ? `${org}/JA` : "JA";
}

const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
/** "BDCO: Quotation & ERP Executive" → "quotation and erp executive": a short team code before a colon is left out. */
const core = (s: string) => norm(s.replace(/^\s*[A-Za-z]{2,6}\s*:\s*/, ""));

/** The opening an applicant means: the same title (ignoring case, punctuation, "&" or "and", and a team code like "BDCO:"), published ones first. */
export function matchOpening<T extends { id: string; title: string; status: string }>(position: string, openings: T[]): T | null {
  const want = core(position);
  if (!want) return null;
  const same = openings.filter((o) => core(o.title) === want);
  return same.find((o) => o.status === "PUBLISHED") ?? same[0] ?? null;
}
