/**
 * Organisation configuration written from the back office: the profile, the numeric settings,
 * request types and their number prefixes, document rules and the dropdown lists. Every function
 * takes the organisation id (the signed-in person's own, from `ctx.org.id`) and only ever touches
 * rows of that organisation; ids that come from the browser are checked against it.
 * Writers take `DB | Tx`, never import Next.js, and throw UserFacingError for anything a person can fix.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paAuditLog, paDocumentRules, paOptions, paOrganizations, paRequestTypes, type PaOrganization } from "../schema-payadv";
import { checkDocumentRule } from "../../lib/payadv/admin/document-rules";
import { cleanOption, TDS_LIST_KEY } from "../../lib/payadv/admin/option-lists";
import { validateRequestTypeEdits, type RequestTypeEdit } from "../../lib/payadv/admin/request-types";
import { parseSettingsInput } from "../../lib/payadv/admin/settings-fields";
import { readOrgSettings, type OrgSettings } from "../../lib/payadv/org-settings";
import { DEFAULT_OPTION_LISTS } from "../../lib/payadv/defaults";
import { updateOrganization, type OrgInput } from "./org-writer";

// ---------------------------------------------------------------------------------------------
// Audit trail (shared by the back-office writers)
// ---------------------------------------------------------------------------------------------

export interface AuditActor {
  /** The person's name as it should read in the log. */
  name: string;
  /** app_users.id of the signed-in person. */
  userId: string | null;
}

/** One line in the organisation's audit log (pa_audit_log). `action` is an UPPER_SNAKE code, `details` a small JSON object. */
export async function writeAudit(db: DB | Tx, orgId: string, actor: AuditActor, action: string, details?: Record<string, unknown>): Promise<void> {
  await db.insert(paAuditLog).values({ orgId, action, actor: actor.name, actorUserId: actor.userId, details: details ?? null });
}

const NOT_FOUND = "This could not be found. Please refresh the page.";

/** Locks the organisation row so two people saving the same kind of thing at once cannot trample each other. */
export async function lockOrg(tx: Tx, orgId: string): Promise<PaOrganization> {
  const [org] = await tx.select().from(paOrganizations).where(eq(paOrganizations.id, orgId)).for("update");
  if (!org) throw new UserFacingError("This organisation could not be found. Please refresh the page.");
  return org;
}

// ---------------------------------------------------------------------------------------------
// Organisation profile
// ---------------------------------------------------------------------------------------------

export interface OrgProfileInput extends Omit<OrgInput, "code"> {
  logoUrl?: string | null;
}

/** An empty logo address, or a web address (https) of at most 500 characters. */
export function cleanLogoUrl(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  if (v.length > 500) throw new UserFacingError("The logo address is too long. Keep it under 500 characters.");
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new UserFacingError("The logo address doesn't look right. It should start with https://");
  }
  if (u.protocol !== "https:") throw new UserFacingError("The logo address must start with https://");
  return u.toString();
}

/** Saves the organisation's details (never the code). Returns the saved row and what changed. */
export async function saveOrgProfile(db: DB, orgId: string, input: OrgProfileInput): Promise<{ org: PaOrganization; changes: string[] }> {
  const logoUrl = cleanLogoUrl(input.logoUrl);
  const [before] = await db.select().from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!before) throw new UserFacingError("This organisation could not be found. Please refresh the page.");
  const { logoUrl: _logo, ...details } = input;
  void _logo;
  const saved = await updateOrganization(db, orgId, details);
  const [org] = await db.update(paOrganizations).set({ logoUrl }).where(eq(paOrganizations.id, orgId)).returning();
  const fields: [string, unknown, unknown][] = [
    ["name", before.name, saved.name],
    ["address", before.address, saved.address],
    ["email", before.email, saved.email],
    ["phone", before.phone, saved.phone],
    ["GSTIN", before.gstin, saved.gstin],
    ["letterhead title", before.letterheadTitle, saved.letterheadTitle],
    ["form number", before.formNumber, saved.formNumber],
    ["logo", before.logoUrl, org.logoUrl],
  ];
  return { org, changes: fields.filter(([, a, b]) => (a ?? null) !== (b ?? null)).map(([k]) => k) };
}

// ---------------------------------------------------------------------------------------------
// Numeric settings
// ---------------------------------------------------------------------------------------------

