/** Auto Cluster Media: saved metadata corrections. Everyone with "acmedia.view" reads them; saving needs "acmedia.edit". */
import { routeAllow } from "@/lib/auth/guard";
import { correctionsGet, correctionsPost } from "@/lib/autocluster-media/server";

export async function GET(request: Request) {
  const gate = await routeAllow("acmedia.view");
  if (gate.denied) return gate.denied;
  return correctionsGet(request);
}

export async function POST(request: Request) {
  const gate = await routeAllow("acmedia.edit");
  if (gate.denied) return gate.denied;
  return correctionsPost(request, gate.me);
}
