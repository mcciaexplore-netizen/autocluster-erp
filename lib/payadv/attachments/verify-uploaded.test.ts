import { describe, expect, it } from "vitest";
import { signatureMatches, verifyUploadedAttachments, type BlobInspector, type BlobMetadata } from "./verify-uploaded";

const MB = 1024 * 1024;
const bytes = (...values: number[]) => new Uint8Array(values);
const PDF = bytes(...Buffer.from("%PDF-1.7"));
const PNG = bytes(137, 80, 78, 71, 13, 10, 26, 10);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46);

type Stored = { meta: BlobMetadata; head: Uint8Array };

function inspectorFor(files: Record<string, Stored>, failRead = false): BlobInspector {
  return {
    async head(pathname) {
      const file = files[pathname];
      if (!file) throw new Error("not found");
      return file.meta;
    },
    async firstBytes(pathname, count) {
      if (failRead) throw new Error("unreadable");
      return files[pathname].head.slice(0, count);
    },
  };
}

const upload = (name: string, over: Partial<{ blobPathname: string; blobUrl: string; sizeBytes: number }> = {}) => ({
  fileName: name,
  blobPathname: `pa/org/pending-uploads/b/${name}`,
  blobUrl: `https://blob.example/pa/org/pending-uploads/b/${name}`,
  sizeBytes: 1000,
  ...over,
});
const stored = (u: ReturnType<typeof upload>, contentType: string, head: Uint8Array, size = u.sizeBytes): Stored => ({
  meta: { pathname: u.blobPathname, url: u.blobUrl, size, contentType },
  head,
});

const options = { maxFileBytes: 10 * MB };

describe("signatureMatches", () => {
  it("recognises the first bytes of a PDF, a JPEG and a PNG, and refuses anything else", () => {
    expect(signatureMatches("application/pdf", PDF)).toBe(true);
    expect(signatureMatches("image/jpeg", JPEG)).toBe(true);
    expect(signatureMatches("image/png", PNG)).toBe(true);
    expect(signatureMatches("application/pdf", PNG)).toBe(false);
    expect(signatureMatches("image/png", PDF)).toBe(false);
    expect(signatureMatches("image/jpeg", bytes(0xff, 0xd8))).toBe(false);
    expect(signatureMatches("image/png", bytes(137, 80, 78, 71))).toBe(false);
    expect(signatureMatches("text/html", PDF)).toBe(false);
  });
});

describe("verifyUploadedAttachments", () => {
  it("accepts genuine PDF, JPEG and PNG files", async () => {
    const a = upload("a.pdf");
    const b = upload("b.jpg");
    const c = upload("c.png");
    const inspector = inspectorFor({
      [a.blobPathname]: stored(a, "application/pdf", PDF),
      [b.blobPathname]: stored(b, "image/jpeg", JPEG),
      [c.blobPathname]: stored(c, "image/png", PNG),
    });
    expect(await verifyUploadedAttachments([a, b, c], inspector, options)).toBeNull();
  });

  it("accepts an empty list", async () => {
    expect(await verifyUploadedAttachments([], inspectorFor({}), options)).toBeNull();
  });

  it("refuses a renamed file whose first bytes are not those of its declared type", async () => {
    const a = upload("fake.pdf");
    const inspector = inspectorFor({ [a.blobPathname]: stored(a, "application/pdf", bytes(...Buffer.from("<html>"))) });
    expect(await verifyUploadedAttachments([a], inspector, options)).toBe('"fake.pdf" is not a valid PDF file.');
    const b = upload("fake.png");
    expect(await verifyUploadedAttachments([b], inspectorFor({ [b.blobPathname]: stored(b, "image/png", PDF) }), options)).toBe('"fake.png" is not a valid image file.');
  });

  it("refuses a file that is not in storage, or cannot be read", async () => {
    const a = upload("a.pdf");
    expect(await verifyUploadedAttachments([a], inspectorFor({}), options)).toBe('Could not verify the uploaded file "a.pdf". Please attach it again.');
    const inspector = inspectorFor({ [a.blobPathname]: stored(a, "application/pdf", PDF) }, true);
    expect(await verifyUploadedAttachments([a], inspector, options)).toBe('Could not verify the uploaded file "a.pdf". Please attach it again.');
  });

  it("refuses when the browser's claimed size, link or path differ from what is stored", async () => {
    const a = upload("a.pdf");
    const bigger = inspectorFor({ [a.blobPathname]: stored(a, "application/pdf", PDF, 2000) });
    expect(await verifyUploadedAttachments([a], bigger, options)).toBe('Uploaded file metadata for "a.pdf" does not match Blob storage.');
    const otherUrl = inspectorFor({ [a.blobPathname]: { meta: { pathname: a.blobPathname, url: "https://elsewhere/x", size: a.sizeBytes, contentType: "application/pdf" }, head: PDF } });
    expect(await verifyUploadedAttachments([a], otherUrl, options)).toContain("does not match Blob storage");
  });

  it("refuses a type that is not allowed, and a file over the organisation's size limit", async () => {
    const a = upload("a.png");
    const inspector = inspectorFor({ [a.blobPathname]: stored(a, "image/png", PNG) });
    expect(await verifyUploadedAttachments([a], inspector, { ...options, allowImages: false })).toBe('"a.png" must be a PDF no larger than 10 MB.');
    expect(await verifyUploadedAttachments([a], inspector, { maxFileBytes: 500 })).toContain('"a.png" must be a PDF, JPEG, or PNG no larger than');
    const text = upload("a.txt");
    expect(await verifyUploadedAttachments([text], inspectorFor({ [text.blobPathname]: stored(text, "text/plain", PDF) }), options)).toContain("must be a PDF, JPEG, or PNG");
  });

  it("states the organisation's limit in the message", async () => {
    const a = upload("big.pdf", { sizeBytes: 3 * MB });
    const inspector = inspectorFor({ [a.blobPathname]: stored(a, "application/pdf", PDF) });
    expect(await verifyUploadedAttachments([a], inspector, { maxFileBytes: 2 * MB })).toBe('"big.pdf" must be a PDF, JPEG, or PNG no larger than 2 MB.');
  });

  it("refuses a file outside the organisation's storage folder before looking at it", async () => {
    const a = upload("a.pdf", { blobPathname: "pa/other-org/pending-uploads/b/a.pdf" });
    let looked = false;
    const inspector: BlobInspector = { head: async () => ((looked = true), stored(a, "application/pdf", PDF).meta), firstBytes: async () => PDF };
    const message = await verifyUploadedAttachments([a], inspector, { ...options, pathPrefix: "pa/org/" });
    expect(message).toContain("not in your organisation's storage");
    expect(looked).toBe(false);
  });

  it("stops at the first bad file", async () => {
    const good = upload("good.pdf");
    const bad = upload("bad.pdf");
    const inspector = inspectorFor({ [good.blobPathname]: stored(good, "application/pdf", PDF), [bad.blobPathname]: stored(bad, "application/pdf", PNG) });
    expect(await verifyUploadedAttachments([good, bad], inspector, options)).toBe('"bad.pdf" is not a valid PDF file.');
  });
});
