"use server";

import { head } from "@/lib/storage";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { addInvoice, findInvoice } from "@/db/invoice-writer";
import { addFollowUp, FOLLOW_UP_METHODS, logReminder, PAYMENT_MODES, recordPayment } from "@/db/payment-writer";
import { settings, tickets as ticketsTable } from "@/db/schema";
import { buildReminder, type Reminder } from "@/lib/reminders";
import { eq } from "drizzle-orm";
import { addPurchaseOrder, DuplicatePoError, findPo, registerFile, type ExistingPo } from "@/db/po-writer";
import { UserFacingError } from "@/db/quote-writer";
import { cancelTicket, moveTicketBack } from "@/db/ticket-writer";
import { allow } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";
import { BLOB_NOT_SET_MESSAGE, blobAuth, blobConfigured, blobEnv } from "@/lib/blob";
import { ALLOWED_FILE_TYPES, CRM_ALLOWED_CONTENT_TYPES, CRM_MAX_FILE_BYTES, crmFileProblem, fileProblem, isValidUploadPath, KIND_FOLDER, MAX_FILE_BYTES, type UploadedFile } from "@/lib/files";
import { getTicketDetail, type TicketDetail } from "@/lib/orders-data";
import { todayInIndia } from "@/lib/tickets";

type Result<T> = { ok: true; data: T } | { ok: false; message: string; duplicate?: ExistingPo };

const id = z.string().uuid();
const reason = z.string().trim().min(3, { message: "Please write a short reason, e.g. “Wrong PO attached”." }).max(300);

function refresh() {
  revalidatePath("/", "layout");
}

