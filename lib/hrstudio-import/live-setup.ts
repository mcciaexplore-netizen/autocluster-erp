/* eslint-disable */
/**
 * The two HR Studio steps of the live-site setup (scripts/vercel-hr-setup.mts runs them while Vercel builds a production version), kept here
 * so they can be tested on both of HR Studio's stores (SQLite and Postgres) without a server.
 *
 *  1. ensureCompanyWorkspace: the company workspace (slug "erpone", named from the ERP organisation profile) with HR Studio's own starting
 *     settings. NO account is made: the first ERP Admin who opens HR Studio becomes its owner (lib/hrstudio/sso.ts), as always.
 *  2. seedWhosWhoOnce: puts the AutoCluster website's Who's Who into that workspace (15 departments, 42 people: lib/hrstudio-import) but ONLY
 *     when the workspace is still empty and the import has never run there. After that nothing is ever re-imported, so what HR changes or
 *     deletes in HR Studio is never put back by a later build.
 * Neither step touches the sample workspace, and both are safe to run again (the second run does nothing).
 */
import { randomUUID } from "node:crypto";
import type { Store } from "@/lib/hrstudio/server/store";
import { WORKSPACE_SLUG, starterSettings } from "@/lib/hrstudio/sso";
import { IMPORT_ACTOR_NAME, assertCompanyWorkspace, findWorkspace, runImport, type RunReport } from "./whos-who-apply";
import { checkFile, type WhosWhoFile } from "./whos-who-plan";

export async function ensureCompanyWorkspace(store: Store, companyName: string): Promise<{ id: string; slug: string; created: boolean }> {
  const found = await findWorkspace(store, WORKSPACE_SLUG);
  if (found) return { ...found, created: false };
  const id = randomUUID();
  try {
    await store.transaction(async () => {
      await store.db.prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)").run(id, WORKSPACE_SLUG, JSON.stringify(starterSettings(companyName)));
    });
  } catch (error) {
    // Two builds at the same moment: the other one created it.
    const again = await findWorkspace(store, WORKSPACE_SLUG);
    if (!again) throw error;
    return { ...again, created: false };
  }
  return { id, slug: WORKSPACE_SLUG, created: true };
}

export type SeedResult = { done: true; report: RunReport } | { done: false; reason: string };

export async function seedWhosWhoOnce(store: Store, ws: { id: string; slug: string }, file: WhosWhoFile): Promise<SeedResult> {
  await assertCompanyWorkspace(store, ws);
  const problems = checkFile(file);
  if (problems.length) throw new Error(`The Who's Who data file is not consistent: ${problems.join("; ")}`);
  const employees = await store.list(ws.id, "employees");
  if (employees.length) return { done: false, reason: `the workspace already has ${employees.length} employee${employees.length === 1 ? "" : "s"}` };
  const history = await store.list(ws.id, "employeeHistory");
  if (history.some((e: any) => e.changedBy === IMPORT_ACTOR_NAME)) return { done: false, reason: "the Who's Who import already ran here once (its people are never put back)" };
  const report = await runImport(store, ws, file, { apply: true, withNotes: true });
  return { done: true, report };
}
