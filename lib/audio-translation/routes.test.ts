/** Every Audio Translation endpoint checks the ERP sign-in and the "audio.use" permission before doing anything. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeAllow = vi.fn();
vi.mock("@/lib/auth/guard", () => ({ routeAllow: (...args: unknown[]) => routeAllow(...args) }));

const handler = (name: string) => vi.fn(async () => Response.json({ handled: name }));
const handlers = {
  healthResponse: handler("health"), storageTokenResponse: handler("storage-token"), transcribeResponse: handler("transcribe"),
  firefliesImportResponse: handler("fireflies"), generateResponse: handler("generate"), followupResponse: handler("followup"), pdfResponse: handler("pdf"),
};
vi.mock("@/lib/audio-translation/server", () => handlers);

const ROUTES = [
  ["health", "GET", () => import("@/app/api/audio-translation/health/route"), "healthResponse"],
  ["uploads/storage-token", "POST", () => import("@/app/api/audio-translation/uploads/storage-token/route"), "storageTokenResponse"],
  ["transcribe", "POST", () => import("@/app/api/audio-translation/transcribe/route"), "transcribeResponse"],
  ["import/fireflies", "POST", () => import("@/app/api/audio-translation/import/fireflies/route"), "firefliesImportResponse"],
  ["generate", "POST", () => import("@/app/api/audio-translation/generate/route"), "generateResponse"],
  ["document/followup", "POST", () => import("@/app/api/audio-translation/document/followup/route"), "followupResponse"],
  ["pdf", "POST", () => import("@/app/api/audio-translation/pdf/route"), "pdfResponse"],
] as const;

describe("Audio Translation routes", () => {
  beforeEach(() => {
    routeAllow.mockReset();
    for (const h of Object.values(handlers)) h.mockClear();
  });

  it.each(ROUTES)("%s: signed out gets 401 and the handler is never reached", async (_name, method, load, fn) => {
    routeAllow.mockResolvedValue({ denied: Response.json({ error: "Please sign in again." }, { status: 401 }) });
    const mod = await load();
    const res = await (mod as unknown as Record<string, (r: Request) => Promise<Response>>)[method](new Request("http://erp.test/x", { method }));
    expect([res.status, await res.json()]).toEqual([401, { error: "Please sign in again." }]);
    expect(handlers[fn]).not.toHaveBeenCalled();
  });

  it.each(ROUTES)("%s: no permission gets 403 and the handler is never reached", async (_name, method, load, fn) => {
    routeAllow.mockResolvedValue({ denied: Response.json({ error: "You don't have permission to use Audio Translation." }, { status: 403 }) });
    const mod = await load();
    const res = await (mod as unknown as Record<string, (r: Request) => Promise<Response>>)[method](new Request("http://erp.test/x", { method }));
    expect(res.status).toBe(403);
    expect(handlers[fn]).not.toHaveBeenCalled();
  });

  it.each(ROUTES)("%s: allowed people reach the handler (checked against audio.use)", async (_name, method, load, fn) => {
    routeAllow.mockResolvedValue({ me: { id: "u1" } });
    const mod = await load();
    const request = new Request("http://erp.test/x", { method });
    const res = await (mod as unknown as Record<string, (r: Request) => Promise<Response>>)[method](request);
    expect(res.status).toBe(200);
    expect(routeAllow).toHaveBeenCalledWith("audio.use");
    expect(handlers[fn]).toHaveBeenCalledTimes(1);
  });

  it.each(ROUTES)("%s: only the one method is offered, and the function limit matches the original (60 s)", async (_name, method, load) => {
    const mod = (await load()) as unknown as Record<string, unknown>;
    expect(Object.keys(mod).filter((k) => ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([method]);
    expect(mod.maxDuration).toBe(60);
  });
});
