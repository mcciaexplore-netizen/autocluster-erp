/** Settings > Users > Import from Excel: the onboarding workbook (scripts/onboarding/template.ts), made fresh on each download. */
import { routeAllow } from "@/lib/auth/guard";
import { buildTemplate } from "@/scripts/onboarding/template";

export async function GET() {
  const gate = await routeAllow("users.manage");
  if (gate.denied) return gate.denied;
  const bytes = await (await buildTemplate()).xlsx.writeBuffer();
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="ERPOne-onboarding.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
