import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getReceiptPdfModel } from "@/lib/invoicing-pdf-data";
import { viewDepts } from "@/lib/invoicing/scope";
import { ReceiptPdf } from "@/lib/pdf/invoicing-pdf";

/** The receipt of one payment received on a raised tax invoice, as a PDF (only while Settings > Invoicing has receipts on). */
export async function GET(request: Request, ctx: RouteContext<"/invoicing/invoices/[id]/receipts/[paymentId]/pdf">) {
  const gate = await routeAllow("invoicing.view", { module: "invoicing" });
  if (gate.denied) return gate.denied;
  const { id, paymentId } = await ctx.params;
  const uuidLike = /^[0-9a-f-]{36}$/i;
  if (!uuidLike.test(id) || !uuidLike.test(paymentId)) return new Response("This receipt could not be found.", { status: 404 });
  const model = await getReceiptPdfModel(id, paymentId, viewDepts(gate.me));
  if (!model) return new Response("This receipt could not be found. Payment receipts may be switched off in Settings > Invoicing.", { status: 404 });
  const pdf = await renderToBuffer(<ReceiptPdf model={model} />);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = `Receipt-${model.number.replaceAll("/", "-")}.pdf`;
  return new Response(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`, "Cache-Control": "no-store" },
  });
}
