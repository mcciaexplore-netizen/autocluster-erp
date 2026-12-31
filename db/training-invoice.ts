/** The invoice of a training bill. Kept free of Next.js imports. */
import { eq, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { invoiceDocs } from "./schema";

/** The invoice a person is billed on now: the one made for them, or the one that replaced it after a cancellation. Null: they can be billed. */
export async function liveInvoice(tx: DB | Tx, docId: string | null): Promise<{ id: string; number: string | null; status: string } | null> {
  for (let id = docId, i = 0; id && i < 20; i++) {
    const [d] = await tx.select({ id: invoiceDocs.id, number: invoiceDocs.number, status: invoiceDocs.status }).from(invoiceDocs).where(eq(invoiceDocs.id, id));
    if (!d) return null;
    if (d.status !== "CANCELLED") return d;
    const [next] = await tx.select({ id: invoiceDocs.id }).from(invoiceDocs).where(eq(invoiceDocs.replacesId, d.id)).orderBy(sql`${invoiceDocs.createdAt} desc`).limit(1);
    id = next?.id ?? null;
  }
  return null;
}
