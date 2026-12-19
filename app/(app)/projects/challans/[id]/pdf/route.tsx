import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { ChallanPdf } from "@/lib/pdf/challan-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { getChallanSheet } from "@/lib/projects-data";

/** A challan as a PDF, with the letterhead and company details from Settings. */
export async function GET(request: Request, ctx: RouteContext<"/projects/challans/[id]/pdf">) {
  const gate = await routeAllow("projects.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const c = await getChallanSheet(id);
  if (!c) return new Response("This challan could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<ChallanPdf c={c} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), c.number);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Challan-${c.number.replaceAll("/", "-")}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
