/** The Excel template for "Import staff" (needs `staff.manage`): the right columns, an example row, and the organisation's own departments, branches, designations and authorities on a Lists sheet. */
import { db } from "@/db";
import { loadStaffImportLists } from "@/db/payadv/import-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { staffTemplate } from "@/lib/payadv/import/excel";

export const runtime = "nodejs";

export async function GET() {
  const gate = await routeAllowPa("staff.manage");
  if (gate.denied) return gate.denied;
  const lists = await loadStaffImportLists(db, gate.ctx.org.id);
  const active = <T extends { name: string; isActive: boolean }>(items: T[]) => items.filter((i) => i.isActive).map((i) => i.name);
  const bytes = await staffTemplate({ departments: active(lists.departments), branches: active(lists.branches), designations: active(lists.designations), authorities: active(lists.authorities) });
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Staff-import-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
