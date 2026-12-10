/** Page numbers and links for the master-data lists (25 vendors / 50 staff per page). Pure. */

export const VENDOR_PAGE_SIZE = 25;
export const STAFF_PAGE_SIZE = 50;

/** "?page=abc", "0", "-3" and "2.7" all become a sensible page number. */
export function pageNumber(raw: string | string[] | undefined): number {
  const n = Math.floor(Number(Array.isArray(raw) ? raw[0] : raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 100000) : 1;
}

/** A list address with the filters kept and the page set. Empty filters are left out. Never a page below one. */
export function pageHref(basePath: string, filters: Record<string, string | undefined>, page: number): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    const t = v?.trim();
    if (t) params.set(k, t);
  }
  params.set("page", String(Math.max(1, page)));
  return `${basePath}?${params.toString()}`;
}

export const vendorPageHref = (page: number, query: string, status?: string) => pageHref("/payment-desk/vendors", { q: query, status }, page);

/** Escapes % _ and \ so that what a person types is searched for literally (used with ILIKE). */
export const likeContains = (text: string) => `%${text.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
