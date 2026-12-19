/**
 * "Waiting for me to ask" on My approvals (see db/quote-to-ask.ts): only for a person who can see quotations (Quotations is on), and then
 * only the ones the approval table lets ask for a rate or discount (row 1).
 */
import "server-only";
import { db } from "@/db";
import { loadToAsk, type ToAskItem, type ToAskSection } from "@/db/quote-to-ask";
import { allow } from "@/lib/auth/guard";

export type { ToAskItem, ToAskSection };

export async function getToAsk(userId: string): Promise<ToAskSection> {
  const g = await allow("quotes.view");
  if (!g.ok) return { canAsk: false, items: [] }; // Quotations is off, or the person cannot see quotations
  return loadToAsk(db, userId);
}
