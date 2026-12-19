/**
 * Read-only CRM queries used by pages. Every function calls connection()
 * so data is always read fresh at request time.
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { moneyView, need } from "@/lib/auth/guard";
import { can, type Grants } from "@/lib/auth/can";
import { hideRupees } from "@/lib/money-text";
import { connection } from "next/server";
import { db } from "@/db";
import { ensureCrmDefaults } from "@/db/crm-defaults";
import {
  appUsers,
  crmActivities,
  crmLostReasons,
  crmSources,
  crmStages,
  crmTags,
  customers,
  departments as departmentsTable,
  files,
  leadFiles,
  leadDepartments,
  leadEvents,
  leads,
  leadServices,
  leadTags,
  quotations,
  services,
  settings,
  teamMembers,
  tickets,
} from "@/db/schema";
import { leadContactLinks, type LeadContactLinks } from "@/lib/crm/contact-links";
import { toPaise } from "@/lib/pricing";
import { peopleWith } from "@/lib/people";
import type { ActivityType, FilterableLead } from "@/lib/crm/leads";
import { leadScopeOf, leadScopeRaw, leadScopeWhere } from "@/lib/crm/lead-scope";
import { websiteServiceLabel } from "@/lib/website-import";
import { leadExtras } from "@/lib/crm-m3-data";
import { cleanAsks } from "@/lib/crm/stage-asks";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { crmCustomerTags, crmCustomerTypes, crmPaymentTerms } from "@/db/schema";

/** Stages in board order. Adds the default stages the first time, if there are none. */
export async function getCrmStages() {
  await connection();
  await need(["crm.view"]);
  let rows = await db.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt));
  if (!rows.length) {
    await ensureCrmDefaults(db);
    rows = await db.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt));
  }
  return rows;
}

export type CrmListItem = { id: string; name: string; isActive: boolean; phone?: string | null; email?: string | null };

/** Sources, lost reasons, tags and team members, in their set order (hidden ones included). */
export async function getCrmLists() {
  await connection();
  await need(["crm.view", "settings.edit"]);
  const [first] = await db.select({ id: crmSources.id }).from(crmSources).limit(1);
  if (!first) await ensureCrmDefaults(db);
  // Module 3: customer types and tags, payment terms, and the two new sources (once).
  await ensureCrmModule3Defaults(db);
  const list = (t: typeof crmSources | typeof crmLostReasons | typeof crmTags | typeof crmCustomerTypes | typeof crmCustomerTags | typeof crmPaymentTerms) =>
    db.select({ id: t.id, name: t.name, isActive: t.isActive }).from(t).orderBy(asc(t.sortOrder), asc(t.name));
  const [sources, lostReasons, tags, customerTypes, customerTags, paymentTerms, team] = await Promise.all([
    list(crmSources),
    list(crmLostReasons),
    list(crmTags),
    list(crmCustomerTypes),
    list(crmCustomerTags),
    list(crmPaymentTerms),
    db
      .select({ id: teamMembers.id, name: teamMembers.name, isActive: teamMembers.isActive, phone: teamMembers.phone, email: teamMembers.email })
      .from(teamMembers)
      .orderBy(asc(teamMembers.sortOrder), asc(teamMembers.name)),
  ]);
  return { sources, lostReasons, tags, team, customerTypes, customerTags, paymentTerms };
}
export type CrmLists = Awaited<ReturnType<typeof getCrmLists>>;

export interface BoardLead extends FilterableLead {
  id: string;
  customerId: string | null;
  sourceName: string;
  assignedToName: string | null;
  tags: { id: string; name: string }[];
  nextActivity: { id: string; type: ActivityType; dueDate: string; dueTime: string | null; note: string | null } | null;
  stageChangedAt: string;
  lostReason: string | null;
  lostNote: string | null;
}

