import { describe, expect, it } from "vitest";
import { ALLOWED_FILE_TYPES, CRM_ALLOWED_CONTENT_TYPES, CRM_FILE_ACCEPT, CRM_MAX_FILE_BYTES, crmContentTypeOf, crmFileProblem, downloadOnly, FILE_ACCEPT, fileProblem, fileTypeOf, MAX_FILE_BYTES, formatFileSize, isValidUploadPath, safeFileName, uploadPath } from "./files";

describe("uploaded files", () => {
  it("accepts PDF, JPG and PNG up to 10 MB only", () => {
    expect(fileProblem({ name: "po.pdf", type: "application/pdf", size: 1000 })).toBeNull();
    expect(fileProblem({ name: "po.JPG", type: "", size: 1000 })).toBeNull();
    expect(fileProblem({ name: "po.png", type: "image/png", size: 10 * 1024 * 1024 })).toBeNull();
    expect(fileProblem({ name: "po.png", type: "image/png", size: 10 * 1024 * 1024 + 1 })).toMatch(/up to 10 MB/);
    expect(fileProblem({ name: "po.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 })).toMatch(/PDF, JPG or PNG/);
    expect(fileProblem({ name: "x.html", type: "text/html", size: 10 })).not.toBeNull();
  });
  it("takes email files (EML, MSG) on the PO, invoice, bill and job fields too: known by their ending, same 10 MB limit (Pratham's list, item 18)", () => {
    // Browsers give a .msg file no type, or a general one, and a .eml file one of several: the ending decides.
    for (const type of ["", "application/octet-stream", "message/rfc822", "application/vnd.ms-outlook"]) {
      expect(fileProblem({ name: "Quote request.eml", type, size: 5000 }), type).toBeNull();
      expect(fileProblem({ name: "Quote request.MSG", type, size: 5000 }), type).toBeNull();
    }
    expect(fileTypeOf({ name: "a.eml", type: "" })).toBe("message/rfc822");
    expect(fileTypeOf({ name: "a.msg", type: "application/octet-stream" })).toBe("application/vnd.ms-outlook");
    expect(fileProblem({ name: "mail.eml", type: "message/rfc822", size: MAX_FILE_BYTES })).toBeNull();
    expect(fileProblem({ name: "mail.eml", type: "message/rfc822", size: MAX_FILE_BYTES + 1 })).toMatch(/up to 10 MB/);
    expect(fileProblem({ name: "mail.msg", type: "", size: 0 })).toMatch(/empty/);
    // A file that only SAYS it is an email is not one; other documents stay refused.
    expect(fileProblem({ name: "run.exe", type: "message/rfc822", size: 10 })).toMatch(/PDF, JPG or PNG/);
    expect(fileProblem({ name: "page.html", type: "application/vnd.ms-outlook", size: 10 })).not.toBeNull();
    expect(fileProblem({ name: "notes.docx", type: "", size: 10 })).not.toBeNull();
    expect(fileProblem({ name: "po.pdf", type: "application/pdf", size: 10 })).toBeNull();
    // What the upload ticket, the server check and the file picker allow.
    expect(ALLOWED_FILE_TYPES).toEqual(expect.arrayContaining(["application/pdf", "image/jpeg", "image/png", "message/rfc822", "application/vnd.ms-outlook"]));
    expect(FILE_ACCEPT).toContain(".eml");
    expect(FILE_ACCEPT).toContain(".msg");
  });
  it("hands an email file over as a download only, never to be opened in the browser", () => {
    expect(downloadOnly("message/rfc822")).toBe(true);
    expect(downloadOnly("application/vnd.ms-outlook")).toBe(true);
    expect(downloadOnly("Message/RFC822")).toBe(true);
    for (const shown of ["application/pdf", "image/png", "image/jpeg"]) expect(downloadOnly(shown)).toBe(false);
  });
  it("keeps storage paths tidy and inside the right folder", () => {
    expect(safeFileName("PO 4500/12 (final).pdf")).toBe("PO-4500-12-final-.pdf");
    expect(uploadPath("local", "PO", "../../etc/passwd")).toBe("local/po/etc-passwd");
    expect(isValidUploadPath("local/po/PO-1-AbC123.pdf", "local")).toBe(true);
    expect(isValidUploadPath("live/po/PO-1.pdf", "local")).toBe(false);
    expect(isValidUploadPath("local/po/../x.pdf", "local")).toBe(false);
    expect(isValidUploadPath("local/other/x.pdf", "local")).toBe(false);
  });
  it("formats sizes", () => {
    expect(formatFileSize(21911)).toBe("21 KB");
    expect(formatFileSize(2_400_000)).toBe("2.3 MB");
  });
});

describe("CRM files (enquiry attachments, certificates, NDAs)", () => {
  it("accepts CAD files, documents, pictures and emails", () => {
    for (const name of ["part.STEP", "part.stp", "shape.iges", "shape.igs", "mesh.stl", "drawing.pdf", "po.docx", "sheet.xlsx", "photo.JPG", "mail.eml", "mail.msg", "data.csv", "all.zip"]) {
      expect(crmFileProblem({ name, size: 1000 }), name).toBeNull();
    }
    expect(crmContentTypeOf({ name: "Part.STEP" })).toBe("application/step");
    expect(CRM_FILE_ACCEPT).toContain(".step");
    expect(CRM_FILE_ACCEPT).toContain(".eml");
    expect(CRM_ALLOWED_CONTENT_TYPES).toContain("model/stl");
  });
  it("refuses programs and web pages, empty files, and anything over 50 MB, in plain words", () => {
    for (const name of ["Part.DWG", "part.dxf", "part.pdf", "part.jpg", "part.png", "part.igs", "part.stl", "part.stp"]) expect(crmFileProblem({ name, size: 1000 }), name).toBeNull();
    expect(crmFileProblem({ name: "setup.exe", size: 1000 })).toMatch(/^A \.exe file can't be uploaded\. Please choose PDF.*DWG, DXF/);
    for (const name of ["setup.exe", "page.html", "script.js", "noending"]) expect(crmFileProblem({ name, size: 1000 }), name).toMatch(/can't be uploaded/);
    expect(crmFileProblem({ name: "a.pdf", size: 0 })).toMatch(/empty/);
    expect(crmFileProblem({ name: "a.stl", size: CRM_MAX_FILE_BYTES })).toBeNull();
    expect(crmFileProblem({ name: "a.stl", size: CRM_MAX_FILE_BYTES + 1 })).toMatch(/50 MB/);
  });
  it("keeps CRM uploads in their own folder", () => {
    expect(uploadPath("local", "CRM", "Drawing 1.step")).toMatch(/^local\/crm\//);
    expect(isValidUploadPath("local/crm/Drawing-1-AbC123.step", "local")).toBe(true);
    expect(isValidUploadPath("live/crm/x.step", "local")).toBe(false);
  });
});
