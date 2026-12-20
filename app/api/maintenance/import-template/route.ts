/** The Excel template for "Import machines" (people who may add machines only; refused while Maintenance is switched off). */
import { routeAllow } from "@/lib/auth/guard";
import { deptOptions, facilityOptions } from "@/lib/maintenance-data";
import { equipmentImportTemplate } from "@/lib/maintenance/excel";

export async function GET() {
  const gate = await routeAllow("maintenance.equipment");
  if (gate.denied) return gate.denied;
  const [departments, facilities] = await Promise.all([deptOptions(), facilityOptions()]);
  const bytes = await equipmentImportTemplate({ departments, facilities });
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Machines-import-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
