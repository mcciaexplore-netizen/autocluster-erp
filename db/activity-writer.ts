/**
 * CRM activities (Odoo-style scheduled activities): plan, mark done, cancel.
 * Every step is written to the enquiry's history. Kept free of Next.js imports.
 */
import { actorName } from "../lib/auth/actor";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { resolveApprovers } from "@/lib/org/approval-table";
import { ACTIVITY_TYPES, type ActivityType } from "@/lib/crm/leads";
import { timeLabel } from "@/lib/crm/time";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmActivities, leadDepartments, leads, teamMembers } from "./schema";

export interface PlanInput {
  leadId: string;
  type: ActivityType;
  dueDate: string;
  dueTime?: string | null;
  note?: string | null;
  assignedTo?: string | null;
  /**
   * A follow-up also reminds the quotation person (authority level 2) and the head of each department of the enquiry: each gets
   * their own planned follow-up, marked as a reminder. Only for follow-ups; nobody is reminded twice, or about their own.
   */
  remindOthers?: boolean;
}

export { timeLabel };

/** The app users a quotation is followed up by: the quotation person(s) (authority level 2) and the head(s) of these departments. */
export async function quotationPeople(tx: DB | Tx, depts: string[]): Promise<Map<string, "quotation" | "HOD">> {
  const dir = await loadDirectory(tx);
  const out = new Map<string, "quotation" | "HOD">(resolveApprovers(depts.map((c) => `head_of:${c}`), {}, dir).userIds.map((id) => [id, "HOD"]));
  for (const id of resolveApprovers(["level:2"], {}, dir).userIds) if (!out.has(id)) out.set(id, "quotation");
  return out;
}

/** Who gets the reminder of a follow-up: the quotation person(s) and the department head(s), as team members. */
export async function reminderPeople(tx: Tx, leadId: string): Promise<{ memberId: string; why: "quotation" | "HOD" }[]> {
  const depts = (await tx.select({ code: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, leadId))).map((d) => d.code);
  const people = await quotationPeople(tx, depts);
  if (!people.size) return [];
  const rows = await tx.select({ id: appUsers.id, member: appUsers.teamMemberId }).from(appUsers).where(inArray(appUsers.id, [...people.keys()]));
  const member = new Map(rows.map((r) => [r.id, r.member]));
  const out = new Map<string, "quotation" | "HOD">();
  for (const [id, why] of people) if (member.get(id) && !out.has(member.get(id)!)) out.set(member.get(id)!, why);
  return [...out].map(([memberId, why]) => ({ memberId, why }));
}

/** A follow-up made by someone else's "also remind" tick. */
const isReminder = (note: string | null) => /^Reminder \((quotation|HOD)\):/.test(note ?? "");

async function liveLead(tx: Tx, leadId: string) {
  const [lead] = await tx.select().from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt))).for("update");
  if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
  return lead;
}

async function memberName(tx: Tx, id: string | null) {
  if (!id) return null;
  const [m] = await tx.select({ name: teamMembers.name }).from(teamMembers).where(eq(teamMembers.id, id));
  if (!m) throw new UserFacingError("That team member could not be found.");
  return m.name;
}

