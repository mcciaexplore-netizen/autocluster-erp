/**
 * Metadata of files the browser uploaded straight to Blob storage (pure). The browser sends a list of
 * these with the submission; the server re-verifies each against Blob storage (verify-uploaded.ts)
 * before trusting any of it. All of an organisation's files live under `pa/<orgId>/`, and an upload
 * may only be referenced from its own organisation's pending-uploads folder.
 */
import { z } from "zod";

/** Every Payment Desk file of an organisation lives under this folder. */
export function paBlobPrefix(orgId: string): string {
  return `pa/${orgId}/`;
}

/** Where a person's freshly uploaded, not yet submitted files go. */
export function pendingUploadPrefix(orgId: string): string {
  return `${paBlobPrefix(orgId)}pending-uploads/`;
}

/** Keeps letters, digits, dot, dash and underscore so the storage path stays tidy. */
export function safeUploadFileName(fileName: string): string {
  return fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "document.pdf";
}

/** The storage path for a new upload: pa/<orgId>/pending-uploads/<batch>/<safe file name>. */
export function pendingUploadPath(orgId: string, batchId: string, fileName: string): string {
  return `${pendingUploadPrefix(orgId)}${safeUploadFileName(batchId)}/${safeUploadFileName(fileName)}`;
}

/** True for a path the browser may upload to / reference: inside this organisation's pending folder, one batch folder deep, no tricks. */
export function isValidPendingUploadPath(orgId: string, pathname: string): boolean {
  if (pathname.includes("..") || pathname.length > 1024) return false;
  const prefix = pendingUploadPrefix(orgId);
  if (!pathname.startsWith(prefix)) return false;
  return /^[\w.-]+\/[\w.-]+$/.test(pathname.slice(prefix.length));
}

export interface UploadedAttachmentOptions {
  orgId: string;
  /** Largest single file in bytes (org setting maxFileMb). */
  maxFileBytes: number;
}

export function buildUploadedAttachmentSchema(options: UploadedAttachmentOptions) {
  const prefix = pendingUploadPrefix(options.orgId);
  return z
    .object({
      docType: z.string().trim().min(1).max(60),
      fileName: z.string().trim().min(1).max(255),
      blobPathname: z.string().startsWith(prefix).max(1024).refine((value) => !value.includes(".."), "Invalid file path"),
      blobUrl: z.string().url().max(2048),
      sizeBytes: z.number().int().positive().max(options.maxFileBytes),
      cashVoucherItemKey: z.string().uuid().optional(),
    })
    .superRefine((value, ctx) => {
      if (value.docType === "CASH_VOUCHER_BILL" && !value.cashVoucherItemKey) {
        ctx.addIssue({ code: "custom", path: ["cashVoucherItemKey"], message: "Cash Voucher item key is required." });
      }
      if (value.docType !== "CASH_VOUCHER_BILL" && value.cashVoucherItemKey) {
        ctx.addIssue({ code: "custom", path: ["cashVoucherItemKey"], message: "Cash Voucher item key is not allowed for this document type." });
      }
    });
}

export type UploadedAttachment = z.infer<ReturnType<typeof buildUploadedAttachmentSchema>>;

/** Parses the JSON list the browser sent (a FormData entry or a plain string). */
export function parseUploadedAttachments(value: FormDataEntryValue | null | undefined, options: UploadedAttachmentOptions) {
  if (typeof value !== "string") return { error: "Attachment metadata is missing." } as const;
  try {
    const parsed = z.array(buildUploadedAttachmentSchema(options)).safeParse(JSON.parse(value));
    if (!parsed.success) return { error: "Attachment metadata is invalid." } as const;
    return { attachments: parsed.data } as const;
  } catch {
    return { error: "Attachment metadata is invalid." } as const;
  }
}

export function groupUploadedAttachments(uploads: UploadedAttachment[]): Record<string, UploadedAttachment[]> {
  const byDocType: Record<string, UploadedAttachment[]> = {};
  for (const upload of uploads) (byDocType[upload.docType] ??= []).push(upload);
  return byDocType;
}
