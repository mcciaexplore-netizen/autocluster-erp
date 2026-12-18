/**
 * Company details from a GSTIN, for the website's forms and for staff. Our own records first:
 * 1. an ERP customer with that GSTIN, 2. details found earlier (kept 180 days, as the website did),
 * 3. the GST lookup service (a licensed GSP; GSTN has no public lookup), saved for next time.
 *
 * The service is set with GST_VERIFY_API_URL and GST_VERIFY_API_KEY (as on the website). Its answer
 * is read in the usual GSP shape (lgnm / tradeNam / pradr / sts); only `normalizeGstResponse`
 * changes if another provider is used.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { customers, gstCompanies } from "@/db/schema";

export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z]\dZ[A-Z\d]$/;
const KEEP_MS = 180 * 24 * 60 * 60 * 1000;

export interface GstCompany {
  gstin: string;
  legalName: string;
  tradeName: string;
  address: string;
  state: string;
  pincode: string;
  status: string;
}

export type GstLookup =
  | { found: true; source: "customer" | "saved" | "lookup"; company: GstCompany; customerId?: string }
  | { found: false; reason: "not-found" | "not-configured" | "unavailable" };

export function gstServiceConfigured(): boolean {
  return !!(process.env.GST_VERIFY_API_URL?.trim() && process.env.GST_VERIFY_API_KEY?.trim());
}

/** The GSP's answer in our shape. */
export function normalizeGstResponse(gstin: string, raw: Record<string, unknown>): GstCompany {
  const addr = raw.pradr as Record<string, unknown> | undefined;
  const detail = (addr?.addr as Record<string, unknown>) ?? {};
  const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
  return {
    gstin,
    legalName: str(raw.lgnm ?? raw.legalName),
    tradeName: str(raw.tradeNam ?? raw.tradeName ?? raw.lgnm),
    address: str(addr?.adr ?? raw.address),
    state: str(detail.stcd ?? raw.state),
    pincode: str(detail.pncd ?? raw.pincode),
    status: str(raw.sts ?? raw.status),
  };
}

export async function lookupGstin(db: DB, gstin: string, now: Date, fetcher: typeof fetch = fetch): Promise<GstLookup> {
  const [c] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.gstin, gstin), isNull(customers.deletedAt)))
    .limit(1);
  if (c) {
    const address = [c.addressLine1, c.addressLine2, c.city].filter(Boolean).join(", ");
    return {
      found: true,
      source: "customer",
      customerId: c.id,
      company: { gstin, legalName: c.companyName, tradeName: c.companyName, address, state: c.state ?? "", pincode: c.pincode ?? "", status: "" },
    };
  }

  const [saved] = await db.select().from(gstCompanies).where(eq(gstCompanies.gstin, gstin));
  if (saved && now.getTime() - saved.lastVerifiedAt.getTime() < KEEP_MS) {
    const { legalName, tradeName, address, state, pincode, gstStatus } = saved;
    return { found: true, source: "saved", company: { gstin, legalName, tradeName, address, state, pincode, status: gstStatus } };
  }

  if (!gstServiceConfigured()) return { found: false, reason: "not-configured" };
  const base = process.env.GST_VERIFY_API_URL!.trim().replace(/\/$/, "");
  let res: Response;
  try {
    res = await fetcher(`${base}/${encodeURIComponent(gstin)}`, { headers: { Authorization: `Bearer ${process.env.GST_VERIFY_API_KEY!.trim()}` }, signal: AbortSignal.timeout(8000) });
  } catch {
    return { found: false, reason: "unavailable" };
  }
  if (res.status === 404) return { found: false, reason: "not-found" };
  if (!res.ok) return { found: false, reason: "unavailable" };
  const company = normalizeGstResponse(gstin, (await res.json()) as Record<string, unknown>);
  await saveGstCompany(db, company, "lookup", now);
  return { found: true, source: "lookup", company };
}

export async function saveGstCompany(db: DB, c: GstCompany, source: "lookup" | "website", verifiedAt: Date) {
  const row = { legalName: c.legalName, tradeName: c.tradeName, address: c.address, state: c.state, pincode: c.pincode, gstStatus: c.status, source, lastVerifiedAt: verifiedAt };
  await db
    .insert(gstCompanies)
    .values({ gstin: c.gstin, ...row })
    .onConflictDoUpdate({ target: gstCompanies.gstin, set: row });
}
