import { describe, expect, it } from "vitest";
import type { RefundDocument } from "../../../db/schema-payadv";
import { contentDispositionFor, documentContentType, mergeRefundDocuments, parseDocumentIndex, refundDocumentLabel, refundDocumentPath, refundSlotLabel } from "./documents";

const doc = (type: RefundDocument["type"], fileName: string): RefundDocument => ({ type, fileName, blobPathname: `pa/o/pending-uploads/b/${fileName}`, blobUrl: `https://blob.example/${fileName}`, sizeBytes: 100 });

describe("mergeRefundDocuments", () => {
  const stored = [doc("EMAIL_COPY", "email.pdf"), doc("CANCELLED_CHEQUE", "cheque.pdf"), doc("OTHER", "a.pdf"), doc("OTHER", "b.pdf")];

  it("keeps only the stored documents the submitter ticked", () => {
    expect(mergeRefundDocuments(stored, [0, 2], []).map((d) => d.fileName)).toEqual(["email.pdf", "a.pdf"]);
    expect(mergeRefundDocuments(stored, [], [])).toEqual([]);
  });

  it("a new Email copy or Cancelled cheque replaces the stored one of its type", () => {
    const merged = mergeRefundDocuments(stored, [0, 1, 2, 3], [doc("CANCELLED_CHEQUE", "new-cheque.pdf")]);
    expect(merged.map((d) => d.fileName)).toEqual(["email.pdf", "a.pdf", "b.pdf", "new-cheque.pdf"]);
  });

  it("new Other documents are added next to the kept ones", () => {
    const merged = mergeRefundDocuments(stored, [2], [doc("OTHER", "c.pdf")]);
    expect(merged.map((d) => d.fileName)).toEqual(["a.pdf", "c.pdf"]);
  });

  it("ignores indexes that are not in the stored list: stored documents only ever come from the row", () => {
    expect(mergeRefundDocuments(stored, [99, -1, 1.5], [])).toEqual([]);
  });
});

describe("refundDocumentLabel", () => {
  it("prefers the organisation's own label, then the original's short name", () => {
    expect(refundDocumentLabel("EMAIL_COPY", [{ docType: "EMAIL_COPY", label: "E-mail copy" }])).toBe("E-mail copy");
    expect(refundDocumentLabel("EMAIL_COPY", [{ docType: "EMAIL_COPY", label: "  " }])).toBe("Email copy");
    expect(refundDocumentLabel("CANCELLED_CHEQUE")).toBe("Cancelled cheque");
    expect(refundDocumentLabel("OTHER")).toBe("Other");
    expect(refundDocumentLabel("MYSTERY")).toBe("MYSTERY");
  });

  it("shows the original's wording while the rule still has the label the system started it with", () => {
    expect(refundDocumentLabel("EMAIL_COPY", [{ docType: "EMAIL_COPY", label: "Copy of the email / request" }])).toBe("Email copy");
    expect(refundDocumentLabel("OTHER", [{ docType: "OTHER", label: "Other documents" }])).toBe("Other");
  });

  it("calls the free-for-all slot of the form Other Documents, as the original did", () => {
    expect(refundSlotLabel("OTHER")).toBe("Other Documents");
    expect(refundSlotLabel("OTHER", [{ docType: "OTHER", label: "Supporting papers" }])).toBe("Supporting papers");
    expect(refundSlotLabel("EMAIL_COPY")).toBe("Email copy");
  });
});

describe("serving a document", () => {
  it("knows the content type from the file name, PDF by default", () => {
    expect(documentContentType("a.PDF")).toBe("application/pdf");
    expect(documentContentType("scan.JPG")).toBe("image/jpeg");
    expect(documentContentType("scan.jpeg")).toBe("image/jpeg");
    expect(documentContentType("scan.png")).toBe("image/png");
    expect(documentContentType("noext")).toBe("application/pdf");
  });

  it("builds a Content-Disposition that cannot be broken by the file name", () => {
    const header = contentDispositionFor("inline", 'bad"name\r\nSet-Cookie: x=1.pdf');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.startsWith('inline; filename="')).toBe(true);
    expect(header).toContain("filename*=UTF-8''");
    expect(contentDispositionFor("attachment", "Rs ₹ 5.pdf")).toContain("filename=\"Rs _ 5.pdf\"");
  });

  it("builds the permission-checked address, never a storage link", () => {
    expect(refundDocumentPath("abc", 2)).toBe("/api/payment-desk/refunds/abc/documents/2");
  });

  it("reads a document number only when it is plain digits", () => {
    expect(parseDocumentIndex("0")).toBe(0);
    expect(parseDocumentIndex("12")).toBe(12);
    for (const bad of ["", "-1", "1.5", "1e2", "abc", "12345", " 1", "0x1"]) expect(parseDocumentIndex(bad)).toBeNull();
  });
});
