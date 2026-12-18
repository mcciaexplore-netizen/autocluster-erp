/**
 * Approval workflow pages of the back office. Every loader checks "org.workflows" first (needPa) and then
 * only reads rows of the person's own organisation; an id from the address bar that belongs to another
 * organisation is simply not found.
 */
import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { connection } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { getWorkflowDetail, listWorkflows, type WorkflowDetail, type WorkflowListItem } from "@/db/payadv/workflow-writer";
import { appUsers } from "@/db/schema";
import { paDepartments, paMemberRoles, paOrgMembers, paRequestTypes, paRoles } from "@/db/schema-payadv";
import { needPa } from "@/lib/payadv/context";
import { DEFAULT_REQUEST_TYPE_LABELS, PA_REQUEST_TYPES, type PaRequestType } from "@/lib/payadv/permissions";

export interface RequestTypeOption {
  type: PaRequestType;
  label: string;
}

/** The label the organisation gave each request type (the ready-made one when it has not renamed it). */
async function requestTypeOptions(orgId: string): Promise<RequestTypeOption[]> {
  const rows = await db.select({ type: paRequestTypes.type, label: paRequestTypes.label }).from(paRequestTypes).where(eq(paRequestTypes.orgId, orgId));
  const label = new Map(rows.map((r) => [r.type, r.label]));
  return PA_REQUEST_TYPES.map((type) => ({ type, label: label.get(type) || DEFAULT_REQUEST_TYPE_LABELS[type] }));
}

export interface WorkflowsPage {
  orgName: string;
  types: RequestTypeOption[];
  departments: { id: string; name: string }[];
  workflows: WorkflowListItem[];
}

/** The list of workflows (grouped by request type on the page). */
export async function getWorkflowsPage(): Promise<WorkflowsPage> {
  await connection();
  const ctx = await needPa("org.workflows");
  const [types, departments, workflows] = await Promise.all([
    requestTypeOptions(ctx.org.id),
    db.select({ id: paDepartments.id, name: paDepartments.name }).from(paDepartments).where(and(eq(paDepartments.orgId, ctx.org.id), eq(paDepartments.isActive, true))).orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name)),
    listWorkflows(db, ctx.org.id),
  ]);
  return { orgName: ctx.org.name, types, departments, workflows };
}

export interface ApproverOptions {
  members: { id: string; name: string; email: string | null; roles: string[] }[];
  roles: { id: string; name: string }[];
}

/** The people (active members of this organisation) and roles that can be chosen as approvers. */
async function approverOptions(orgId: string): Promise<ApproverOptions> {
  const [members, roles, held] = await Promise.all([
    db
      .select({ id: paOrgMembers.id, name: appUsers.fullName, email: appUsers.email })
      .from(paOrgMembers)
      .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
      .where(and(eq(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true), isNull(appUsers.deactivatedAt)))
      .orderBy(asc(appUsers.fullName)),
    db.select({ id: paRoles.id, name: paRoles.name }).from(paRoles).where(eq(paRoles.orgId, orgId)).orderBy(asc(paRoles.name)),
    db
      .select({ memberId: paMemberRoles.memberId, role: paRoles.name })
      .from(paMemberRoles)
      .innerJoin(paRoles, and(eq(paRoles.id, paMemberRoles.roleId), eq(paRoles.orgId, orgId)))
      .where(eq(paMemberRoles.orgId, orgId)),
  ]);
  return { members: members.map((m) => ({ ...m, roles: held.filter((h) => h.memberId === m.id).map((h) => h.role) })), roles };
}

export interface WorkflowEditorPage {
  orgName: string;
  typeLabel: string;
  workflow: WorkflowDetail;
  options: ApproverOptions;
}

/** One workflow with its steps and the people / roles to choose from; null when it is not in this organisation. */
export async function getWorkflowEditor(workflowId: string): Promise<WorkflowEditorPage | null> {
  await connection();
  const ctx = await needPa("org.workflows");
  const wid = z.string().uuid().safeParse(workflowId);
  if (!wid.success) return null;
  const workflow = await getWorkflowDetail(db, ctx.org.id, wid.data);
  if (!workflow) return null;
  const [types, options] = await Promise.all([requestTypeOptions(ctx.org.id), approverOptions(ctx.org.id)]);
  return { orgName: ctx.org.name, typeLabel: types.find((t) => t.type === workflow.requestType)?.label ?? workflow.requestType, workflow, options };
}
