/** GET /api/public/v1/halls: the halls the website shows, with what booking needs (prices in paise). */
import { ok, publicApi } from "@/lib/public-api/server";
import { publicHalls } from "@/lib/venues/public";

export const GET = publicApi({ endpoint: "GET /halls", limit: "read" }, async ({ db }) => ok({ halls: await publicHalls(db) }));