/** Every enquiry that isn't deleted, with what the cards and the list need. */
export async function getBoardLeads(): Promise<BoardLead[]> {
  await connection();
  const me = await need(["crm.view"]);
  // Expected values are sale prices: blank (null) for people who may not see them.
  const sale = moneyView(me).sale;
  const rows = await db
    .select({
      l: leads,
      sourceName: crmSources.name,
      assignedToName: teamMembers.name,
      lostReason: crmLostReasons.name,
      stageType: crmStages.type,
    })
    .from(leads)
    .innerJoin(crmSources, eq(crmSources.id, leads.sourceId))
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .leftJoin(teamMembers, eq(teamMembers.id, leads.assignedTo))
    .leftJoin(crmLostReasons, eq(crmLostReasons.id, leads.lostReasonId))
    // An HOD sees only their departments' enquiries (and ones assigned to them).
    .where(and(isNull(leads.deletedAt), leadScopeWhere(leadScopeOf(me))));
  if (!rows.length) return [];
  const live = sql`${leads.deletedAt} is null`;
  const [depts, tags, acts] = await Promise.all([
    db.select({ leadId: leadDepartments.leadId, code: leadDepartments.deptCode }).from(leadDepartments).innerJoin(leads, and(eq(leads.id, leadDepartments.leadId), live)),
    db
      .select({ leadId: leadTags.leadId, id: crmTags.id, name: crmTags.name })
      .from(leadTags)
      .innerJoin(crmTags, eq(crmTags.id, leadTags.tagId))
      .innerJoin(leads, and(eq(leads.id, leadTags.leadId), live))
      .orderBy(asc(crmTags.sortOrder)),
    // The next planned activity per enquiry: earliest due date (then time) that isn't done.
    db
      .selectDistinctOn([crmActivities.leadId], {
        leadId: crmActivities.leadId,
        id: crmActivities.id,
        type: crmActivities.type,
        dueDate: crmActivities.dueDate,
        dueTime: crmActivities.dueTime,
        note: crmActivities.note,
      })
      .from(crmActivities)
      .where(isNull(crmActivities.doneAt))
      .orderBy(crmActivities.leadId, asc(crmActivities.dueDate), sql`${crmActivities.dueTime} asc nulls last`, asc(crmActivities.createdAt)),
  ]);
  const group = <T extends { leadId: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) m.set(x.leadId, [...(m.get(x.leadId) ?? []), x]);
    return m;
  };
  const deptBy = group(depts);
  const tagBy = group(tags);
  const actBy = new Map(acts.map((a) => [a.leadId, a]));
  return rows.map(({ l, sourceName, assignedToName, lostReason, stageType }) => {
    const a = actBy.get(l.id);
    return {
      id: l.id,
      leadNo: l.leadNo,
      title: l.title,
      companyName: l.companyName,
      contactName: l.contactName,
      phone: l.phone,
      email: l.email,
      customerId: l.customerId,
      stageId: l.stageId,
      priority: l.priority,
      expectedValuePaise: sale ? l.expectedValue : null,
      expectedCloseDate: l.expectedCloseDate,
      sourceId: l.sourceId,
      sourceName,
      assignedToId: l.assignedTo,
      assignedToName,
      depts: (deptBy.get(l.id) ?? []).map((d) => d.code),
      tagIds: (tagBy.get(l.id) ?? []).map((t) => t.id),
      tags: (tagBy.get(l.id) ?? []).map((t) => ({ id: t.id, name: t.name })),
      nextActivity: a ? { id: a.id, type: a.type, dueDate: a.dueDate, dueTime: a.dueTime, note: a.note } : null,
      nextActivityDate: a?.dueDate ?? null,
      stageChangedAt: l.stageChangedAt.toISOString(),
      createdAt: l.createdAt.toISOString(),
      lostReason: lostReason ?? null,
      lostNote: l.lostNote,
      stageType,
      wonAt: l.wonAt?.toISOString() ?? null,
      enquiryDate: l.enquiryDate,
    };
  });
}

