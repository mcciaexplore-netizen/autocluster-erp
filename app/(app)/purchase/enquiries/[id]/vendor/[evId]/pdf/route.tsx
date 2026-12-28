import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { VendorEnquiryPdf } from "@/lib/pdf/vendor-enquiry-pdf";
import { stampPageNumbers } from "@/lib/pdf/page-numbers";
import { getEnquirySheet } from "@/lib/purchase-enquiry-data";

/** One question to one vendor as a PDF, with the letterhead from Settings: printed and sent while email is not connected. */
export async function GET(request: Request, ctx: RouteContext<"/purchase/enquiries/[id]/vendor/[evId]/pdf">) {
  const gate = await routeAllow("purchase.view", { module: "purchase" });
  if (gate.denied) return gate.denied;
  const { id, evId } = await ctx.params;
  const sheet = await getEnquirySheet(id, evId);
  if (!sheet) return new Response("This enquiry could not be found.", { status: 404 });
  const rendered = await renderToBuffer(<VendorEnquiryPdf s={sheet} />);
  const pdf = await stampPageNumbers(new Uint8Array(rendered), sheet.ref);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="Enquiry-${sheet.ref.replaceAll("/", "-")}-${sheet.vendorName.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 30)}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
