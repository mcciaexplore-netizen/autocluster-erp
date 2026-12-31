import { renderToBuffer } from "@react-pdf/renderer";
import { routeAllow } from "@/lib/auth/guard";
import { TrainingPdf } from "@/lib/pdf/training-pdf";
import { SKILL_DEPT_CODES } from "@/lib/training/access";
import { getTrainingPaper } from "@/lib/training-data";

/** One person's training certificate as a PDF. */
export async function GET(_request: Request, ctx: RouteContext<"/training/certificates/[id]/pdf">) {
  const gate = await routeAllow("training.view", { module: "training", dept: [...SKILL_DEPT_CODES] });
  if (gate.denied) return gate.denied;
  const d = await getTrainingPaper((await ctx.params).id, "certificate");
  if (!d) return new Response("This certificate could not be found.", { status: 404 });
  const pdf = await renderToBuffer(<TrainingPdf d={d} />);
  return new Response(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="certificate-${d.number.replaceAll("/", "-")}.pdf"`, "Cache-Control": "no-store" },
  });
}
