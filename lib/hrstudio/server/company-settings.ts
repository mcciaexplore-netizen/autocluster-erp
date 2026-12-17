/* eslint-disable */
import { HttpError, type Actor, type Store } from "./store";
import { companySettings } from "./validation";
import { validateConfig } from "./suite-domain";

/**
 * Saves the company settings (name, time zone, departments, leave types) for the actor's workspace: the body of PATCH /api/company, moved
 * here unchanged so that the route and the ERP1 scripts (scripts/hrstudio/import-whos-who.mts, link-demo.mts) go through one code path,
 * with HR Studio's own validation, version check, "department in use" guard and audit line. The caller has already checked that the actor
 * is the owner. `body.version` must be the current version of the company record.
 */
export async function updateCompanySettings(store: Store, actor: Actor, body: any) {
  const current = await store.company(actor.orgId);
  if (current.version !== body.version)
    throw new HttpError(409, "Company settings changed. Refresh and try again.");
  const settings = { ...companySettings(body), suite: current.suite };
  if (
    [
      ...(await store.list(actor.orgId, "employees")),
      ...(await store.list(actor.orgId, "jobs")),
    ].some((record) => !settings.departments.includes(record.department))
  )
    throw new HttpError(
      409,
      "A department in use cannot be removed. Update its employees and jobs first.",
    );
  await store.transaction(async () => {
    await store.db
      .prepare("UPDATE organizations SET settings=?,version=version+1 WHERE id=?")
      .run(JSON.stringify(settings), actor.orgId);
    await store.audit(actor, "Updated company settings", actor.orgId);
  });
  return await store.company(actor.orgId);
}

/**
 * Saves HR Studio's configuration (custom fields, modules, leave policies, payroll templates ...): the body of PATCH /api/suite/config,
 * moved here unchanged for the same reason as updateCompanySettings. `body.settings` holds the changed parts of the configuration.
 */
export async function updateSuiteConfig(store: Store, actor: Actor, body: any) {
  const company = await store.company(actor.orgId);
  if (company.version !== body.version)
    throw new HttpError(409, "This record changed. Refresh and try again.");
  const suite = await validateConfig(body.settings, store, actor),
    { id, slug, version, ...settings } = company;
  await store.transaction(async () => {
    await store.db
      .prepare("UPDATE organizations SET settings=?,version=version+1 WHERE id=?")
      .run(JSON.stringify({ ...settings, suite }), actor.orgId);
    await store.audit(actor, "Updated HR configuration", actor.orgId);
  });
}
