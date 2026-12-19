"use server";

import { allow } from "@/lib/auth/guard";
import { getCustomerHistory, type CustomerHistory } from "@/lib/quotes-data";

/** The customer history pop-up on a quotation: earlier quotations, negotiation notes, issues and the red flag. Needs "quotes.view". */
export async function customerHistoryAction(companyId: string): Promise<{ ok: true; history: CustomerHistory } | { ok: false; message: string }> {
  const g = await allow("quotes.view");
  if (!g.ok) return g;
  const h = await getCustomerHistory(companyId);
  if (!h) return { ok: false, message: "This company could not be found." };
  return { ok: true, history: h };
}
