/**
 * What the Admin pages read (Module 10, part 1). The person is checked first: Admin is for the Admin department, Accounts, the AGM and the MD, and
 * a head of department's right limited to their own department does not open it for anyone outside the Admin department.
 */
import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { forbidden, notFound } from "next/navigation";
import { db } from "@/db";
import { getAdmSettings } from "@/db/admin-common";
import { files } from "@/db/schema";
import { admAgreementPeriods, admAgreements, admHistory, admSpaces, admTenantNotes, admTenants } from "@/db/schema-admin";
import { canAdmin } from "@/lib/admin/access";
import { agreementState } from "@/lib/admin/rules";
import type { AdminHomeView, AgreementRow, FileRef, HistoryLine, PeriodRow, SpaceListView, TenantDetailView, TenantListView, TenantView } from "@/lib/admin/views";
import { blobEnv } from "@/lib/blob";
import { need } from "@/lib/auth/guard";
import type { CurrentUser } from "@/lib/auth/current-user";
import { todayInIndia } from "@/lib/tickets";

const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** The signed-in person, when they may work in Admin; otherwise the friendly no-access page. */
export async function needAdmin(perm: "admin.view" | "admin.manage" | "admin.rates"): Promise<CurrentUser> {
  const me = await need(perm);
  if (!canAdmin(me, perm)) forbidden();
  return me;
}

/** The rent that applies today, or the last one when none covers today (an agreement that has not started shows its first). */
export function rentNowOf(periods: PeriodRow[], today: string): number | null {
  if (!periods.length) return null;
  const sorted = [...periods].sort((x, y) => x.fromDate.localeCompare(y.fromDate));
  const now = sorted.find((p) => p.fromDate <= today && today <= p.toDate);
  return (now ?? (today < sorted[0].fromDate ? sorted[0] : sorted[sorted.length - 1])).monthlyRentPaise;
}

