import { eq } from "drizzle-orm";
import { db } from "@/db";
import { trfForms } from "@/db/schema";
import { routeAllow } from "@/lib/auth/guard";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { trfDocx, trfFileName } from "@/lib/quotes/trf";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Test Request Form as a Word file, for the people who may work on Test Request Forms ("quotes.trf") and on that enquiry. */
export async function GET(_request: Request, ctx: RouteContext<"/api/trf/[id]/docx">) {
  const gate = await routeAllow("quotes.trf");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return new Response("This form could not be found.", { status: 404 });
  const [f] = await db.select().from(trfForms).where(eq(trfForms.id, id));
  if (!f) return new Response("This form could not be found.", { status: 404 });
  try {
    await assertLeadsInScope(leadScopeOf(gate.me), [f.leadId]);
  } catch {
    return new Response("You can only open the forms of enquiries in your own departments.", { status: 403 });
  }
  const bytes = await trfDocx(f.data);
  return new Response(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${trfFileName(f.data.enquiryNo)}"`,
      "Cache-Control": "no-store",
    },
  });
}
