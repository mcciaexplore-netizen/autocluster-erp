import { renderToBuffer } from "@react-pdf/renderer";
import { moneyView, routeAllow } from "@/lib/auth/guard";
import { getQuotationWithPrices, getSettings } from "@/lib/data";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { QuotationPdf } from "@/lib/pdf/quotation-pdf";
import { viewFromSaved } from "@/lib/quote-view";
import { AcdriQuotationPdf } from "@/lib/pdf/acdri-quotation-pdf";
import { getAcdriDetail } from "@/lib/quotes-data";
import { quotationPdfBlock } from "@/lib/quotes/pdf-gate";

export async function GET(request: Request, ctx: RouteContext<"/quotations/[id]/pdf">) {
  const gate = await routeAllow("quotes.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const download0 = new URL(request.url).searchParams.get("download") === "1";
  // ACDRI's own sheet (Module 4): everyone who can see the quotation sees its prices.
  const acdri = await getAcdriDetail(id);
  if (acdri) {
    const rev = new URL(request.url).searchParams.get("version");
    const picked = rev ? acdri.revisions.find((r) => r.id === rev) : undefined;
    // Not before the rate or discount is approved (Issue #101): the same sentence as on the page, with 409 like the lab report.
    const blocked = quotationPdfBlock({ approvalState: acdri.q.approvalState, version: picked ? { kind: picked.kind, status: picked.status } : null });
    if (blocked) return new Response(blocked, { status: 409, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    const chosen = picked?.sheet ?? null;
    const rendered = await renderToBuffer(<AcdriQuotationPdf sheet={chosen ?? acdri.sheet} />);
    const pdf = await stampPageNumbers(new Uint8Array(rendered), acdri.q.quoteNo);
    return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download0 ? "attachment" : "inline"}; filename="Quotation-${acdri.q.quoteNo.replaceAll("/", "-")}${acdri.q.revLabel && acdri.q.revLabel !== "Original" ? "-" + acdri.q.revLabel : ""}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }
  // The PDF shows prices, so it also needs "money.sale_prices".
  if (!moneyView(gate.me).sale) return new Response("Only people who can see prices can open the quotation PDF.", { status: 403 });
  const [q, settings] = await Promise.all([getQuotationWithPrices(id), getSettings()]);
  if (!q) return new Response("This quotation could not be found.", { status: 404 });

  const rendered = await renderToBuffer(<QuotationPdf view={viewFromSaved(q, settings)} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), q.quoteNo);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = `Quotation-${q.quoteNo.replaceAll("/", "-")}.pdf`;
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