/** What the board's filters, menus and forms choose from (active items only). */
export async function getCrmPickers() {
  await connection();
  await need(["crm.view"]);
  const [lists, assignable, current] = await Promise.all([
    getCrmLists(),
    peopleWith("crm.edit"),
    // People who still have open enquiries, so filters and existing enquiries keep showing them.
    db.execute<{ id: string; name: string }>(sql`
      select distinct tm.id, tm.name from leads l join team_members tm on tm.id = l.assigned_to where l.deleted_at is null and tm.is_active`),
  ]);
  const active = <T extends { isActive: boolean }>(l: T[]) => l.filter((x) => x.isActive);
  // "Assigned to" lists people with "Add and change enquiries" (section 4).
  const team = assignable.map(({ id, name }) => ({ id, name }));
  for (const c of current.rows) if (!team.some((t) => t.id === c.id)) team.push({ id: c.id, name: c.name });
  return {
    sources: active(lists.sources).map(({ id, name }) => ({ id, name })),
    lostReasons: active(lists.lostReasons).map(({ id, name }) => ({ id, name })),
    tags: active(lists.tags).map(({ id, name }) => ({ id, name })),
    team,
  };
}
export type CrmPickers = Awaited<ReturnType<typeof getCrmPickers>>;
export type BoardStage = {
  id: string;
  name: string;
  color: string;
  type: "OPEN" | "WON" | "LOST";
  probability: number;
  isFolded: boolean;
  /** What this stage asks before an enquiry moves in (lib/crm/stage-asks.ts). */
  asks?: ("gst" | "pending" | "nda" | "confirmation")[];
  /** The authority level that owns the step (Settings > CRM). */
  owner?: string | null;
};

