/**
 * What the Purchase > Vendor enquiries screens read (CRM workflow, Outsource case): the enquiries flagged Outsource with how far the vendors
 * are, and one enquiry's vendor enquiries with each vendor's answer. Each loader checks the signed-in person first. Not limited to a
 * department: this is Purchase's work.
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { partsOfLead } from "@/db/crm-outsource-writer";
import { appUsers, crmLeadItems, crmStages, files, leads, vendors } from "@/db/schema";
import { purEnquiries, purEnquiryFiles, purEnquiryVendors } from "@/db/schema-purchase";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { isUuid } from "@/lib/purchase-data";
import { answerSummary, draftQuestion, enquiryRef, isEnquiryStatus, isFeasible, isVendorStatus } from "@/lib/purchase/enquiries";
import { sheetOrg } from "@/lib/quotes-data";
import type { EnquiryListView, EnquiryPageView, EnquirySheet, EnquirySummary, VendorAnswerRow, VendorEnquiryView } from "@/lib/purchase/enquiry-views";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** The enquiries flagged Outsource that are still open, newest move first, with how far the vendors are. */
export async function getEnquiryList(): Promise<EnquiryListView> {
  await connection();
  const me = await need("purchase.view");
  const rows = await db
    .select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, companyName: leads.companyName, reason: leads.outsourcedReason, detail: leads.outsourcedDetail, movedAt: leads.outsourcedAt })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(eq(leads.isOutsourced, true), isNull(leads.deletedAt), eq(crmStages.type, "OPEN")))
    .orderBy(desc(leads.outsourcedAt), desc(leads.leadNo));
  const ids = rows.map((r) => r.id);
  const asked = ids.length
    ? await db
        .select({ leadId: purEnquiries.leadId, enquiryId: purEnquiries.id, status: purEnquiries.status, vendorStatus: purEnquiryVendors.status, feasible: purEnquiryVendors.feasible })
        .from(purEnquiries)
        .leftJoin(purEnquiryVendors, eq(purEnquiryVendors.enquiryId, purEnquiries.id))
        .where(inArray(purEnquiries.leadId, ids))
    : [];
  return {
    canManage: can(me, "purchase.quotes"),
    rows: rows.map((r) => {
      const mine = asked.filter((a) => a.leadId === r.id);
      const open = mine.filter((a) => a.status === "OPEN");
      const sum = answerSummary(open.filter((a) => a.vendorStatus != null).map((a) => ({ status: a.vendorStatus ?? "", feasible: a.feasible })));
      return {
        leadId: r.id,
        leadNo: r.leadNo,
        title: r.title,
        companyName: r.companyName,
        why: [r.reason, r.detail].filter(Boolean).join(": ") || "Vendor help",
        movedAt: iso(r.movedAt),
        enquiries: new Set(mine.map((a) => a.enquiryId)).size,
        openEnquiries: new Set(open.map((a) => a.enquiryId)).size,
        asked: sum.asked,
        answered: sum.answered,
        canDo: sum.canDo,
      };
    }),
  };
}

