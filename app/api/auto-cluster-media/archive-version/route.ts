/** Auto Cluster Media: the archive's data version (the open screen reloads when it changes). Signed-in people with "acmedia.view" only. */
import { routeAllow } from "@/lib/auth/guard";
import { archiveVersionResponse } from "@/lib/autocluster-media/server";

export async function GET() {
  const gate = await routeAllow("acmedia.view");
  if (gate.denied) return gate.denied;
  return archiveVersionResponse();
}
