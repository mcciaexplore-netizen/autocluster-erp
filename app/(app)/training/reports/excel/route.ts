import { routeAllow } from "@/lib/auth/guard";
import { SKILL_DEPT_CODES } from "@/lib/training/access";
import { reportWorkbook } from "@/lib/training/excel";
import { getTrainingReport } from "@/lib/training-data";

/** The training report as an Excel file, with the same choices as the page. */
export async function GET(request: Request) {
  const gate = await routeAllow("training.view", { module: "training", dept: [...SKILL_DEPT_CODES] });
  if (gate.denied) return gate.denied;
  const { report } = await getTrainingReport(Object.fromEntries(new URL(request.url).searchParams));
  return new Response(new Blob([(await reportWorkbook(report)) as BlobPart]), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="Training-report-${report.from}-to-${report.to}.xlsx"`, "Cache-Control": "no-store" },
  });
}
