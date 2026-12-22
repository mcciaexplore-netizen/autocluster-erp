import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { OrderPdf } from "@/lib/pdf/purchase-order-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { getOrderSheet } from "@/lib/purchase-data";

/** A purchase order as a PDF, with the letterhead from Settings. */
export async function GET(request: Request, ctx: RouteContext<"/purchase/orders/[id]/pdf">) {
  const gate = await routeAllow("purchase.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const sheet = await getOrderSheet(id);
  if (!sheet) return new Response("This purchase order could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<OrderPdf o={sheet} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), sheet.poNo);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="PO-${sheet.poNo.replaceAll("/", "-")}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