/** Validates the typed settings with `orgSettingsSchema` and stores them in pa_organizations.settings. */
export async function saveOrgSettings(db: DB, orgId: string, input: Record<string, unknown>): Promise<{ settings: OrgSettings; changes: string[] }> {
  const parsed = parseSettingsInput(input);
  if (!parsed.ok) throw new UserFacingError(Object.values(parsed.errors)[0]);
  return db.transaction(async (tx) => {
    const org = await lockOrg(tx, orgId);
    const before = readOrgSettings(org.settings);
    const changes = (Object.keys(parsed.settings) as (keyof OrgSettings)[]).filter((k) => before[k] !== parsed.settings[k]);
    // Keep any key this screen does not know about; the known keys are replaced by the validated values.
    await tx.update(paOrganizations).set({ settings: { ...(org.settings ?? {}), ...parsed.settings } }).where(eq(paOrganizations.id, orgId));
    return { settings: parsed.settings, changes };
  });
}

// ---------------------------------------------------------------------------------------------
// Request types and number prefixes
// ---------------------------------------------------------------------------------------------

export async function listRequestTypes(db: DB | Tx, orgId: string) {
  return db.select().from(paRequestTypes).where(eq(paRequestTypes.orgId, orgId)).orderBy(asc(paRequestTypes.sortOrder), asc(paRequestTypes.type));
}

/** Saves the request types form as a whole (see validateRequestTypeEdits). Only rows that changed are written. */
export async function saveRequestTypes(db: DB, orgId: string, edits: RequestTypeEdit[]): Promise<{ changes: string[] }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const rows = await listRequestTypes(tx, orgId);
    const checked = validateRequestTypeEdits(edits, rows);
    if (!checked.ok) throw new UserFacingError(checked.message);
    const changes: string[] = [];
    for (const next of checked.rows) {
      const row = rows.find((r) => r.type === next.type)!;
      const diff: string[] = [];
      if (row.label !== next.label) diff.push(`name "${row.label}" to "${next.label}"`);
      if (row.enabled !== next.enabled) diff.push(next.enabled ? "switched on" : "switched off");
      if (row.serialPrefix !== next.serialPrefix) diff.push(`number prefix ${row.serialPrefix} to ${next.serialPrefix}`);
      if (!diff.length) continue;
      await tx.update(paRequestTypes).set({ label: next.label, enabled: next.enabled, serialPrefix: next.serialPrefix }).where(and(eq(paRequestTypes.id, row.id), eq(paRequestTypes.orgId, orgId)));
      changes.push(`${row.label}: ${diff.join(", ")}`);
    }
    return { changes };
  });
}

// ---------------------------------------------------------------------------------------------
// Document rules
// ---------------------------------------------------------------------------------------------

export async function listDocumentRules(db: DB | Tx, orgId: string) {
  return db.select().from(paDocumentRules).where(eq(paDocumentRules.orgId, orgId)).orderBy(asc(paDocumentRules.requestType), asc(paDocumentRules.sortOrder));
}

export interface DocumentRuleInput {
  id: string;
  label: string;
  minCount: number;
  maxCount: number;
}

/** Saves the label, least and most of existing rows. Every id must be one of this organisation's rules. */
export async function saveDocumentRules(db: DB, orgId: string, inputs: DocumentRuleInput[]): Promise<{ changes: string[] }> {
  const ids = [...new Set(inputs.map((i) => i.id))];
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const rows = ids.length ? await tx.select().from(paDocumentRules).where(and(eq(paDocumentRules.orgId, orgId), inArray(paDocumentRules.id, ids))) : [];
    if (rows.length !== ids.length) throw new UserFacingError(NOT_FOUND);
    const changes: string[] = [];
    for (const input of inputs) {
      const checked = checkDocumentRule(input);
      if (!checked.ok) throw new UserFacingError(checked.message);
      const row = rows.find((r) => r.id === input.id)!;
      const { label, minCount, maxCount } = checked.rule;
      if (row.label === label && row.minCount === minCount && row.maxCount === maxCount) continue;
      await tx.update(paDocumentRules).set({ label, minCount, maxCount }).where(and(eq(paDocumentRules.id, row.id), eq(paDocumentRules.orgId, orgId)));
      changes.push(`${row.requestType} / ${row.label}: ${minCount} to ${maxCount}`);
    }
    return { changes };
  });
}

// ---------------------------------------------------------------------------------------------
// Dropdown lists
// ---------------------------------------------------------------------------------------------

export async function listOptions(db: DB | Tx, orgId: string) {
  return db.select().from(paOptions).where(eq(paOptions.orgId, orgId)).orderBy(asc(paOptions.listKey), asc(paOptions.sortOrder), asc(paOptions.label));
}

/** The lists this organisation has (those it already holds choices for, plus the standard ones), with a title. */
export function knownListKeys(existing: Iterable<string>): { listKey: string; title: string | null }[] {
  const out = new Map<string, string | null>();
  for (const l of DEFAULT_OPTION_LISTS) out.set(l.listKey, l.label);
  for (const k of existing) if (!out.has(k)) out.set(k, null);
  return [...out].map(([listKey, title]) => ({ listKey, title }));
}

