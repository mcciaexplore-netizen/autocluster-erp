/**
 * Who may open a file that a purchase form keeps (uploaded with the same drag-and-drop box as the CRM files, so its kind alone says
 * nothing about it): the agreement of a vendor follows Purchase > Vendors (purchase.vendors). Returns null when no purchase form uses
 * the file (the caller then goes on with its own rules), otherwise whether this person may open it. Called from lib/file-access.ts.
 */
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { purVendorProfiles } from "@/db/schema-purchase";
import { can, type Grants } from "@/lib/auth/can";

type Me = { id: string; grants: Grants; teamMemberId: string };

export async function mayOpenPurchaseFile(db: DB, me: Me, fileId: string): Promise<boolean | null> {
  const [agreement] = await db.select({ id: purVendorProfiles.vendorId }).from(purVendorProfiles).where(eq(purVendorProfiles.agreementFileId, fileId)).limit(1);
  let used = false;
  if (agreement) {
    used = true;
    if (can(me, "purchase.vendors")) return true;
  }
  return used ? false : null;
}
