/**
 * Pure helpers for serving an attachment (port of the original lib/advice/attachment-access.ts, minus the
 * role rules, which live in lib/payadv/access/request-scope.ts).
 */

/**
 * A Content-Disposition value that keeps the original file name, including non-ASCII names (RFC 6266 filename*),
 * without letting quotes or line breaks in a stored name break the header.
 */
export function contentDisposition(kind: "inline" | "attachment", fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** The content type of an attachment by its file name (the same three kinds the upload rules allow: PDF, JPEG, PNG). */
export function attachmentContentType(fileName: string): string {
  if (/\.jpe?g$/i.test(fileName)) return "image/jpeg";
  if (/\.png$/i.test(fileName)) return "image/png";
  return "application/pdf";
}

export const isImageFile = (fileName: string) => /\.(jpe?g|png)$/i.test(fileName);

/**
 * The permissions that open the door to a request's PDF or an attachment: everyone who may be connected to a request holds one
 * (the submitter, the authority, a team viewer, an approval level, Finance). Which requests are behind the door is
 * `canViewRequest`; anyone else, and every id of another organisation, gets "not found".
 */
export const REQUEST_FILE_PERMISSIONS = ["view.own", "submit.create", "view.branch", "view.department", "authority.act", "approval.act", "finance.view"] as const;