/** Everything the enquiry panel and full page show. */
export async function getLeadDetail(id: string) {
  await connection();
  const me = await need(["crm.view"]);
  const sale = moneyView(me).sale;
  const [row] = await db
    .select({ l: leads, sourceName: crmSources.name, assignedToName: teamMembers.name, lostReason: crmLostReasons.name })
    .from(leads)
    .innerJoin(crmSources, eq(crmSources.id, leads.sourceId))
    .leftJoin(teamMembers, eq(teamMembers.id, leads.assignedTo))
    .leftJoin(crmLostReasons, eq(crmLostReasons.id, leads.lostReasonId))
    .where(and(eq(leads.id, id), isNull(leads.deletedAt), leadScopeWhere(leadScopeOf(me))));
  if (!row) return null;
  const l = row.l;
  const [depts, svcs, tags, acts, events, quotes, customer, set] = await Promise.all([
    db.select({ code: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, id)),
    db
      .select({ id: services.id, name: services.name, deptCode: services.deptCode })
      .from(leadServices)
      .innerJoin(services, eq(services.id, leadServices.serviceId))
      .where(eq(leadServices.leadId, id))
      .orderBy(asc(services.sortOrder)),
    db.select({ id: crmTags.id, name: crmTags.name }).from(leadTags).innerJoin(crmTags, eq(crmTags.id, leadTags.tagId)).where(eq(leadTags.leadId, id)).orderBy(asc(crmTags.sortOrder)),
    db
      .select({ a: crmActivities, assignedToName: teamMembers.name })
      .from(crmActivities)
      .leftJoin(teamMembers, eq(teamMembers.id, crmActivities.assignedTo))
      .where(eq(crmActivities.leadId, id))
      .orderBy(asc(crmActivities.dueDate), sql`${crmActivities.dueTime} asc nulls last`, asc(crmActivities.createdAt)),
    db.select().from(leadEvents).where(eq(leadEvents.leadId, id)).orderBy(desc(leadEvents.createdAt), desc(leadEvents.id)),
    db
      .select({ id: quotations.id, quoteNo: quotations.quoteNo, status: quotations.status, grandTotal: quotations.grandTotal, quoteDate: quotations.quoteDate })
      .from(quotations)
      .where(and(eq(quotations.leadId, id), isNull(quotations.deletedAt)))
      .orderBy(desc(quotations.createdAt)),
    l.customerId ? db.select({ id: customers.id, companyName: customers.companyName, deletedAt: customers.deletedAt }).from(customers).where(eq(customers.id, l.customerId)) : Promise.resolve([]),
    db.select().from(settings).where(eq(settings.id, 1)),
  ]);
  const quoteIds = quotes.map((q) => q.id);
  const tix = quoteIds.length
    ? await db.select({ quotationId: tickets.quotationId, ticketNo: tickets.ticketNo, stage: tickets.stage, description: sql<string>`${tickets.snapshot}->>'description'` }).from(tickets).where(inArray(tickets.quotationId, quoteIds)).orderBy(asc(tickets.seq))
    : [];
  const s = set[0];
  const attachments = l.websiteTopic
    ? await db
        .select({ fileId: leadFiles.fileId, label: leadFiles.label, fileName: files.fileName, size: files.size })
        .from(leadFiles)
        .innerJoin(files, eq(files.id, leadFiles.fileId))
        .where(eq(leadFiles.leadId, id))
        .orderBy(asc(leadFiles.addedAt))
    : [];
  const contact: LeadContactLinks = leadContactLinks(
    { contactName: l.contactName, companyName: l.companyName, title: l.title, phone: l.phone, email: l.email },
    { whatsapp: s?.leadWhatsappTemplate ?? "", emailSubject: s?.leadEmailSubjectTemplate ?? "", emailBody: s?.leadEmailBodyTemplate ?? "" },
    s?.orgName ?? "",
  );
  const c = customer[0];
  const m3 = await leadExtras(id, l, me);
  return {
    m3,
    lead: {
      id: l.id,
      leadNo: l.leadNo,
      title: l.title,
      customerId: l.customerId,
      companyName: l.companyName,
      contactName: l.contactName,
      designation: l.designation,
      phone: l.phone,
      email: l.email,
      city: l.city,
      category: l.category,
      isMcciaMember: l.isMcciaMember,
      mcciaMembershipId: l.mcciaMembershipId,
      sourceId: l.sourceId,
      sourceName: row.sourceName,
      stageId: l.stageId,
      priority: l.priority,
      expectedValuePaise: sale ? l.expectedValue : null,
      expectedCloseDate: l.expectedCloseDate,
      assignedTo: l.assignedTo,
      assignedToName: row.assignedToName,
      notes: l.notes,
      lostReason: row.lostReason,
      lostNote: l.lostNote,
      wonAt: l.wonAt?.toISOString() ?? null,
      lostAt: l.lostAt?.toISOString() ?? null,
      stageChangedAt: l.stageChangedAt.toISOString(),
      createdAt: l.createdAt.toISOString(),
    },
    deptCodes: depts.map((d) => d.code),
    services: svcs,
    tags,
    activities: acts.map(({ a, assignedToName }) => ({
      id: a.id,
      type: a.type,
      dueDate: a.dueDate,
      dueTime: a.dueTime,
      note: a.note,
      assignedTo: a.assignedTo,
      assignedToName,
      doneAt: a.doneAt?.toISOString() ?? null,
      outcome: a.outcome,
    })),
    events: events.map((e) => ({ id: e.id, type: e.type, message: sale ? e.message : hideRupees(e.message), createdBy: e.createdBy, createdAt: e.createdAt.toISOString() })),
    customer: c && !c.deletedAt ? { id: c.id, companyName: c.companyName } : null,
    quotations: quotes.map((q) => ({
      id: q.id,
      quoteNo: q.quoteNo,
      status: q.status,
      totalPaise: sale ? toPaise(q.grandTotal) : null,
      quoteDate: q.quoteDate,
      tickets: tix.filter((t) => t.quotationId === q.id).map((t) => ({ ticketNo: t.ticketNo, stage: t.stage, description: t.description })),
    })),
    contact,
    /** From the website's form (null for enquiries added in the ERP). */
    website: l.websiteTopic
      ? {
          topic: websiteServiceLabel(l.websiteTopic),
          ref: l.websiteRef,
          details: Object.entries(l.websiteDetails ?? {}).map(([label, value]) => ({ label, value: typeof value === "boolean" ? (value ? "Yes" : "No") : value })),
          consentAt: l.consentAt?.toISOString() ?? null,
          cameFrom: l.cameFrom,
          attachments,
        }
      : null,
  };
}
export type LeadDetail = NonNullable<Awaited<ReturnType<typeof getLeadDetail>>>;

