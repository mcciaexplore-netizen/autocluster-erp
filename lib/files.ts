/** Rules for uploaded files (PO copies, tax invoices). Safe to use in the browser and on the server. */

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
/** Email files kept with a record (Pratham's list, item 18): saved as they are, and only ever downloaded, never shown in the browser. */
export const EMAIL_FILE_TYPES: Record<string, string> = { eml: "message/rfc822", msg: "application/vnd.ms-outlook" };
export const EMAIL_CONTENT_TYPES = Object.values(EMAIL_FILE_TYPES);
export const ALLOWED_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", ...EMAIL_CONTENT_TYPES] as const;
export const FILE_ACCEPT = ".pdf,.jpg,.jpeg,.png,.eml,.msg,application/pdf,image/jpeg,image/png,message/rfc822,application/vnd.ms-outlook";
/** For the "drop it here" hint of the PDF / picture / email fields. */
export const FILE_HINT = "PDF, JPG, PNG or an email file (EML, MSG), up to 10 MB";
/** An email file is handed over as a download, whatever the page asks: the browser never opens it. */
export const downloadOnly = (mime: string): boolean => EMAIL_CONTENT_TYPES.includes(mime.toLowerCase());
export type FileKindName = "PO" | "INVOICE" | "BILL" | "JOB" | "CRM";

/** Storage sub-folder for each kind of file. */
export const KIND_FOLDER: Record<FileKindName, string> = { PO: "po", INVOICE: "invoice", BILL: "bill", JOB: "job", CRM: "crm" };

/** Blob folders. `local`, `preview` and `live` keep each environment's files apart. */
export const BLOB_ENVS = ["local", "preview", "live"] as const;
export type BlobEnv = (typeof BLOB_ENVS)[number];

export interface UploadedFile {
  id: string;
  name: string;
  size: number;
}

/**
 * Guesses the type from the name when the browser leaves it blank. An email file is known by its ending alone: browsers give .msg files
 * no type, or "application/octet-stream", and .eml files different ones.
 */
export function fileTypeOf(file: { name: string; type: string }): string {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (EMAIL_FILE_TYPES[ext]) return EMAIL_FILE_TYPES[ext];
  if (file.type) return file.type === "image/jpg" ? "image/jpeg" : file.type;
  return ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "";
}

/** A friendly reason the file can't be used, or null when it's fine. */
export function fileProblem(file: { name: string; type: string; size: number }): string | null {
  const type = fileTypeOf(file);
  // A file called .eml or .msg is an email file; a file that only SAYS it is one (another ending) is not accepted.
  const emailEnding = !!EMAIL_FILE_TYPES[file.name.toLowerCase().split(".").pop() ?? ""];
  if (!(ALLOWED_FILE_TYPES as readonly string[]).includes(type) || (EMAIL_CONTENT_TYPES.includes(file.type) && !emailEnding)) return "Please choose a PDF, JPG or PNG file, or an email file (EML, MSG).";
  if (file.size > MAX_FILE_BYTES) return `This file is ${formatFileSize(file.size)}. Please choose one up to 10 MB.`;
  if (file.size === 0) return "This file is empty. Please choose another one.";
  return null;
}

/** 1536 -> "1.5 KB", 2_400_000 -> "2.3 MB" */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Keeps letters, digits, dot, dash and underscore so the storage path stays tidy. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+/, "")
    .slice(-80);
  return cleaned || "file";
}

/** Storage path for a new upload, e.g. local/po/PO-123.pdf (Blob adds a random suffix). */
export function uploadPath(env: BlobEnv, kind: FileKindName, fileName: string): string {
  return `${env}/${KIND_FOLDER[kind]}/${safeFileName(fileName)}`;
}

/** Checks a path the browser asks to upload to. */
export function isValidUploadPath(path: string, env: BlobEnv): boolean {
  return new RegExp(`^${env}/(po|invoice|bill|job|crm)/[\\w.-]{1,140}$`).test(path) && !path.includes("..");
}

// ---- CRM files (enquiry attachments, certificates, NDAs): documents, pictures and CAD files, up to 50 MB -----------------------
/** CAD files are big, so CRM uploads may be larger than the 10 MB of a PO or an invoice. */
export const CRM_MAX_FILE_BYTES = 50 * 1024 * 1024;

/** What a CRM file may be, by its ending, and the content type it is stored under (browsers often leave CAD files blank). */
export const CRM_FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
  zip: "application/zip",
  step: "application/step",
  stp: "application/step",
  iges: "application/iges",
  igs: "application/iges",
  stl: "model/stl",
  dwg: "application/acad",
  dxf: "application/dxf",
  eml: "message/rfc822",
  msg: "application/vnd.ms-outlook",
};
export const CRM_ALLOWED_CONTENT_TYPES = [...new Set(Object.values(CRM_FILE_TYPES))];
export const CRM_FILE_ACCEPT = Object.keys(CRM_FILE_TYPES).map((e) => `.${e}`).join(",");
/** For the "drop it here" hint. */
export const CRM_FILE_HINT = "PDF, pictures, Word, Excel, emails (EML, MSG), ZIP, and CAD files (STEP, IGES, STL, DWG, DXF), up to 50 MB";
/** The same list, said for a drawing or design box. */
export const DRAWING_HINT = "PDF, JPG, PNG, DWG, DXF, STEP, IGES or STL, up to 50 MB";

export const fileExtension = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]{1,6})$/)?.[1] ?? "");

/** The content type a CRM file is uploaded under, or "" when its ending is not allowed. */
export function crmContentTypeOf(file: { name: string }): string {
  return CRM_FILE_TYPES[fileExtension(file.name)] ?? "";
}

/** A friendly reason a CRM file can't be used, or null when it's fine. */
export function crmFileProblem(file: { name: string; size: number }): string | null {
  const ext = fileExtension(file.name);
  if (!crmContentTypeOf(file)) return `${ext ? `A .${ext} file` : "This kind of file"} can't be uploaded. Please choose ${CRM_FILE_HINT.replace(/, up to 50 MB$/, "")}.`;
  if (file.size > CRM_MAX_FILE_BYTES) return `This file is ${formatFileSize(file.size)}. Please choose one up to 50 MB.`;
  if (file.size === 0) return "This file is empty. Please choose another one.";
  return null;
}