/** Plans an activity. Assigned to the enquiry's owner unless someone else is chosen. */
export async function planActivity(db: DB | Tx, input: PlanInput, today: string = todayInIndia()) {
  if (!(input.type in ACTIVITY_TYPES)) throw new UserFacingError("Please choose the type of activity.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate ?? "")) throw new UserFacingError("Please choose the due date.");
  if (input.dueDate < today) throw new UserFacingError("The due date can't be in the past. Please choose today or a later date.");
  const time = input.dueTime?.trim() || null;
  if (time && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) throw new UserFacingError("The time doesn't look right, e.g. 10:30.");
  const note = input.note?.trim() || null;
  if (note && note.length > 1000) throw new UserFacingError("Please keep the note under 1,000 characters.");
  return db.transaction(async (tx) => {
    const lead = await liveLead(tx, input.leadId);
    const assignedTo = input.assignedTo === undefined ? lead.assignedTo : input.assignedTo || null;
    const who = await memberName(tx, assignedTo);
    // Issue #132: a person has one follow-up for the same enquiry and day. (The enquiry is locked, so two people planning at once are in turn.)
    const sameDay = input.type === "FOLLOW_UP" ? await tx.select({ id: crmActivities.id, member: crmActivities.assignedTo, note: crmActivities.note }).from(crmActivities).where(and(eq(crmActivities.leadId, lead.id), eq(crmActivities.type, "FOLLOW_UP"), eq(crmActivities.dueDate, input.dueDate), isNull(crmActivities.doneAt))) : [];
    const theirs = assignedTo ? sameDay.filter((x) => x.member === assignedTo) : [];
    if (theirs.some((x) => !isReminder(x.note))) throw new UserFacingError(`${who} already has a follow-up on this enquiry for ${formatDate(input.dueDate)}. Please choose another day or another person, or mark that one as done first.`);
    // They only had the reminder of someone else's follow-up: this one takes its place.
    if (theirs.length) await tx.delete(crmActivities).where(inArray(crmActivities.id, theirs.map((x) => x.id)));
    const [a] = await tx
      .insert(crmActivities)
      .values({ leadId: lead.id, type: input.type, dueDate: input.dueDate, dueTime: time, note, assignedTo })
      .returning();
    const when = `${formatDate(input.dueDate)}${time ? ` at ${timeLabel(time)}` : ""}`;
    await logLeadEvent(tx, lead.id, "ACTIVITY_PLANNED", `${ACTIVITY_TYPES[input.type]} planned for ${when}${who ? ` (${who})` : ""}${note ? `: ${note}` : ""}`, {
      activityId: a.id,
    });
    if (input.remindOthers && input.type === "FOLLOW_UP") {
      for (const p of await reminderPeople(tx, lead.id)) {
        if (p.memberId === assignedTo || sameDay.some((x) => x.member === p.memberId)) continue;
        const name = await memberName(tx, p.memberId);
        const reminder = `Reminder (${p.why}): follow-up due ${formatDate(input.dueDate)}${note ? `. ${note}` : ""}`.slice(0, 1000);
        const [r] = await tx.insert(crmActivities).values({ leadId: lead.id, type: "FOLLOW_UP", dueDate: input.dueDate, dueTime: time, note: reminder, assignedTo: p.memberId }).returning();
        await logLeadEvent(tx, lead.id, "ACTIVITY_PLANNED", `Reminder planned for ${name} (${p.why}) on ${when}`, { activityId: r.id, reminder: true });
      }
    }
    return a;
  });
}

async function openActivity(tx: Tx, activityId: string) {
  const [a] = await tx.select().from(crmActivities).where(eq(crmActivities.id, activityId)).for("update");
  if (!a) throw new UserFacingError("This activity could not be found. Please refresh the page.");
  if (a.doneAt) throw new UserFacingError("This activity is already marked as done.");
  await liveLead(tx, a.leadId);
  return a;
}

/** Marks a planned activity as done, with a short outcome note. It then appears in the history. */
export async function markActivityDone(db: DB | Tx, activityId: string, outcome: string) {
  const text = outcome.trim();
  if (text.length < 2) throw new UserFacingError("Please write a short outcome, e.g. “Spoke to Neha, sending drawings Monday”.");
  if (text.length > 1000) throw new UserFacingError("Please keep the outcome under 1,000 characters.");
  return db.transaction(async (tx) => {
    const a = await openActivity(tx, activityId);
    await tx.update(crmActivities).set({ doneAt: new Date(), outcome: text }).where(eq(crmActivities.id, a.id));
    await logLeadEvent(tx, a.leadId, "ACTIVITY_DONE", `${ACTIVITY_TYPES[a.type]} done by ${await actorName()}: ${text}`, { activityId: a.id, planned: a.dueDate });
    return { leadId: a.leadId, assignedTo: a.assignedTo, type: a.type };
  });
}

/** Removes a planned activity that isn't needed any more (logged). */
export async function cancelActivity(db: DB | Tx, activityId: string) {
  return db.transaction(async (tx) => {
    const a = await openActivity(tx, activityId);
    await tx.delete(crmActivities).where(eq(crmActivities.id, a.id));
    await logLeadEvent(tx, a.leadId, "ACTIVITY_CANCELLED", `${ACTIVITY_TYPES[a.type]} planned for ${formatDate(a.dueDate)} was cancelled`, { activityId: a.id });
  });
}
