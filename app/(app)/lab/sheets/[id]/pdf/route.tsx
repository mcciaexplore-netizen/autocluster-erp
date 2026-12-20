import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { getSheetPage } from "@/lib/lab-data";
import { fileSafe } from "@/lib/lab-pdf-data";
import { SheetPdf } from "@/lib/pdf/lab-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";

/** A raw data sheet as a PDF, with the letterhead and the document-control footer from Settings. */
export async function GET(request: Request, ctx: RouteContext<"/lab/sheets/[id]/pdf">) {
  const gate = await routeAllow("lab.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const d = await getSheetPage(id);
  if (!d) return new Response("This could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<SheetPdf d={d} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), `Data sheet ${d.projectRef}`);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Data-sheet-${fileSafe(d.projectRef)}-${fileSafe(d.testName)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
