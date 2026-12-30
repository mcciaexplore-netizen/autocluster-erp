import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getReportPage } from "@/lib/lab-report-data";
import { estimatedPages, fileSafe, layoutImages, pagesOf, photoDataUrls } from "@/lib/lab-pdf-data";
import { ReportPdf } from "@/lib/pdf/lab-report-pdf";

/**
 * A test report as a PDF, the one file behind Preview, Print and Download:
 *  - an issued report gives the issued version; while an amendment is under way that is still the version the customer holds (Issue #97);
 *  - a report that is not issued yet (a draft, in review, waiting to be issued) gives the report as it is saved, with a "Not issued" mark
 *    across every page, so it can be read and printed but is never taken for the issued report;
 *  - `?preview=1` always gives the report as it is saved now: for an amendment under way that is the amendment, marked "Not issued".
 * The page count printed on the first page is checked against the real number of pages: when the estimate was wrong the report is drawn
 * again with the true count. "Page x of N" in the footer is drawn by the PDF library, so it is the real count too.
 */
export async function GET(request: Request, ctx: RouteContext<"/lab/reports/[id]/pdf">) {
  const gate = await routeAllow("lab.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const query = new URL(request.url).searchParams;
  const version = query.get("version");
  const preview = query.get("preview") === "1";
  const first = await getReportPage(id, version);
  // While an amendment is under way Print and Download give the version the customer holds (Issue #97); only Preview shows the amendment being prepared.
  const r = first && !preview && version === null && first.pdfVersion !== null ? await getReportPage(id, String(first.pdfVersion)) : first;
  if (!r) return new Response("This report could not be found.", { status: 404 });
  const photos = await photoDataUrls(r.content);
  const images = await layoutImages(r.layout, r.nablMarkFileId);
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
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Test-report-${fileSafe(r.number)}${r.amendNo > 0 ? `-Amendment-${r.amendNo}` : ""}${r.notIssued ? "-DRAFT" : ""}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
