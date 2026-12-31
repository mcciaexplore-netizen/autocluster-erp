import { routeAllow } from "@/lib/auth/guard";
import { SKILL_DEPT_CODES } from "@/lib/training/access";
import { importTemplate } from "@/lib/training/excel";

/** The Excel template of an import: ?for=people for a programme's participants, otherwise the programme list. */
export async function GET(request: Request) {
  const gate = await routeAllow("training.manage", { module: "training", dept: [...SKILL_DEPT_CODES] });
  if (gate.denied) return gate.denied;
  const people = new URL(request.url).searchParams.get("for") === "people";
  return new Response(new Blob([(await importTemplate(people ? "people" : "list")) as BlobPart]), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${people ? "Participants" : "Programme-list"}-template.xlsx"`, "Cache-Control": "no-store" },
  });
}
