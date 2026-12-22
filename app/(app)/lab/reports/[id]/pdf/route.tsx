import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getReportPage } from "@/lib/lab-report-data";
import { estimatedPages, fileSafe, layoutImages, pagesOf, photoDataUrls } from "@/lib/lab-pdf-data";
import { ReportPdf } from "@/lib/pdf/lab-report-pdf";

/**
 * A test report as a PDF: only once it is issued (a draft can be printed from the screen with a "Not issued" mark, but it is not a PDF a
 * customer can be given). The page count printed on the first page is checked against the real number of pages: when the estimate was wrong
 * the report is drawn again with the true count. "Page x of N" in the footer is drawn by the PDF library, so it is the real count too.
 */
export async function GET(request: Request, ctx: RouteContext<"/lab/reports/[id]/pdf">) {
  const gate = await routeAllow("lab.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const version = new URL(request.url).searchParams.get("version");
  const first = await getReportPage(id, version);
  // While an amendment is under way the PDF is of the version the customer holds (Issue #97), not of the amendment being prepared.
  const r = first && version === null && first.pdfVersion !== null ? await getReportPage(id, String(first.pdfVersion)) : first;
  if (!r) return new Response("This report could not be found.", { status: 404 });
  if (!r.can.pdf) return new Response("The PDF can be downloaded once the report is issued.", { status: 409 });
  const photos = await photoDataUrls(r.content);
  const images = await layoutImages(r.layout);
  let pages = estimatedPages(r);
  let pdf = new Uint8Array(await renderToBuffer(<ReportPdf r={r} photos={photos} images={images} pages={pages} />));
  const real = await pagesOf(pdf);
  if (real !== pages) {
    pages = real;
    pdf = new Uint8Array(await renderToBuffer(<ReportPdf r={r} photos={photos} images={images} pages={pages} />));
  }
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Test-report-${fileSafe(r.number)}${r.amendNo > 0 ? `-Amendment-${r.amendNo}` : ""}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