/** What the enquiry form chooses from. */
export async function getLeadFormOptions() {
  await connection();
  await need(["crm.view"]);
  const [pickers, stages, depts, svcs, custs] = await Promise.all([
    getCrmPickers(),
    getCrmStages(),
    // Enquiries are for the labs and services (the other departments are in the organisation list, not here).
    db.select().from(departmentsTable).where(eq(departmentsTable.isLab, true)).orderBy(asc(departmentsTable.sortOrder)),
    db.select({ id: services.id, name: services.name, deptCode: services.deptCode }).from(services).where(eq(services.isActive, true)).orderBy(asc(services.sortOrder)),
    db
      .select({
        id: customers.id,
        companyName: customers.companyName,
        pocName: customers.pocName,
        pocDesignation: customers.pocDesignation,
        pocPhone: customers.pocPhone,
        pocEmail: customers.pocEmail,
        gstin: customers.gstin,
        city: customers.city,
        category: customers.category,
        isMcciaMember: customers.isMcciaMember,
        mcciaMembershipId: customers.mcciaMembershipId,
      })
      .from(customers)
      .where(and(isNull(customers.deletedAt), eq(customers.status, "ACTIVE")))
      .orderBy(asc(customers.companyName)),
  ]);
  return {
    ...pickers,
    stages: stages.map((s) => ({ id: s.id, name: s.name, color: s.color, type: s.type, asks: cleanAsks(s.asks) })),
    customerTypes: (await db.select({ id: crmCustomerTypes.id, name: crmCustomerTypes.name }).from(crmCustomerTypes).where(eq(crmCustomerTypes.isActive, true)).orderBy(asc(crmCustomerTypes.sortOrder), asc(crmCustomerTypes.name))),
    departments: depts.map((d) => ({ code: d.code, name: d.name })),
    services: svcs,
    customers: custs,
  };
}
export type LeadFormOptions = Awaited<ReturnType<typeof getLeadFormOptions>>;

/** Enquiry number for a link (e.g. on a quotation made from it). */
export async function getLeadRef(id: string | null) {
  await connection();
  await need(["crm.view"]);
  if (!id) return null;
  const [r] = await db.select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, deletedAt: leads.deletedAt }).from(leads).where(eq(leads.id, id));
  return r && !r.deletedAt ? { id: r.id, leadNo: r.leadNo, title: r.title } : null;
}

/** A customer's enquiries, newest first (customer page, Enquiries tab). */
export async function getCustomerLeads(customerId: string) {
  await connection();
  const me = await need(["crm.view"]);
  const sale = moneyView(me).sale;
  const rows = await db
    .select({
      id: leads.id,
      leadNo: leads.leadNo,
      title: leads.title,
      expectedValue: leads.expectedValue,
      createdAt: leads.createdAt,
      stageName: crmStages.name,
      stageColor: crmStages.color,
      stageType: crmStages.type,
      lostReason: crmLostReasons.name,
    })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .leftJoin(crmLostReasons, eq(crmLostReasons.id, leads.lostReasonId))
    .where(and(eq(leads.customerId, customerId), isNull(leads.deletedAt), leadScopeWhere(leadScopeOf(me))))
    .orderBy(desc(leads.createdAt));
  return rows.map((r) => ({ ...r, expectedValue: sale ? r.expectedValue : null }));
}

/**
 * Whose tasks "Today's activities" (and the home page's due-today and overdue numbers) count:
 * by default only the person's own. People who may change the pipeline stages (Admin, Manager)
 * can switch to everyone's (every enquiry they may see); the choice is kept per person.
 */
async function todayViewOf(me: { id: string; grants: Grants }) {
  const canSwitch = can(me, "crm.stages");
  if (!canSwitch) return { canSwitch, everyone: false };
  const [u] = await db.select({ v: appUsers.todayView }).from(appUsers).where(eq(appUsers.id, me.id));
  return { canSwitch, everyone: u?.v === "EVERYONE" };
}

/** For the home page's "Mine / Everyone" switch. */
export async function getTodayView() {
  await connection();
  const me = await need(["crm.view"]);
  return todayViewOf(me);
}