/** The agreements asked for (all, a tenant's, or a space's), with the tenant, the space, the rent periods and the agreement file. */
async function agreementRows(filter: { tenantId?: string; spaceId?: string; ids?: string[] }, withFiles: boolean): Promise<AgreementRow[]> {
  const settings = await getAdmSettings(db);
  const today = todayInIndia();
  const rows = await db
    .select({ a: admAgreements, tenantName: admTenants.name, spaceName: admSpaces.name })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(
      and(
        filter.tenantId ? eq(admAgreements.tenantId, filter.tenantId) : undefined,
        filter.spaceId ? eq(admAgreements.spaceId, filter.spaceId) : undefined,
        filter.ids ? inArray(admAgreements.id, filter.ids.length ? filter.ids : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    )
    .orderBy(desc(admAgreements.startsOn), desc(admAgreements.createdAt));
  const ids = rows.map((r) => r.a.id);
  const periods = ids.length ? await db.select().from(admAgreementPeriods).where(inArray(admAgreementPeriods.agreementId, ids)).orderBy(admAgreementPeriods.fromDate) : [];
  const fileIds = withFiles ? rows.map((r) => r.a.fileId).filter((x): x is string => !!x) : [];
  const names = new Map((fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : []).map((f) => [f.id, f.name]));
  return rows.map(({ a, tenantName, spaceName }): AgreementRow => {
    const ps: PeriodRow[] = periods.filter((p) => p.agreementId === a.id).map((p) => ({ id: p.id, fromDate: p.fromDate, toDate: p.toDate, monthlyRentPaise: p.monthlyRentPaise, reason: p.reason }));
    const file: FileRef | null = a.fileId && withFiles ? { id: a.fileId, name: names.get(a.fileId) ?? "File" } : null;
    return {
      id: a.id,
      tenantId: a.tenantId,
      tenantName,
      spaceId: a.spaceId,
      spaceName,
      agreementNo: a.agreementNo,
      startsOn: a.startsOn,
      endsOn: a.endsOn,
      endedOn: a.endedOn,
      endReason: a.endReason,
      status: a.status,
      state: agreementState(a, today, settings.expiryReminderFirstDays),
      areaSqFt: a.areaSqFt,
      rentNowPaise: rentNowOf(ps, today),
      periods: ps,
      file,
      notes: a.notes,
    };
  });
}

const historyOf = async (kind: "space" | "tenant" | "agreement", ids: string[]): Promise<HistoryLine[]> => {
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(admHistory)
    .where(and(eq(admHistory.entityKind, kind), inArray(admHistory.entityId, ids)))
    .orderBy(desc(admHistory.at), desc(admHistory.id))
    .limit(300);
  return rows.map((h) => ({ id: h.id, detail: h.detail, reason: h.reason, by: h.byName, at: h.at.toISOString() }));
};

export async function getAdminHome(): Promise<AdminHomeView> {
  const me = await needAdmin("admin.view");
  const today = todayInIndia();
  const [tenants, spaces, all] = await Promise.all([
    db.select({ id: admTenants.id, status: admTenants.status }).from(admTenants),
    db.select({ id: admSpaces.id, isActive: admSpaces.isActive }).from(admSpaces),
    agreementRows({}, false),
  ]);
  const running = all.filter((a) => a.status === "ACTIVE" && a.startsOn <= today && a.endsOn >= today);
  const takenSpaces = new Set(running.map((a) => a.spaceId));
  const open = all.filter((a) => a.status === "ACTIVE");
  const attention = open.filter((a) => a.state.key === "ENDING_SOON" || a.state.key === "PAST_DATE").sort((x, y) => x.endsOn.localeCompare(y.endsOn));
  return {
    can: { manage: canAdmin(me, "admin.manage"), settings: Boolean(me.grants["admin.settings"]) },
    counts: {
      tenants: tenants.filter((t) => t.status === "ACTIVE").length,
      runningAgreements: running.length,
      endingSoon: attention.length,
      spaces: spaces.filter((s) => s.isActive).length,
      freeSpaces: spaces.filter((s) => s.isActive && !takenSpaces.has(s.id)).length,
    },
    attention,
    today,
  };
}

export async function getTenantList(): Promise<TenantListView> {
  const me = await needAdmin("admin.view");
  const [tenants, agreements] = await Promise.all([db.select().from(admTenants).orderBy(admTenants.name), agreementRows({}, false)]);
  return {
    can: { manage: canAdmin(me, "admin.manage") },
    tenants: tenants.map((t) => ({
      id: t.id,
      name: t.name,
      contactName: t.contactName,
      phone: t.phone,
      status: t.status,
      agreements: agreements
        .filter((a) => a.tenantId === t.id && a.status === "ACTIVE")
        .map((a) => ({ id: a.id, spaceName: a.spaceName, state: a.state, rentNowPaise: a.rentNowPaise })),
    })),
  };
}

const tenantView = (t: typeof admTenants.$inferSelect): TenantView => ({ id: t.id, name: t.name, contactName: t.contactName, phone: t.phone, email: t.email, pan: t.pan, gstin: t.gstin, address: t.address, status: t.status });

export async function getTenantDetail(id: string): Promise<TenantDetailView> {
  const me = await needAdmin("admin.view");
  if (!isUuid(id)) notFound();
  const [t] = await db.select().from(admTenants).where(eq(admTenants.id, id));
  if (!t) notFound();
  const manage = canAdmin(me, "admin.manage");
  const agreements = await agreementRows({ tenantId: id }, manage);
  const [notes, tenantHistory, agreementHistory, spaces] = await Promise.all([
    db.select().from(admTenantNotes).where(eq(admTenantNotes.tenantId, id)).orderBy(desc(admTenantNotes.createdAt)),
    historyOf("tenant", [id]),
    historyOf("agreement", agreements.map((a) => a.id)),
    manage ? db.select({ id: admSpaces.id, name: admSpaces.name, areaSqFt: admSpaces.areaSqFt }).from(admSpaces).where(eq(admSpaces.isActive, true)).orderBy(admSpaces.name) : Promise.resolve([]),
  ]);
  const history = [...tenantHistory, ...agreementHistory].sort((x, y) => y.at.localeCompare(x.at) || y.id - x.id).slice(0, 300);
  return {
    can: { manage },
    tenant: tenantView(t),
    agreements,
    notes: notes.map((n) => ({ id: n.id, note: n.note, by: n.byName, at: n.createdAt.toISOString() })),
    history,
    spaces,
    uploadEnv: blobEnv(),
    today: todayInIndia(),
  };
}

/** The tenant for the "Change the details" page; null for a new one. */
export async function getTenantForm(id: string | null): Promise<TenantView | null> {
  await needAdmin("admin.manage");
  if (id === null) return null;
  if (!isUuid(id)) notFound();
  const [t] = await db.select().from(admTenants).where(eq(admTenants.id, id));
  if (!t) notFound();
  return tenantView(t);
}

export async function getSpaceList(): Promise<SpaceListView> {
  const me = await needAdmin("admin.view");
  const today = todayInIndia();
  const [spaces, agreements, history] = await Promise.all([db.select().from(admSpaces).orderBy(admSpaces.name), agreementRows({}, false), db.select({ id: admSpaces.id }).from(admSpaces)]);
  const now = new Map(agreements.filter((a) => a.status === "ACTIVE" && a.startsOn <= today && a.endsOn >= today).map((a) => [a.spaceId, a]));
  return {
    can: { manage: canAdmin(me, "admin.manage") },
    spaces: spaces.map((s) => ({
      id: s.id,
      name: s.name,
      areaSqFt: s.areaSqFt,
      location: s.location,
      notes: s.notes,
      isActive: s.isActive,
      tenantName: now.get(s.id)?.tenantName ?? null,
      tenantId: now.get(s.id)?.tenantId ?? null,
      agreementId: now.get(s.id)?.id ?? null,
    })),
    history: await historyOf("space", history.map((h) => h.id)),
  };
}

export async function getAdminSettingsPage() {
  await need("admin.settings");
  const s = await getAdmSettings(db);
  return { expiryReminderFirstDays: s.expiryReminderFirstDays, expiryReminderSecondDays: s.expiryReminderSecondDays, annualEscalationPct: s.annualEscalationPct == null ? "" : String(Number(s.annualEscalationPct)) };
}
