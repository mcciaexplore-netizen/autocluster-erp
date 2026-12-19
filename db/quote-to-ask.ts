/**
 * "Waiting for me to ask" on My approvals: quotations (and revisions) whose rate or discount needs approval, but whose request has not
 * been asked yet, because approval table row 1 is asked for by the head of the department, not by the person who made the quotation.
 * Shown only to the people the table lets ask (and, like the notice, to the ones of the quotation's own department first). Read-only.
 * No permission check here: lib/quotes-to-ask.ts checks who is signed in first.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "./client";
import { askerIds } from "../lib/flow/flow";
import { mayAsk } from "./flow-writer";
import { loadDirectory } from "./org-writer";
import { appUsers, approvalRules, crmCompanies, quotations, quoteRevisions } from "./schema";

export interface ToAskItem {
  /** The quotation (a revision waiting to be asked is found from it). */
  quotationId: string;
  quoteNo: string;
  /** "" for the quotation itself, or R2, S1 for a revision or supplementary quotation. */
  label: string;
  company: string;
  deptCode: string | null;
  /** The total in rupees (as stored). */
  total: string;
  madeBy: string;
  madeAt: string;
  what: string;
}

export interface ToAskSection {
  /** The person is one the approval table lets ask for row 1: the tab is shown to them even when it is empty. */
  canAsk: boolean;
  items: ToAskItem[];
}

const NONE: ToAskSection = { canAsk: false, items: [] };

export async function loadToAsk(db: DB, userId: string): Promise<ToAskSection> {
  if (!(await mayAsk(db, "quote_special_rate", userId))) return NONE;
  const [rule] = await db.select({ requestedBy: approvalRules.requestedBy }).from(approvalRules).where(eq(approvalRules.key, "quote_special_rate"));
  if (!rule) return NONE;
  const dir = await loadDirectory(db);
  const mine = (deptCode: string | null) => askerIds(rule.requestedBy, dir, deptCode).includes(userId);

  const drafts = await db
    .select({ id: quotations.id, quoteNo: quotations.quoteNo, deptCode: quotations.deptCode, total: quotations.grandTotal, at: quotations.createdAt, company: crmCompanies.name })
    .from(quotations)
    .leftJoin(crmCompanies, eq(crmCompanies.id, quotations.companyId))
    .where(and(eq(quotations.layout, "ACDRI"), isNull(quotations.deletedAt), isNull(quotations.cancelledAt), eq(quotations.status, "DRAFT"), eq(quotations.approvalState, "TO_ASK")))
    .orderBy(asc(quotations.createdAt))
    .limit(200);
  const revs = await db
    .select({ id: quoteRevisions.id, quotationId: quoteRevisions.quotationId, label: quoteRevisions.label, snapshot: quoteRevisions.snapshot, by: quoteRevisions.createdBy, at: quoteRevisions.createdAt })
    .from(quoteRevisions)
    .where(eq(quoteRevisions.status, "TO_ASK"))
    .orderBy(asc(quoteRevisions.createdAt))
    .limit(200);

  const parentIds = [...new Set(revs.map((r) => r.quotationId))];
  const parents = parentIds.length
    ? await db
        .select({ id: quotations.id, quoteNo: quotations.quoteNo, deptCode: quotations.deptCode, total: quotations.grandTotal, company: crmCompanies.name, cancelledAt: quotations.cancelledAt, deletedAt: quotations.deletedAt })
        .from(quotations)
        .leftJoin(crmCompanies, eq(crmCompanies.id, quotations.companyId))
        .where(inArray(quotations.id, parentIds))
    : [];
  const draftIds = drafts.map((d) => d.id);
  const firsts = draftIds.length ? await db.select({ quotationId: quoteRevisions.quotationId, by: quoteRevisions.createdBy }).from(quoteRevisions).where(and(inArray(quoteRevisions.quotationId, draftIds), eq(quoteRevisions.kind, "ORIGINAL"))) : [];
  const names = new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));
  const madeBy = new Map(firsts.map((f) => [f.quotationId, f.by ? (names.get(f.by) ?? "") : ""]));

  const items: ToAskItem[] = [];
  for (const d of drafts) {
    if (!mine(d.deptCode)) continue;
    items.push({ quotationId: d.id, quoteNo: d.quoteNo, label: "", company: d.company ?? "", deptCode: d.deptCode, total: d.total, madeBy: madeBy.get(d.id) ?? "", madeAt: d.at.toISOString(), what: "A rate or discount that differs from the authorised one" });
  }
  for (const r of revs) {
    const p = parents.find((x) => x.id === r.quotationId);
    if (!p || p.cancelledAt || p.deletedAt) continue;
    const dept = r.snapshot?.deptCode ?? p.deptCode;
    if (!mine(dept)) continue;
    items.push({ quotationId: p.id, quoteNo: p.quoteNo, label: r.label, company: p.company ?? "", deptCode: dept, total: p.total, madeBy: r.by ? (names.get(r.by) ?? "") : "", madeAt: r.at.toISOString(), what: "A special discount in a revision" });
  }
  items.sort((a, b) => a.madeAt.localeCompare(b.madeAt));
  return { canAsk: true, items };
}
