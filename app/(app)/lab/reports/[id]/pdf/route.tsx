import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getReportPage } from "@/lib/lab-report-data";
import { estimatedPages, fileSafe, pagesOf, photoDataUrls } from "@/lib/lab-pdf-data";
import { ReportPdf } from "@/lib/pdf/lab-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";

/**
 * A test report as a PDF: only once it is issued (a draft can be printed from the screen with a "Not issued" mark, but it is not a PDF a
 * customer can be given). The page count printed in field 13 is checked against the real number of pages: when the estimate was wrong the
 * report is drawn again with the true count.
 */
export async function GET(request: Request, ctx: RouteContext<"/lab/reports/[id]/pdf">) {
  const gate = await routeAllow("lab.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const version = new URL(request.url).searchParams.get("version");
  const r = await getReportPage(id, version);
  if (!r) return new Response("This report could not be found.", { status: 404 });
  if (!r.can.pdf) return new Response("The PDF can be downloaded once the report is issued.", { status: 409 });
  const photos = await photoDataUrls(r.content);
  let pages = estimatedPages(r);
  let rendered = new Uint8Array(await renderToBuffer(<ReportPdf r={r} photos={photos} pages={pages} />));
  const real = await pagesOf(rendered);
  if (real !== pages) {
    pages = real;
    rendered = new Uint8Array(await renderToBuffer(<ReportPdf r={r} photos={photos} pages={pages} />));
  }
  const pdf = await stampPageNumbers(rendered, r.number);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Test-report-${fileSafe(r.number)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
