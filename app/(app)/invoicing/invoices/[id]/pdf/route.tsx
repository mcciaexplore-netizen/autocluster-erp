import { routeAllow } from "@/lib/auth/guard";
import { getInvoicePdfModel } from "@/lib/invoicing-pdf-data";
import { viewDepts } from "@/lib/invoicing/scope";
import { renderInvoicePdf } from "@/lib/pdf/invoice-render";

/** A tax or proforma invoice as a PDF (PDF only: there is no Word version). A draft is stamped DRAFT; a cancelled one CANCELLED. */
export async function GET(request: Request, ctx: RouteContext<"/invoicing/invoices/[id]/pdf">) {
  const gate = await routeAllow("invoicing.view", { module: "invoicing" });
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("This invoice could not be found.", { status: 404 });
  const model = await getInvoicePdfModel(id, viewDepts(gate.me));
  if (!model) return new Response("This invoice could not be found.", { status: 404 });
  const pdf = await renderInvoicePdf(model);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = `${model.title.replaceAll(" ", "-")}-${(model.number || "draft").replaceAll("/", "-")}.pdf`;
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`, "Cache-Control": "no-store" },
  });
}
