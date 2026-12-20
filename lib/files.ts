/** Rules for uploaded files (PO copies, tax invoices). Safe to use in the browser and on the server. */

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const FILE_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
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

/** Guesses the type from the name when the browser leaves it blank. */
export function fileTypeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type === "image/jpg" ? "image/jpeg" : file.type;
  const ext = file.name.toLowerCase().split(".").pop();
  return ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "";
}

/** A friendly reason the file can't be used, or null when it's fine. */
export function fileProblem(file: { name: string; type: string; size: number }): string | null {
  if (!(ALLOWED_FILE_TYPES as readonly string[]).includes(fileTypeOf(file))) return "Please choose a PDF, JPG or PNG file.";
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
  eml: "message/rfc822",
  msg: "application/vnd.ms-outlook",
};
export const CRM_ALLOWED_CONTENT_TYPES = [...new Set(Object.values(CRM_FILE_TYPES))];
export const CRM_FILE_ACCEPT = Object.keys(CRM_FILE_TYPES).map((e) => `.${e}`).join(",");
/** For the "drop it here" hint. */
export const CRM_FILE_HINT = "PDF, pictures, Word, Excel, emails (EML, MSG), ZIP, and CAD files (STEP, IGES, STL), up to 50 MB";

export const fileExtension = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]{1,6})$/)?.[1] ?? "");

/** The content type a CRM file is uploaded under, or "" when its ending is not allowed. */
export function crmContentTypeOf(file: { name: string }): string {
  return CRM_FILE_TYPES[fileExtension(file.name)] ?? "";
}

/** A friendly reason a CRM file can't be used, or null when it's fine. */
export function crmFileProblem(file: { name: string; size: number }): string | null {
  if (!crmContentTypeOf(file)) return `This kind of file can't be uploaded. Please choose ${CRM_FILE_HINT.replace(/, up to 50 MB$/, "")}.`;
  if (file.size > CRM_MAX_FILE_BYTES) return `This file is ${formatFileSize(file.size)}. Please choose one up to 50 MB.`;
  if (file.size === 0) return "This file is empty. Please choose another one.";
  return null;
}
