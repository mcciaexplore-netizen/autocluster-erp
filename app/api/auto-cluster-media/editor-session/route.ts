/** Auto Cluster Media: may the signed-in person correct metadata? ("acmedia.edit" in ERP1; the original used a separate editor key.) */
import { routeAllow } from "@/lib/auth/guard";
import { editorSessionResponse } from "@/lib/autocluster-media/server";

export async function GET() {
  const gate = await routeAllow("acmedia.view");
  if (gate.denied) return gate.denied;
  return editorSessionResponse(gate.me);
}
