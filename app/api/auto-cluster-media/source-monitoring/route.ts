/** Auto Cluster Media: sources found by automated monitoring (none until a monitoring feed is connected). Signed-in people with "acmedia.view" only. */
import { routeAllow } from "@/lib/auth/guard";
import { sourceMonitoringGet } from "@/lib/autocluster-media/server";

export async function GET(request: Request) {
  const gate = await routeAllow("acmedia.view");
  if (gate.denied) return gate.denied;
  return sourceMonitoringGet(request);
}