async function run<T>(perm: Permission | Permission[], fn: () => Promise<T>): Promise<Result<T>> {
  const g = await allow(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    refresh();
    return { ok: true, data };
  } catch (e) {
    if (e instanceof DuplicatePoError) return { ok: false, message: e.message, duplicate: e.existing };
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error(e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

export async function loadTicketDetail(ticketId: string): Promise<Result<TicketDetail>> {
  const g = await allow("orders.view");
  if (!g.ok) return { ok: false, message: g.message };
  const d = await getTicketDetail(ticketId);
  return d ? { ok: true, data: d } : { ok: false, message: "This ticket could not be found." };
}

export async function moveTicketBackAction(ticketId: string, why: string) {
  return run("orders.cancel", () => moveTicketBack(db, id.parse(ticketId), reason.parse(why)));
}

export async function cancelTicketAction(ticketId: string, why: string) {
  return run("orders.cancel", () => cancelTicket(db, id.parse(ticketId), reason.parse(why)));
}

// ---- files ------------------------------------------------------------------------

/** Who may attach each kind of file. */
const UPLOAD_PERMS: Record<string, Permission | Permission[]> = { PO: "orders.po", INVOICE: "orders.billing", BILL: "inventory.receive", JOB: ["planning.book", "planning.operate"], CRM: ["crm.edit", "lab.prepare", "lab.feasibility", "lab.settings", "invoicing.so", "invoicing.settings", "purchase.request", "purchase.vendors", "purchase.quotes", "purchase.grn", "purchase.emergency", "maintenance.equipment", "maintenance.calibration", "maintenance.amc", "admin.manage", "admin.request"] };

const uploadInput = z.object({
  pathname: z.string().min(1).max(200),
  fileName: z.string().trim().min(1).max(200),
  kind: z.enum(["PO", "INVOICE", "BILL", "JOB", "CRM"]),
});

/** Records a file the browser just uploaded to Blob, after checking it really is there and allowed. */
export async function registerUpload(input: z.input<typeof uploadInput>): Promise<Result<UploadedFile>> {
  const g = await allow(UPLOAD_PERMS[String(input?.kind)] ?? "orders.po");
  if (!g.ok) return { ok: false, message: g.message };
  if (!blobConfigured()) return { ok: false, message: BLOB_NOT_SET_MESSAGE };
  const parsed = uploadInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: "That upload didn't look right. Please try again." };
  const { pathname, fileName, kind } = parsed.data;
  // Blob adds a random suffix before the extension, so check the folder part only.
  const folder = `${blobEnv()}/${KIND_FOLDER[kind]}/`;
  if (!pathname.startsWith(folder) || !isValidUploadPath(pathname, blobEnv())) return { ok: false, message: "That upload didn't look right. Please try again." };
  try {
    const info = await head(pathname, blobAuth());
    if (kind === "CRM") {
      // Documents, pictures and CAD files up to 50 MB (lib/files.ts CRM_FILE_TYPES).
      const bad = crmFileProblem({ name: fileName, size: info.size });
      if (bad || !(CRM_ALLOWED_CONTENT_TYPES as readonly string[]).includes(info.contentType) || info.size > CRM_MAX_FILE_BYTES) return { ok: false, message: bad ?? "That kind of file can't be uploaded." };
    } else {
      // PDF, JPG, PNG and email files (EML, MSG) up to 10 MB; an email file is known by its ending as well as its stored type.
      const bad = fileProblem({ name: fileName, type: info.contentType, size: info.size });
      if (bad || !(ALLOWED_FILE_TYPES as readonly string[]).includes(info.contentType) || info.size > MAX_FILE_BYTES) return { ok: false, message: bad ?? "Please choose a PDF, JPG or PNG file, or an email file (EML, MSG), up to 10 MB." };
    }
    const id = await registerFile(db, { kind, blobPath: pathname, fileName, size: info.size, mime: info.contentType });
    return { ok: true, data: { id, name: fileName, size: info.size } };
  } catch (e) {
    console.error("registerUpload", e);
    return { ok: false, message: "We couldn't save that file. Please try uploading it again." };
  }
}

// ---- purchase orders ----------------------------------------------------------------

/** Live check while typing: does this customer already have this PO number? */
export async function checkPoNumber(customerId: string, poNumber: string): Promise<Result<ExistingPo | null>> {
  const g = await allow("orders.po");
  if (!g.ok) return { ok: false, message: g.message };
  if (!id.safeParse(customerId).success) return { ok: true, data: null };
  return { ok: true, data: await findPo(db, customerId, poNumber.slice(0, 100)) };
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please enter the PO date." });
const addPoInput = z.union([
  z.object({
    ticketIds: z.array(id).min(1, { message: "Please tick at least one service." }).max(100),
    existingPoId: id,
  }),
  z.object({
    ticketIds: z.array(id).min(1, { message: "Please tick at least one service." }).max(100),
    poNumber: z.string().trim().min(1, { message: "Please enter the PO number." }).max(60, { message: "Please keep the PO number under 60 characters." }),
    poDate: isoDate,
    poAmountPaise: z.number().int().positive({ message: "Please enter the PO amount." }).max(100_000_000_000),
    fileId: id.nullable(),
    notes: z.string().trim().max(500).nullable(),
  }),
]);

export async function addPoAction(input: z.input<typeof addPoInput>) {
  return run("orders.po", () => addPurchaseOrder(db, addPoInput.parse(input), todayInIndia()));
}

// ---- tax invoices ---------------------------------------------------------------------

/** Live check while typing: is this invoice number already used? Returns a message or null. */
export async function checkInvoiceNumber(invoiceNumber: string): Promise<Result<string | null>> {
  const g = await allow("orders.billing");
  if (!g.ok) return { ok: false, message: g.message };
  const used = await findInvoice(db, invoiceNumber.slice(0, 100));
  return { ok: true, data: used ? `Invoice number ${used.number} is already used (${used.company}). Please check the number.` : null };
}

const addInvoiceInput = z.object({
  ticketIds: z.array(id).min(1, { message: "Please tick at least one service." }).max(100),
  invoiceNumber: z.string().trim().min(1, { message: "Please enter the invoice number." }).max(60, { message: "Please keep the invoice number under 60 characters." }),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please enter the invoice date." }),
  amountPaise: z.number().int().positive({ message: "Please enter the invoice amount." }).max(100_000_000_000),
  creditDays: z.number().int().min(0).max(365, { message: "Credit period should be between 0 and 365 days." }),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please enter the due date." }),
  fileId: id,
});

export async function addInvoiceAction(input: z.input<typeof addInvoiceInput>) {
  return run("orders.billing", () => addInvoice(db, addInvoiceInput.parse(input), todayInIndia()));
}

// ---- payment follow-up -----------------------------------------------------------------

const optDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please check the date." })
  .nullable()
  .optional();

const paymentInput = z.object({
  invoiceId: id,
  amountPaise: z.number().int().min(0).max(100_000_000_000),
  tdsPaise: z.number().int().min(0).max(100_000_000_000),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please enter the payment date." }),
  mode: z.enum(Object.keys(PAYMENT_MODES) as [keyof typeof PAYMENT_MODES, ...(keyof typeof PAYMENT_MODES)[]], { message: "Please choose how the payment was made." }),
  reference: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export async function recordPaymentAction(input: z.input<typeof paymentInput>) {
  return run("orders.payments", () => recordPayment(db, paymentInput.parse(input), todayInIndia()));
}

const followUpInput = z.object({
  invoiceId: id,
  method: z.enum(Object.keys(FOLLOW_UP_METHODS) as [keyof typeof FOLLOW_UP_METHODS, ...(keyof typeof FOLLOW_UP_METHODS)[]], { message: "Please choose how you followed up." }),
  note: z.string().trim().min(3, { message: "Please write a short note." }).max(1000),
  promisedDate: optDate,
  nextFollowUpDate: optDate,
});

export async function addFollowUpAction(input: z.input<typeof followUpInput>) {
  return run("orders.payments", () => addFollowUp(db, followUpInput.parse(input)));
}

/** Ready-written reminder for this ticket's invoice, filled from the Settings templates. */
export async function loadReminder(ticketId: string): Promise<Result<Reminder & { invoiceId: string }>> {
  const g = await allow("orders.payments");
  if (!g.ok) return { ok: false, message: g.message };
  if (!id.safeParse(ticketId).success) return { ok: false, message: "This ticket could not be found." };
  const detail = await getTicketDetail(ticketId);
  if (!detail?.invoice) return { ok: false, message: "This service has no tax invoice yet." };
  const [[s], [c]] = await Promise.all([
    db.select().from(settings).where(eq(settings.id, 1)),
    db.select({ customerId: ticketsTable.customerId }).from(ticketsTable).where(eq(ticketsTable.id, ticketId)),
  ]);
  const contact = await db.query.customers.findFirst({ where: (cu, { eq: e }) => e(cu.id, c.customerId) });
  if (!s || !contact) return { ok: false, message: "We couldn't prepare the reminder. Please try again." };
  const inv = detail.invoice;
  const r = buildReminder({
    templates: { whatsapp: s.whatsappTemplate, emailSubject: s.emailSubjectTemplate, emailBody: s.emailBodyTemplate },
    company: contact.companyName,
    orgName: s.orgName,
    contactName: contact.pocName,
    phone: contact.pocPhone,
    email: contact.pocEmail,
    invoiceNo: inv.number,
    invoiceDate: inv.date,
    dueDate: inv.dueDate,
    leftPaise: inv.leftPaise ?? 0,
    today: todayInIndia(),
  });
  return { ok: true, data: { ...r, invoiceId: inv.id } };
}

export async function logReminderAction(invoiceId: string, channel: "WHATSAPP" | "EMAIL") {
  return run("orders.payments", () => logReminder(db, id.parse(invoiceId), channel === "EMAIL" ? "EMAIL" : "WHATSAPP"));
}
