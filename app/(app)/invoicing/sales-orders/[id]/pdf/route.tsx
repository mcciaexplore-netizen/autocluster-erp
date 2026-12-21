import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getSalesOrderPdfModel } from "@/lib/invoicing-pdf-data";
import { viewDepts } from "@/lib/invoicing/scope";
import { FOOTER_STAMP, SalesOrderPdf } from "@/lib/pdf/invoicing-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";

/** A sales order as a PDF (PDF only: there is no Word version). A draft is stamped DRAFT; a cancelled one CANCELLED. */
export async function GET(request: Request, ctx: RouteContext<"/invoicing/sales-orders/[id]/pdf">) {
  const gate = await routeAllow("invoicing.view", { module: "invoicing" });
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("This sales order could not be found.", { status: 404 });
  const model = await getSalesOrderPdfModel(id, viewDepts(gate.me));
  if (!model) return new Response("This sales order could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<SalesOrderPdf model={model} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), model.number || "Draft", FOOTER_STAMP);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = `Sales-order-${(model.number || "draft").replaceAll("/", "-")}.pdf`;
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`, "Cache-Control": "no-store" },
  });
}
