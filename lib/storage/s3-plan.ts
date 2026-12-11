/**
 * The browser-upload "ticket" when files live in Amazon S3. Shared by the server (lib/storage/s3.ts) and the
 * browser (lib/storage/client.ts); no library imports, so it is safe in both.
 *
 * The app's upload routes are unchanged: they still answer `{ type: "blob.generate-client-token", clientToken }`.
 * With S3 the clientToken is `s3:` + JSON of one of these, which is how the browser learns which flow to use.
 */

export const S3_TICKET_PREFIX = "s3:";

/** What the browser adds to its second ticket request (S3 only): the file's real size and type, which S3 then enforces. */
export interface S3FileInfo {
  size: number;
  contentType: string;
}

/** First answer: S3 needs the file's size and type before it can sign anything; ask again with `payload.s3File`. */
export interface S3DescribeTicket {
  v: 1;
  step: "describe";
}

interface S3TicketResult {
  /** The final key (with the random suffix when the server asked for one). */
  pathname: string;
  /** Stable, non-public identifier (`s3://bucket/key`); the same string head() returns. */
  url: string;
  contentType: string;
}

/** One PUT of the whole file. Content-Type and Content-Length are signed, so S3 refuses anything else. */
export interface S3PutTicket extends S3TicketResult {
  v: 1;
  step: "put";
  uploadUrl: string;
  headers: Record<string, string>;
}

/** A multipart upload already started by the server: PUT each part (exact sizes, signed), then POST the completion. */
export interface S3MultipartTicket extends S3TicketResult {
  v: 1;
  step: "multipart";
  partSize: number;
  /** One signed URL per part, in order (part 1 first). */
  partUrls: string[];
  completeUrl: string;
  completeHeaders: Record<string, string>;
  abortUrl: string;
}

/** Website attachments (generateClientTokenFromReadWriteToken): a presigned POST form, size capped by S3's policy. */
export interface S3PostTicket {
  v: 1;
  step: "post";
  pathname: string;
  url: string;
  uploadUrl: string;
  fields: Record<string, string>;
}

export type S3Ticket = S3DescribeTicket | S3PutTicket | S3MultipartTicket | S3PostTicket;

export function encodeS3Ticket(ticket: S3Ticket): string {
  return S3_TICKET_PREFIX + JSON.stringify(ticket);
}

export function decodeS3Ticket(clientToken: unknown): S3Ticket | null {
  if (typeof clientToken !== "string" || !clientToken.startsWith(S3_TICKET_PREFIX)) return null;
  try {
    const t = JSON.parse(clientToken.slice(S3_TICKET_PREFIX.length)) as S3Ticket;
    return t && t.v === 1 ? t : null;
  } catch {
    return null;
  }
}
