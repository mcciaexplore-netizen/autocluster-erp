/** GET /api/public/v1/openings: the job openings the website's /careers page shows (published ones, in order). */
import { publishedOpenings } from "@/db/openings-writer";
import { ok, publicApi } from "@/lib/public-api/server";

export const GET = publicApi({ endpoint: "GET /openings", limit: "read" }, async ({ db }) => ok({ openings: await publishedOpenings(db) }));
