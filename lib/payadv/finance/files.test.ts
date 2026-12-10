import { describe, expect, it } from "vitest";
import { attachmentContentType, contentDisposition, isImageFile, REQUEST_FILE_PERMISSIONS } from "./files";

describe("contentDisposition", () => {
  it("keeps a plain name and encodes it for modern clients", () => {
    expect(contentDisposition("inline", "bill.pdf")).toBe(`inline; filename="bill.pdf"; filename*=UTF-8''bill.pdf`);
    expect(contentDisposition("attachment", "my bill.pdf")).toBe(`attachment; filename="my bill.pdf"; filename*=UTF-8''my%20bill.pdf`);
  });

  it("keeps a non-ASCII name in filename* and gives old clients an ASCII fallback", () => {
    const value = contentDisposition("inline", "बिल.pdf");
    expect(value).toContain('filename="___.pdf"');
    expect(value).toContain(`filename*=UTF-8''${encodeURIComponent("बिल.pdf")}`);
  });

  it("a quote, a backslash or a line break in a stored name cannot break the header", () => {
    const value = contentDisposition("attachment", 'a"b\\c\r\nSet-Cookie: x=1.pdf');
    expect(value).not.toMatch(/[\r\n]/);
    expect(value.split("\r").length).toBe(1);
    const fallback = /filename="([^"]*)"/.exec(value);
    expect(fallback?.[1]).toBe("a_b_c__Set-Cookie: x=1.pdf");
    expect(value).toContain("%0D%0A");
  });
});

describe("attachmentContentType", () => {
  it("goes by the file name: PDF, JPEG and PNG are the only uploads allowed", () => {
    expect(attachmentContentType("a.pdf")).toBe("application/pdf");
    expect(attachmentContentType("a.PDF")).toBe("application/pdf");
    expect(attachmentContentType("a.jpg")).toBe("image/jpeg");
    expect(attachmentContentType("a.JPEG")).toBe("image/jpeg");
    expect(attachmentContentType("a.png")).toBe("image/png");
    expect(attachmentContentType("a.html")).toBe("application/pdf");
  });

  it("tells images from documents", () => {
    expect(isImageFile("scan.PNG")).toBe(true);
    expect(isImageFile("scan.jpeg")).toBe(true);
    expect(isImageFile("scan.pdf")).toBe(false);
    expect(isImageFile("png")).toBe(false);
  });
});

describe("REQUEST_FILE_PERMISSIONS", () => {
  it("opens the door to everyone connected to a request, and nobody else", () => {
    expect([...REQUEST_FILE_PERMISSIONS]).toEqual(["view.own", "submit.create", "view.branch", "view.department", "authority.act", "approval.act", "finance.view"]);
    expect(REQUEST_FILE_PERMISSIONS).not.toContain("org.manage" as never);
  });
});
