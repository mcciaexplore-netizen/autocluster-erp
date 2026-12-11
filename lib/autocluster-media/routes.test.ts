/** Every Auto Cluster Media endpoint checks the ERP1 sign-in and permission before doing anything. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeAllow = vi.fn();
vi.mock("@/lib/auth/guard", () => ({ routeAllow: (...args: unknown[]) => routeAllow(...args) }));

const handler = (name: string) => vi.fn(async () => Response.json({ handled: name }));
const handlers = {
  archiveVersionResponse: handler("archive-version"), editorSessionResponse: handler("editor-session"), correctionsGet: handler("corrections-get"),
  correctionsPost: handler("corrections-post"), uploadsGet: handler("uploads"), sourceMonitoringGet: handler("source-monitoring"),
};
vi.mock("@/lib/autocluster-media/server", () => handlers);

const ROUTES = [
  ["archive-version", "GET", "acmedia.view", () => import("@/app/api/auto-cluster-media/archive-version/route"), "archiveVersionResponse"],
  ["editor-session", "GET", "acmedia.view", () => import("@/app/api/auto-cluster-media/editor-session/route"), "editorSessionResponse"],
  ["corrections", "GET", "acmedia.view", () => import("@/app/api/auto-cluster-media/corrections/route"), "correctionsGet"],
  ["corrections", "POST", "acmedia.edit", () => import("@/app/api/auto-cluster-media/corrections/route"), "correctionsPost"],
  ["uploads", "GET", "acmedia.view", () => import("@/app/api/auto-cluster-media/uploads/route"), "uploadsGet"],
  ["source-monitoring", "GET", "acmedia.view", () => import("@/app/api/auto-cluster-media/source-monitoring/route"), "sourceMonitoringGet"],
] as const;
type Handler = (request: Request) => Promise<Response>;

describe("Auto Cluster Media routes", () => {
  beforeEach(() => {
    routeAllow.mockReset();
    for (const h of Object.values(handlers)) h.mockClear();
  });

  it.each(ROUTES)("%s %s: signed out gets 401 and the handler is never reached", async (_name, method, _perm, load, fn) => {
    routeAllow.mockResolvedValue({ denied: Response.json({ error: "Please sign in again." }, { status: 401 }) });
    const res = await ((await load()) as unknown as Record<string, Handler>)[method](new Request("http://erp.test/x", { method }));
    expect([res.status, await res.json()]).toEqual([401, { error: "Please sign in again." }]);
    expect(handlers[fn]).not.toHaveBeenCalled();
  });

  it.each(ROUTES)("%s %s: no permission gets 403 and the handler is never reached", async (_name, method, _perm, load, fn) => {
    routeAllow.mockResolvedValue({ denied: Response.json({ error: "No permission." }, { status: 403 }) });
    const res = await ((await load()) as unknown as Record<string, Handler>)[method](new Request("http://erp.test/x", { method }));
    expect(res.status).toBe(403);
    expect(handlers[fn]).not.toHaveBeenCalled();
  });

  it.each(ROUTES)("%s %s: allowed people reach the handler, checked against %s", async (_name, method, perm, load, fn) => {
    routeAllow.mockResolvedValue({ me: { id: "u1", name: "Test" } });
    const res = await ((await load()) as unknown as Record<string, Handler>)[method](new Request("http://erp.test/x", { method }));
    expect(res.status).toBe(200);
    expect(routeAllow).toHaveBeenCalledWith(perm);
    expect(handlers[fn]).toHaveBeenCalledTimes(1);
  });

  it("offers no route that writes anything but a correction (no upload, intake, key sign-in or sign-out endpoints)", async () => {
    const methods = (mod: object) => Object.keys(mod).filter((k) => ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(k));
    expect(methods(await import("@/app/api/auto-cluster-media/corrections/route"))).toEqual(["GET", "POST"]);
    for (const load of [() => import("@/app/api/auto-cluster-media/archive-version/route"), () => import("@/app/api/auto-cluster-media/editor-session/route"), () => import("@/app/api/auto-cluster-media/uploads/route"), () => import("@/app/api/auto-cluster-media/source-monitoring/route")]) {
      expect(methods(await load())).toEqual(["GET"]);
    }
  });
});