async function assertKnownList(tx: DB | Tx, orgId: string, listKey: string) {
  if (DEFAULT_OPTION_LISTS.some((l) => l.listKey === listKey)) return;
  const [has] = await tx.select({ id: paOptions.id }).from(paOptions).where(and(eq(paOptions.orgId, orgId), eq(paOptions.listKey, listKey))).limit(1);
  if (!has) throw new UserFacingError("This list could not be found. Please refresh the page.");
}

export async function addOption(db: DB, orgId: string, listKey: string, raw: { label?: string | null; value?: string | null }): Promise<{ id: string }> {
  const cleaned = cleanOption(listKey, raw);
  if (!cleaned.ok) throw new UserFacingError(cleaned.message);
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    await assertKnownList(tx, orgId, listKey);
    const rows = await tx.select().from(paOptions).where(and(eq(paOptions.orgId, orgId), eq(paOptions.listKey, listKey)));
    if (rows.some((r) => r.value === cleaned.option.value)) throw new UserFacingError(`"${cleaned.option.label}" is already in this list.`);
    const next = rows.reduce((m, r) => Math.max(m, r.sortOrder), 0) + 1;
    const [row] = await tx.insert(paOptions).values({ orgId, listKey, label: cleaned.option.label, value: cleaned.option.value, sortOrder: next }).returning({ id: paOptions.id });
    return row;
  });
}

/**
 * Changes a choice. When its label and value were the same (the usual case) both change together;
 * otherwise only the label changes and the value, which other records may rely on, stays.
 */
export async function updateOption(db: DB, orgId: string, id: string, raw: { label?: string | null; value?: string | null }): Promise<{ listKey: string; before: string; after: string }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const [row] = await tx.select().from(paOptions).where(and(eq(paOptions.id, id), eq(paOptions.orgId, orgId)));
    if (!row) throw new UserFacingError(NOT_FOUND);
    const together = row.listKey === TDS_LIST_KEY || row.label === row.value;
    const text = raw.label ?? raw.value ?? "";
    const cleaned = cleanOption(row.listKey, together ? { label: text, value: row.listKey === TDS_LIST_KEY ? text : null } : { label: text, value: row.value });
    if (!cleaned.ok) throw new UserFacingError(cleaned.message);
    const value = together ? cleaned.option.value : row.value;
    const siblings = await tx.select().from(paOptions).where(and(eq(paOptions.orgId, orgId), eq(paOptions.listKey, row.listKey)));
    if (siblings.some((s) => s.id !== row.id && s.value === value)) throw new UserFacingError(`"${cleaned.option.label}" is already in this list.`);
    await tx.update(paOptions).set({ label: cleaned.option.label, value }).where(and(eq(paOptions.id, id), eq(paOptions.orgId, orgId)));
    return { listKey: row.listKey, before: row.label, after: cleaned.option.label };
  });
}

/** Switches a choice on or off. A list always keeps at least one active choice. */
export async function setOptionActive(db: DB, orgId: string, id: string, active: boolean): Promise<{ listKey: string; label: string }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const [row] = await tx.select().from(paOptions).where(and(eq(paOptions.id, id), eq(paOptions.orgId, orgId)));
    if (!row) throw new UserFacingError(NOT_FOUND);
    if (!active && row.isActive) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(paOptions).where(and(eq(paOptions.orgId, orgId), eq(paOptions.listKey, row.listKey), eq(paOptions.isActive, true)));
      if (n <= 1) throw new UserFacingError("A list needs at least one choice switched on. Add another one first.");
    }
    await tx.update(paOptions).set({ isActive: active }).where(and(eq(paOptions.id, id), eq(paOptions.orgId, orgId)));
    return { listKey: row.listKey, label: row.label };
  });
}

/** Puts a list in the given order (ids of the whole list, active or not). The list must not have changed meanwhile. */
export async function reorderOptions(db: DB, orgId: string, listKey: string, orderedIds: string[]): Promise<void> {
  await db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const rows = await tx.select({ id: paOptions.id }).from(paOptions).where(and(eq(paOptions.orgId, orgId), eq(paOptions.listKey, listKey)));
    const have = new Set(rows.map((r) => r.id));
    const given = new Set(orderedIds);
    if (!rows.length || given.size !== orderedIds.length || given.size !== have.size || orderedIds.some((i) => !have.has(i))) {
      throw new UserFacingError("The list has changed since you opened it. Please refresh the page and try again.");
    }
    for (const [i, id] of orderedIds.entries()) await tx.update(paOptions).set({ sortOrder: i + 1 }).where(and(eq(paOptions.id, id), eq(paOptions.orgId, orgId)));
  });
}
