import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { DeliveryPdf } from "@/lib/pdf/delivery-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { getDeliverySheet } from "@/lib/projects-data";

/** The delivery challan for the customer as a PDF, with the letterhead and company details from Settings. */
export async function GET(request: Request, ctx: RouteContext<"/projects/deliveries/[id]/pdf">) {
  const gate = await routeAllow("projects.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const c = await getDeliverySheet(id);
  if (!c) return new Response("This delivery could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<DeliveryPdf d={c} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), c.number);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Delivery-challan-${c.number.replaceAll("/", "-")}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