/** One enquiry with every vendor enquiry made for it. Null when there is no such enquiry. */
export async function getEnquiryPage(leadId: string): Promise<EnquiryPageView | null> {
  await connection();
  const me = await need("purchase.view");
  if (!isUuid(leadId)) return null;
  const [lead] = await db
    .select({
      id: leads.id,
      leadNo: leads.leadNo,
      title: leads.title,
      companyName: leads.companyName,
      isOutsourced: leads.isOutsourced,
      reason: leads.outsourcedReason,
      detail: leads.outsourcedDetail,
      movedAt: leads.outsourcedAt,
      movedBy: appUsers.fullName,
      stageType: crmStages.type,
    })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .leftJoin(appUsers, eq(appUsers.id, leads.outsourcedBy))
    .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
  if (!lead) return null;
  const made = await db
    .select({ e: purEnquiries, by: appUsers.fullName })
    .from(purEnquiries)
    .leftJoin(appUsers, eq(appUsers.id, purEnquiries.createdBy))
    .where(eq(purEnquiries.leadId, leadId))
    .orderBy(asc(purEnquiries.no));
  const rows = made.length
    ? await db
        .select({ r: purEnquiryVendors, name: vendors.name, email: vendors.email, phone: vendors.phone, fileName: files.fileName })
        .from(purEnquiryVendors)
        .innerJoin(vendors, eq(vendors.id, purEnquiryVendors.vendorId))
        .leftJoin(files, eq(files.id, purEnquiryVendors.replyFileId))
        .where(inArray(purEnquiryVendors.enquiryId, made.map((m) => m.e.id)))
        .orderBy(asc(purEnquiryVendors.createdAt), asc(purEnquiryVendors.id))
    : [];
  const design = made.length
    ? await db
        .select({ enquiryId: purEnquiryFiles.enquiryId, id: files.id, name: files.fileName })
        .from(purEnquiryFiles)
        .innerJoin(files, eq(files.id, purEnquiryFiles.fileId))
        .where(inArray(purEnquiryFiles.enquiryId, made.map((m) => m.e.id)))
        .orderBy(asc(purEnquiryFiles.addedAt), asc(files.fileName))
    : [];
  const enquiries: VendorEnquiryView[] = made.map(({ e, by }) => ({
    id: e.id,
    no: e.no,
    ref: enquiryRef(lead.leadNo, e.no),
    question: e.question,
    replyBy: e.replyBy,
    status: isEnquiryStatus(e.status) ? e.status : "OPEN",
    closedNote: e.closedNote,
    createdAt: e.createdAt.toISOString(),
    createdByName: by ?? "Someone",
    files: design.filter((f) => f.enquiryId === e.id).map(({ id, name }) => ({ id, name })),
    vendors: rows
      .filter((x) => x.r.enquiryId === e.id)
      .map(
        (x): VendorAnswerRow => ({
          id: x.r.id,
          vendorId: x.r.vendorId,
          vendorName: x.name,
          vendorEmail: x.email,
          vendorPhone: x.phone,
          status: isVendorStatus(x.r.status) ? x.r.status : "TO_SEND",
          sentAt: iso(x.r.sentAt),
          repliedAt: iso(x.r.repliedAt),
          feasible: isFeasible(x.r.feasible) ? x.r.feasible : null,
          pricePaise: x.r.pricePaise,
          leadDays: x.r.leadDays,
          validTill: x.r.validTill,
          remark: x.r.remark,
          file: x.r.replyFileId ? { id: x.r.replyFileId, name: x.fileName ?? "File" } : null,
        }),
      ),
  }));
  if (!lead.isOutsourced && !enquiries.length) return null;
  const open = lead.stageType === "OPEN";
  const items = await db.select({ description: crmLeadItems.description, quantity: crmLeadItems.quantity }).from(crmLeadItems).where(eq(crmLeadItems.leadId, leadId)).orderBy(asc(crmLeadItems.sortOrder));
  const choices = await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.isActive, true)).orderBy(sql`lower(${vendors.name})`);
  const parts = await partsOfLead(db, leadId);
  const theirs = parts.filter((p) => p.withVendor);
  // Only the parts that go to a vendor are asked about; the quantity comes from the item the part was made from.
  const ask = theirs.length ? theirs.map((p) => ({ description: p.text, quantity: items.find((i) => i.description.trim() === p.text)?.quantity ?? null })) : items.length ? items : [{ description: lead.title, quantity: null }];
  return {
    parts,
    lead: { id: lead.id, leadNo: lead.leadNo, title: lead.title, companyName: lead.companyName, open, isOutsourced: lead.isOutsourced, why: [lead.reason, lead.detail].filter(Boolean).join(": ") || null, movedAt: iso(lead.movedAt), movedByName: lead.movedBy },
    enquiries,
    vendorChoices: choices,
    draft: draftQuestion(ask),
    canManage: can(me, "purchase.quotes"),
    canStart: open && lead.isOutsourced,
  };
}

/** The print copy of one vendor's question. Null when there is no such enquiry or vendor. */
export async function getEnquirySheet(leadId: string, rowId: string): Promise<EnquirySheet | null> {
  await connection();
  await need("purchase.view");
  if (!isUuid(leadId) || !isUuid(rowId)) return null;
  const [r] = await db
    .select({ e: purEnquiries, leadNo: leads.leadNo, vendorName: vendors.name, vendorAddress: vendors.address, vendorEmail: vendors.email })
    .from(purEnquiryVendors)
    .innerJoin(purEnquiries, eq(purEnquiries.id, purEnquiryVendors.enquiryId))
    .innerJoin(leads, eq(leads.id, purEnquiries.leadId))
    .innerJoin(vendors, eq(vendors.id, purEnquiryVendors.vendorId))
    .where(and(eq(purEnquiryVendors.id, rowId), eq(purEnquiries.leadId, leadId)));
  if (!r) return null;
  const fileCount = await db.$count(purEnquiryFiles, eq(purEnquiryFiles.enquiryId, r.e.id));
  return { fileCount, org: await sheetOrg(), ref: enquiryRef(r.leadNo, r.e.no), createdAt: r.e.createdAt.toISOString(), replyBy: r.e.replyBy, question: r.e.question, vendorName: r.vendorName, vendorAddress: r.vendorAddress, vendorEmail: r.vendorEmail };
}

/** For the CRM enquiry page: how the vendor enquiries stand (counts only, never a price). Empty when none were made. */
export async function getEnquirySummary(leadId: string): Promise<EnquirySummary> {
  const rows = await db
    .select({ enquiryId: purEnquiries.id, vendorStatus: purEnquiryVendors.status, feasible: purEnquiryVendors.feasible })
    .from(purEnquiries)
    .leftJoin(purEnquiryVendors, eq(purEnquiryVendors.enquiryId, purEnquiries.id))
    .where(and(eq(purEnquiries.leadId, leadId), eq(purEnquiries.status, "OPEN")));
  const sum = answerSummary(rows.filter((r) => r.vendorStatus != null).map((r) => ({ status: r.vendorStatus ?? "", feasible: r.feasible })));
  return { enquiries: new Set(rows.map((r) => r.enquiryId)).size, ...sum };
}
