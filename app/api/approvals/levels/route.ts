import { ok, readJson, route } from "@/lib/approvals/guard";
import { allLevels, levelsInput, saveLevels } from "@/lib/approvals/levels";

export const GET = route({ roles: ["approvals_admin"] }, async () => ok({ levels: await allLevels() }));

export const PUT = route({ roles: ["approvals_admin"] }, async ({ req, user }) => ok({ levels: await saveLevels(await readJson(req, levelsInput), user) }));
