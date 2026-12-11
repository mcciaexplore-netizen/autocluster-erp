/** Auto Cluster Media: published uploaded clippings (none until an upload feed is connected). Signed-in people with "acmedia.view" only. */
import { routeAllow } from "@/lib/auth/guard";
import { uploadsGet } from "@/lib/autocluster-media/server";

export async function GET(request: Request) {
  const gate = await routeAllow("acmedia.view");
  if (gate.denied) return gate.denied;
  return uploadsGet(request);
}
