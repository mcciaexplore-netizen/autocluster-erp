/** What was invoiced, adjusted, received and is still owed on a tax invoice. Kept apart so other modules can read it without the payment writer. */
import { eq, sql } from "drizzle-orm";
import { balanceOf } from "@/lib/invoicing/dues";
import { toPaise } from "@/lib/pricing";
import type { DB, Tx } from "./client";
import { notesTotals } from "./invoicing-note-writer";
import { payments, type InvoiceDoc } from "./schema";

export interface Figures {
  grandPaise: number;
  debitPaise: number;
  creditPaise: number;
  receivedPaise: number;
  tdsPaise: number;
  balancePaise: number;
}

/** What was invoiced, adjusted by notes, and received, for one raised tax invoice. */
export async function figuresOf(db: DB | Tx, doc: Pick<InvoiceDoc, "id" | "grandTotal" | "invoiceId">): Promise<Figures> {
  const notes = await notesTotals(db, doc.id);
  const [paid] = doc.invoiceId ? await db.select({ a: sql<string>`coalesce(sum(${payments.amount}), 0)`, t: sql<string>`coalesce(sum(${payments.tdsAmount}), 0)` }).from(payments).where(eq(payments.invoiceId, doc.invoiceId)) : [{ a: "0", t: "0" }];
  const f = { grandPaise: toPaise(doc.grandTotal), debitPaise: notes.debitsPaise, creditPaise: notes.creditsPaise, receivedPaise: toPaise(paid.a), tdsPaise: toPaise(paid.t) };
  return { ...f, balancePaise: balanceOf(f) };
}
