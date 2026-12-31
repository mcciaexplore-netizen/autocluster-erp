/** Where a notice leads. Plain functions: safe in the browser, the server and the tests. */
import { MODULES, type ModuleKey } from "@/lib/modules";

/** The first part of a page's address, and the module it belongs to. Pages not listed (Profile, Settings) are always on. */
const MODULE_OF: Record<string, ModuleKey> = {
  crm: "crm", customers: "customers", quotations: "quotations", projects: "projects", lab: "lab", invoicing: "invoicing", maintenance: "maintenance",
  dashboard: "dashboard", admin: "admin", "admin-requests": "admin", documents: "documents", training: "training", incubation: "incubation", "my-approvals": "organisation", orders: "orders", planning: "planning", inventory: "inventory", purchase: "purchase",
  venues: "venues", "rate-card": "ratecard", events: "events", "payment-desk": "payment-desk", approvals: "approvals", hr: "hr", "hr-hub": "hr",
  attendance: "attendance", meals: "meals", "audio-translation": "audio",
};

export const moduleOfPage = (path: string): ModuleKey | null => MODULE_OF[path.split(/[/?#]/)[1] ?? ""] ?? null;

/** The page a notice opens, or no page and the module's name when that module is switched off. Only pages of this site are opened. */
export function noticeTarget(link: string | null, off: readonly ModuleKey[]): { link: string | null; offModule: string | null } {
  if (!link || !/^\/(?![/\\])/.test(link)) return { link: null, offModule: null };
  const key = moduleOfPage(link);
  if (key && off.includes(key)) return { link: null, offModule: MODULES.find((m) => m.key === key)?.label ?? key };
  return { link, offModule: null };
}
