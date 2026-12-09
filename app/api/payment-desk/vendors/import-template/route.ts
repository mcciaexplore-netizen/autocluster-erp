/** The Excel template for "Import vendors" (needs `vendors.manage`). */
import { routeAllowPa } from "@/lib/payadv/context";
import { vendorTemplate } from "@/lib/payadv/import/excel";

export const runtime = "nodejs";

export async function GET() {
  const gate = await routeAllowPa("vendors.manage");
  if (gate.denied) return gate.denied;
  const bytes = await vendorTemplate();
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Vendors-import-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
