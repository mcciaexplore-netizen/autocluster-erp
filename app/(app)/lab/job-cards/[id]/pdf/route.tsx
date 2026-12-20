import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getJobCardPage } from "@/lib/lab-data";
import { fileSafe } from "@/lib/lab-pdf-data";
import { JobCardPdf } from "@/lib/pdf/lab-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";

/** A job card as a PDF, with the letterhead and the document-control footer from Settings. */
export async function GET(request: Request, ctx: RouteContext<"/lab/job-cards/[id]/pdf">) {
  const gate = await routeAllow("lab.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const d = await getJobCardPage(id);
  if (!d) return new Response("This could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<JobCardPdf d={d} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), `Job card ${d.projectRef}`);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Job-card-${fileSafe(d.projectRef)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