/** The 4 CRM cards on the home page. Months and days are in India time. */
export async function getCrmHomeStats() {
  await connection();
  const me = await need(["crm.view"]);
  const sale = moneyView(me).sale;
  // An HOD's cards count only their departments' enquiries (and ones assigned to them).
  const inScope = leadScopeRaw(leadScopeOf(me), "l");
  const view = await todayViewOf(me);
  const mine = view.everyone ? sql`true` : sql`a.assigned_to = ${me.teamMemberId}`;
  const r = await db.execute<{ new_month: string; website_today: string; open_count: string; open_value: string; due_today: string; overdue: string; won_count: string; won_value: string }>(sql`
    with t as (select (now() at time zone 'Asia/Kolkata')::date as today),
    l as (select * from leads l where l.deleted_at is null and ${inScope})
    select
      (select count(*) from l
         where date_trunc('month', l.created_at at time zone 'Asia/Kolkata') = date_trunc('month', (select today from t))) as new_month,
      (select count(*) from l
         where l.website_topic is not null and (l.created_at at time zone 'Asia/Kolkata')::date = (select today from t)) as website_today,
      (select count(*) from l join crm_stages s on s.id = l.stage_id where s.type = 'OPEN') as open_count,
      (select coalesce(sum(l.expected_value), 0) from l join crm_stages s on s.id = l.stage_id where s.type = 'OPEN') as open_value,
      (select count(*) from crm_activities a join l on l.id = a.lead_id where a.done_at is null and ${mine} and a.due_date = (select today from t)) as due_today,
      (select count(*) from crm_activities a join l on l.id = a.lead_id where a.done_at is null and ${mine} and a.due_date < (select today from t)) as overdue,
      (select count(*) from l join crm_stages s on s.id = l.stage_id where s.type = 'WON'
         and date_trunc('month', l.won_at at time zone 'Asia/Kolkata') = date_trunc('month', (select today from t))) as won_count,
      -- Won value: the accepted quotation amount before GST when there is one, otherwise the expected value.
      (select coalesce(sum(coalesce(
          (select round(sum(q.taxable_value) * 100) from quotations q where q.lead_id = l.id and q.status = 'ACCEPTED' and q.deleted_at is null),
          l.expected_value)), 0)
         from l join crm_stages s on s.id = l.stage_id where s.type = 'WON'
         and date_trunc('month', l.won_at at time zone 'Asia/Kolkata') = date_trunc('month', (select today from t))) as won_value`);
  const x = r.rows[0];
  const [web] = await db.select({ id: crmSources.id }).from(crmSources).where(sql`lower(${crmSources.name}) = 'website'`);
  return {
    newThisMonth: Number(x.new_month),
    websiteToday: Number(x.website_today),
    /** For the card's link: the board filtered to the Website source. */
    websiteSourceId: web?.id ?? null,
    openCount: Number(x.open_count),
    // Sale prices: null for people who may not see them.
    openValuePaise: sale ? Number(x.open_value) : null,
    dueToday: Number(x.due_today),
    overdue: Number(x.overdue),
    wonCount: Number(x.won_count),
    wonValuePaise: sale ? Number(x.won_value) : null,
  };
}

/** Planned activities due today or overdue (not done), for "Today's activities" on the home page: the person's own, or everyone's (see todayViewOf). */
export async function getTodaysActivities() {
  await connection();
  const me = await need(["crm.view"]);
  const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
  const view = await todayViewOf(me);
  const rows = await db
    .select({
      id: crmActivities.id,
      type: crmActivities.type,
      dueDate: crmActivities.dueDate,
      dueTime: crmActivities.dueTime,
      note: crmActivities.note,
      assignedTo: crmActivities.assignedTo,
      assignedToName: teamMembers.name,
      leadId: leads.id,
      leadTitle: leads.title,
      companyName: leads.companyName,
    })
    .from(crmActivities)
    .innerJoin(leads, and(eq(leads.id, crmActivities.leadId), isNull(leads.deletedAt)))
    .leftJoin(teamMembers, eq(teamMembers.id, crmActivities.assignedTo))
    .where(and(isNull(crmActivities.doneAt), sql`${crmActivities.dueDate} <= ${today}`, leadScopeWhere(leadScopeOf(me)), view.everyone ? undefined : eq(crmActivities.assignedTo, me.teamMemberId)))
    .orderBy(asc(crmActivities.dueDate), sql`${crmActivities.dueTime} asc nulls last`)
    .limit(30);
  return rows;
}
export type TodaysActivity = Awaited<ReturnType<typeof getTodaysActivities>>[number];

/** What imported rows are checked against (active items only). */
export async function getImportLists() {
  await connection();
  await need(["crm.view"]);
  const [pickers, stages, depts] = await Promise.all([getCrmPickers(), getCrmStages(), db.select().from(departmentsTable).orderBy(asc(departmentsTable.sortOrder))]);
  return {
    sources: pickers.sources,
    stages: stages.map((s) => ({ id: s.id, name: s.name, type: s.type })),
    team: pickers.team,
    tags: pickers.tags,
    departments: depts.map((d) => ({ code: d.code, name: d.name })),
  };
}
