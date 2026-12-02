/** GET /api/public/v1/ping: lets the website check its connection and key (signed like every call). */
import { ok, publicApi } from "@/lib/public-api/server";

export const GET = publicApi({ endpoint: "GET /ping", limit: "read" }, async ({ now }) => ok({ ok: true, app: "ERPOne", time: now.toISOString() }));
