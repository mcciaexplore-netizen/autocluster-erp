import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { PcsPdf } from "@/lib/pdf/pcs-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { getPcsSheet } from "@/lib/purchase-data";

/** A price comparison statement (PCS) as a PDF, with the letterhead from Settings. */
export async function GET(request: Request, ctx: RouteContext<"/purchase/pcs/[id]/pdf">) {
  const gate = await routeAllow("purchase.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const sheet = await getPcsSheet(id);
  if (!sheet) return new Response("This PCS could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<PcsPdf s={sheet} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), sheet.pcsNo);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="PCS-${sheet.pcsNo.replaceAll("/", "-")}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
