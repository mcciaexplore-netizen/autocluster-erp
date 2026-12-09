/**
 * The saved bank accounts of one vendor, for the request forms. Needs `submit.create` or `finance.view`.
 *
 * The original's restrictedToEmails rule is applied INSIDE the database query (see
 * listVisibleBankAccounts), using the SIGNED-IN person's own email: a restricted account is never read
 * for anyone else, and the answer has exactly the same shape as for a vendor with no saved accounts, with
 * nothing hinting that a restricted one was left out. There is no `?email=` parameter.
 * A vendor of another organisation gives the same empty answer.
 * Answer: { accounts: [{ id, bankAccountNo, bankIfsc, beneficiaryName, lastUsedAt, bankName }] }, most recently used first.
 */
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { listVisibleBankAccounts } from "@/db/payadv/vendor-writer";
import { routeAllowPa } from "@/lib/payadv/context";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa(["submit.create", "finance.view"]);
  if (gate.denied) return gate.denied;
  const { id } = await params;
  if (!UUID_RE.test(id)) return Response.json({ accounts: [] }, { headers: { "Cache-Control": "no-store" } });
  const accounts = await listVisibleBankAccounts(db, gate.ctx.org.id, id, gate.ctx.user.email);
  return Response.json({ accounts }, { headers: { "Cache-Control": "no-store" } });
}
