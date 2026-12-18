import { describe, expect, it } from "vitest";
import { countByDocType, defaultRulesFor, validateAttachmentCounts } from "./document-rules";
import { fileLimitsFrom } from "./limits";
import {
  groupUploadedAttachments,
  isValidPendingUploadPath,
  paBlobPrefix,
  parseUploadedAttachments,
  pendingUploadPath,
  pendingUploadPrefix,
  safeUploadFileName,
} from "./client-upload";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MB = 1024 * 1024;
const options = { orgId: ORG, maxFileBytes: 10 * MB };

const upload = (docType: string, fileName: string, cashVoucherItemKey?: string, orgId = ORG) => ({
  docType,
  fileName,
  blobPathname: `${pendingUploadPrefix(orgId)}batch/${fileName}`,
  blobUrl: `https://store.private.blob.vercel-storage.com/${pendingUploadPrefix(orgId)}batch/${fileName}`,
  sizeBytes: 3_000_000,
  ...(cashVoucherItemKey ? { cashVoucherItemKey } : {}),
});

describe("client-upload attachment metadata", () => {
  it("accepts multiple PDFs whose combined size exceeds 4.5 MB when each is below the single-file limit", () => {
    const uploads = [upload("TAX_INVOICE", "invoice.pdf"), upload("APPROVAL_BUDGET", "approval.pdf")];
    const parsed = parseUploadedAttachments(JSON.stringify(uploads), options);
    expect("error" in parsed).toBe(false);
    if ("error" in parsed) return;
    expect(parsed.attachments.reduce((sum, item) => sum + item.sizeBytes, 0)).toBe(6_000_000);
    expect(validateAttachmentCounts({ rules: defaultRulesFor("PAYMENT_ADVICE"), counts: countByDocType(parsed.attachments) })).toBeNull();
  });

  it("rejects an individual file over the organisation's limit", () => {
    const tooLarge = { ...upload("TAX_INVOICE", "invoice.pdf"), sizeBytes: 10 * MB + 1 };
    expect(parseUploadedAttachments(JSON.stringify([tooLarge]), options)).toEqual({ error: "Attachment metadata is invalid." });
    // A bigger limit set by the organisation lets it through.
    expect("error" in parseUploadedAttachments(JSON.stringify([tooLarge]), { orgId: ORG, maxFileBytes: fileLimitsFrom({ maxFileMb: 20, refundTotalMb: 25 }).maxFileBytes })).toBe(false);
    expect("error" in parseUploadedAttachments(JSON.stringify([upload("TAX_INVOICE", "a.pdf")]), { orgId: ORG, maxFileBytes: fileLimitsFrom({ maxFileMb: 2, refundTotalMb: 25 }).maxFileBytes })).toBe(true);
  });

  it("accepts keyed per-row Cash Voucher bills and rejects an unkeyed one, or a key on another document", () => {
    const key = "22222222-2222-4222-8222-222222222222";
    expect("error" in parseUploadedAttachments(JSON.stringify([upload("CASH_VOUCHER_BILL", "bill.png", key)]), options)).toBe(false);
    expect(parseUploadedAttachments(JSON.stringify([upload("CASH_VOUCHER_BILL", "bill.png")]), options)).toEqual({ error: "Attachment metadata is invalid." });
    expect(parseUploadedAttachments(JSON.stringify([upload("TAX_INVOICE", "bill.png", key)]), options)).toEqual({ error: "Attachment metadata is invalid." });
  });

  it("only accepts files from the signed-in organisation's own pending folder", () => {
    expect("error" in parseUploadedAttachments(JSON.stringify([upload("TAX_INVOICE", "a.pdf", undefined, OTHER_ORG)]), options)).toBe(true);
    expect("error" in parseUploadedAttachments(JSON.stringify([{ ...upload("TAX_INVOICE", "a.pdf"), blobPathname: "pending-uploads/batch/a.pdf" }]), options)).toBe(true);
    expect("error" in parseUploadedAttachments(JSON.stringify([{ ...upload("TAX_INVOICE", "a.pdf"), blobPathname: `${pendingUploadPrefix(ORG)}../${OTHER_ORG}/a.pdf` }]), options)).toBe(true);
  });

  it("reports missing and malformed metadata", () => {
    expect(parseUploadedAttachments(null, options)).toEqual({ error: "Attachment metadata is missing." });
    expect(parseUploadedAttachments("{not json", options)).toEqual({ error: "Attachment metadata is invalid." });
    expect(parseUploadedAttachments("{}", options)).toEqual({ error: "Attachment metadata is invalid." });
  });

  it("groups uploads by document type", () => {
    const parsed = parseUploadedAttachments(JSON.stringify([upload("OTHER", "a.pdf"), upload("OTHER", "b.pdf"), upload("TAX_INVOICE", "c.pdf")]), options);
    if ("error" in parsed) throw new Error(parsed.error);
    const grouped = groupUploadedAttachments(parsed.attachments);
    expect(grouped.OTHER).toHaveLength(2);
    expect(grouped.TAX_INVOICE).toHaveLength(1);
    expect(grouped.PURCHASE_ORDER).toBeUndefined();
  });
});

describe("storage paths", () => {
  it("keeps every organisation's files under pa/<orgId>/", () => {
    expect(paBlobPrefix(ORG)).toBe(`pa/${ORG}/`);
    expect(pendingUploadPrefix(ORG)).toBe(`pa/${ORG}/pending-uploads/`);
    expect(pendingUploadPath(ORG, "batch 1", "My Bill (1).pdf")).toBe(`pa/${ORG}/pending-uploads/batch-1/My-Bill-1-.pdf`);
  });

  it("validates a path the browser asks to upload to", () => {
    expect(isValidPendingUploadPath(ORG, pendingUploadPath(ORG, "b1", "a.pdf"))).toBe(true);
    expect(isValidPendingUploadPath(ORG, pendingUploadPath(OTHER_ORG, "b1", "a.pdf"))).toBe(false);
    expect(isValidPendingUploadPath(ORG, `${pendingUploadPrefix(ORG)}b1/../../x.pdf`)).toBe(false);
    expect(isValidPendingUploadPath(ORG, `${pendingUploadPrefix(ORG)}a.pdf`)).toBe(false);
  });

  it("makes file names safe", () => {
    expect(safeUploadFileName("invoice 2026 (final).pdf")).toBe("invoice-2026-final-.pdf");
    expect(safeUploadFileName("***")).toBe("document.pdf");
    expect(safeUploadFileName("../../etc/passwd")).toBe("..-..-etc-passwd");
  });

  it("turns the organisation's size settings into bytes", () => {
    expect(fileLimitsFrom({ maxFileMb: 10, refundTotalMb: 25 })).toEqual({ maxFileBytes: 10 * MB, refundTotalBytes: 25 * MB });
  });
});
