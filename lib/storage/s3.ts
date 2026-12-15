/**
 * Amazon S3 branch of the file-storage layer (STORAGE_PROVIDER=s3). Same function names and result shapes as
 * @vercel/blob, so callers don't change. Every object is private: nothing is ever made public, and the only links
 * handed out are short-lived presigned upload links.
 *
 * Settings: S3_BUCKET (required), S3_REGION (default ap-south-1). Credentials come from the standard AWS chain:
 * the instance / task role on AWS, or AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY when set. S3_ENDPOINT is only for
 * testing against MinIO / LocalStack (lib/storage/s3.minio.test.ts); leave it empty on AWS.
 *
 * Identifiers: `pathname` is the object key (with the live/preview/local folder in front, as today) and `url` is
 * `s3://<bucket>/<key>`: never a public address, only a stable string callers compare and store.
 *
 * Browser uploads keep the Blob ticket protocol (see lib/storage/s3-plan.ts):
 *   1. the browser asks the app's upload route for a ticket exactly as @vercel/blob/client does;
 *   2. the S3 answer is "describe": the browser asks again with the file's size and type (`payload.s3File`);
 *   3. the route's own onBeforeGenerateToken checks run both times; the second answer carries presigned links whose
 *      Content-Type and Content-Length are signed, so S3 itself enforces the type and size limits.
 * The bucket needs CORS for the app's origin (PUT, POST, DELETE; headers content-type, if-none-match; expose ETag)
 * and a lifecycle rule that aborts incomplete multipart uploads after a day.
 */
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { del as blobDel, get as blobGet, GetBlobResult, head as blobHead, HeadBlobResult, put as blobPut } from "@vercel/blob";
import type { generateClientTokenFromReadWriteToken as blobClientToken, handleUpload as blobHandleUpload } from "@vercel/blob/client";
import { s3Bucket, s3Endpoint, s3Region } from "./provider";
import { encodeS3Ticket, type S3FileInfo } from "./s3-plan";

type PutResult = Awaited<ReturnType<typeof blobPut>>;
type HandleUploadResult = Awaited<ReturnType<typeof blobHandleUpload>>;

const MiB = 1024 * 1024;
/** S3's limit for a single PUT. */
const MAX_SINGLE_PUT = 5 * 1024 * MiB;
/** Largest presign lifetime S3 accepts (7 days). */
const MAX_PRESIGN_SECONDS = 7 * 24 * 60 * 60;

let cached: { region: string; endpoint: string | undefined; client: S3Client } | null = null;

/**
 * One client per region. No checksum on presigned requests: the browser can't add the SDK's checksum headers.
 * S3_ENDPOINT (tests with MinIO / LocalStack only) points it at another server, with path-style addresses.
 */
export function s3Client(): S3Client {
  const region = s3Region();
  const endpoint = s3Endpoint();
  if (!cached || cached.region !== region || cached.endpoint !== endpoint) {
    cached = {
      region,
      endpoint,
      client: new S3Client({
        region,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      }),
    };
  }
  return cached.client;
}

function bucket(): string {
  const b = s3Bucket();
  if (!b) throw new Error("File storage isn't set up yet (S3_BUCKET is missing).");
  return b;
}

/** The non-public identifier callers keep as `url`. */
export function s3Url(key: string, b: string = bucket()): string {
  return `s3://${b}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** A pathname, or an `s3://` url from this bucket, as an object key. */
export function keyOf(urlOrPathname: string): string {
  if (urlOrPathname.startsWith("s3://")) {
    const rest = urlOrPathname.slice(5);
    const slash = rest.indexOf("/");
    const b = slash < 0 ? rest : rest.slice(0, slash);
    if (b !== bucket()) throw new Error("That file is in a different storage bucket.");
    return rest.slice(slash + 1).split("/").map(decodeURIComponent).join("/");
  }
  if (/^https?:\/\//i.test(urlOrPathname)) throw new Error("A web address can't be read from S3 storage; use the file's pathname.");
  return urlOrPathname.replace(/^\/+/, "");
}

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Like Blob's random suffix: `folder/name-<random>.ext`. */
export function withRandomSuffix(pathname: string): string {
  const suffix = Array.from(randomBytes(24), (b) => ALNUM[b % ALNUM.length]).join("");
  const slash = pathname.lastIndexOf("/");
  const dot = pathname.lastIndexOf(".");
  return dot > slash + 1 ? `${pathname.slice(0, dot)}-${suffix}${pathname.slice(dot)}` : `${pathname}-${suffix}`;
}

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  webm: "audio/webm",
  ogg: "audio/ogg",
  mp4: "video/mp4",
};

/** The type to store: the one given, else from the extension (as Blob does), else octet-stream. */
export function contentTypeFor(pathname: string, given?: string | null): string {
  if (given && given.trim()) return given.trim();
  return TYPES[pathname.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ""] ?? "application/octet-stream";
}

function basename(key: string): string {
  return key.slice(key.lastIndexOf("/") + 1);
}

function disposition(key: string): string {
  return `attachment; filename="${basename(key).replace(/"/g, "")}"`;
}

function statusOf(e: unknown): number | undefined {
  return (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

function isNotFound(e: unknown): boolean {
  const name = (e as { name?: string })?.name;
  return statusOf(e) === 404 || name === "NoSuchKey" || name === "NotFound";
}

const ALREADY_EXISTS = "This file already exists in storage. Use allowOverwrite: true to replace it, or addRandomSuffix: true for a unique name.";

async function toBody(body: Parameters<typeof blobPut>[1]): Promise<Buffer | string | Uint8Array> {
  if (typeof body === "string" || body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (typeof Blob !== "undefined" && body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  if (body instanceof Readable) {
    const chunks: Buffer[] = [];
    for await (const c of body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    return Buffer.concat(chunks);
  }
  // A web ReadableStream: S3 needs the length up front, so read it whole.
  return Buffer.from(await new Response(body as ReadableStream).arrayBuffer());
}

/** Server-side upload (scripts, Approvals chunks). Honours addRandomSuffix, allowOverwrite (default false, as Blob) and contentType. */
export const s3Put = (async (pathname, body, options) => {
  const b = bucket();
  const key = options?.addRandomSuffix ? withRandomSuffix(keyOf(pathname)) : keyOf(pathname);
  const contentType = contentTypeFor(key, options?.contentType);
  try {
    const res = await s3Client().send(
      new PutObjectCommand({ Bucket: b, Key: key, Body: await toBody(body), ContentType: contentType, ...(options?.allowOverwrite ? {} : { IfNoneMatch: "*" }) }),
    );
    const url = s3Url(key, b);
    return { url, downloadUrl: url, pathname: key, contentType, contentDisposition: disposition(key), etag: res.ETag ?? "" } satisfies PutResult;
  } catch (e) {
    if (statusOf(e) === 412) throw new Error(ALREADY_EXISTS);
    throw e;
  }
}) as typeof blobPut;

/** Reads a file: `{ statusCode: 200, stream, blob }`, a 304 when ifNoneMatch matches, or null when it doesn't exist (as Blob). */
export const s3Get = (async (urlOrPathname, options) => {
  const b = bucket();
  const key = keyOf(urlOrPathname);
  const url = s3Url(key, b);
  try {
    const res = await s3Client().send(new GetObjectCommand({ Bucket: b, Key: key, IfNoneMatch: options?.ifNoneMatch }), { abortSignal: options?.abortSignal });
    if (!res.Body) throw new Error("Storage returned no file body.");
    const contentType = res.ContentType || contentTypeFor(key);
    const size = Number(res.ContentLength ?? 0);
    const headers = new Headers({ "content-type": contentType, "content-length": String(size) });
    if (res.ETag) headers.set("etag", res.ETag);
    if (res.LastModified) headers.set("last-modified", res.LastModified.toUTCString());
    return {
      statusCode: 200,
      stream: res.Body.transformToWebStream() as ReadableStream<Uint8Array>,
      headers,
      blob: {
        url,
        downloadUrl: url,
        pathname: key,
        contentType,
        contentDisposition: res.ContentDisposition || disposition(key),
        cacheControl: res.CacheControl || "",
        size,
        uploadedAt: res.LastModified ?? new Date(),
        etag: res.ETag ?? "",
      },
    } satisfies GetBlobResult;
  } catch (e) {
    if (statusOf(e) === 304) {
      return {
        statusCode: 304,
        stream: null,
        headers: new Headers(),
        blob: { url, downloadUrl: url, pathname: key, contentType: null, contentDisposition: "", cacheControl: "", size: null, uploadedAt: new Date(), etag: options?.ifNoneMatch ?? "" },
      } satisfies GetBlobResult;
    }
    if (isNotFound(e)) return null;
    throw e;
  }
}) as typeof blobGet;

/** A file's details. Throws when it doesn't exist (as Blob). */
export const s3Head = (async (urlOrPathname, options) => {
  const b = bucket();
  const key = keyOf(urlOrPathname);
  try {
    const res = await s3Client().send(new HeadObjectCommand({ Bucket: b, Key: key }), { abortSignal: options?.abortSignal });
    const url = s3Url(key, b);
    return {
      size: Number(res.ContentLength ?? 0),
      uploadedAt: res.LastModified ?? new Date(),
      pathname: key,
      contentType: res.ContentType || contentTypeFor(key),
      contentDisposition: res.ContentDisposition || disposition(key),
      url,
      downloadUrl: url,
      cacheControl: res.CacheControl || "",
      etag: res.ETag ?? "",
    } satisfies HeadBlobResult;
  } catch (e) {
    if (isNotFound(e)) throw new Error(`The file "${key}" was not found in storage.`);
    throw e;
  }
}) as typeof blobHead;

/** Deletes one file or many (a missing file is not an error, as Blob). */
export const s3Del = (async (urlOrPathname, options) => {
  const b = bucket();
  const keys = (Array.isArray(urlOrPathname) ? urlOrPathname : [urlOrPathname]).map(keyOf);
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    const res = await s3Client().send(
      new DeleteObjectsCommand({ Bucket: b, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
      { abortSignal: options?.abortSignal },
    );
    const failed = (res.Errors ?? []).filter((e) => e.Code !== "NoSuchKey");
    if (failed.length) throw new Error(`Could not delete ${failed.length} file(s) from storage: ${failed[0].Code ?? "error"}.`);
  }
}) as typeof blobDel;

// ---- Browser upload tickets -------------------------------------------------------------------------------------

function expiresIn(validUntil: number | undefined, now = Date.now()): number {
  const ms = (validUntil ?? now + 60 * 60 * 1000) - now;
  return Math.max(1, Math.min(MAX_PRESIGN_SECONDS, Math.floor(ms / 1000)));
}

/** Blob's allowedContentTypes rules: exact type, `type/*`, or `*\/*`. Parameters (";charset=...") are ignored. */
export function contentTypeAllowed(contentType: string, allowed: string[] | undefined): boolean {
  if (!allowed?.length) return true;
  const ct = contentType.split(";")[0].trim().toLowerCase();
  return allowed.some((a) => {
    const rule = a.split(";")[0].trim().toLowerCase();
    if (rule === "*/*" || rule === ct) return true;
    return rule.endsWith("/*") && ct.startsWith(rule.slice(0, -1));
  });
}

function parseFileInfo(value: unknown): S3FileInfo | null {
  const v = value as Partial<S3FileInfo> | null | undefined;
  if (!v || typeof v !== "object") return null;
  const size = Number(v.size);
  if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid upload request.");
  return { size, contentType: typeof v.contentType === "string" ? v.contentType.slice(0, 255) : "" };
}

/** The part size for a multipart upload: at least 8 MB, and few enough parts (S3 allows 10,000). */
export function partSizeFor(size: number): number {
  return Math.max(8 * MiB, Math.ceil(size / 10_000 / MiB) * MiB);
}

/** Presign options: the lifetime, and the headers S3 must see exactly as signed. */
const signing = (seconds: number, headers: string[]) => ({ expiresIn: seconds, signableHeaders: new Set(headers) });

/**
 * The S3 version of handleUpload. The caller's onBeforeGenerateToken runs on every ticket request and its limits
 * (allowedContentTypes, maximumSizeInBytes, validUntil, addRandomSuffix, allowOverwrite) are applied here.
 * Upload-completed callbacks are a Vercel Blob feature and are refused (the app doesn't use them).
 */
export const s3HandleUpload = (async ({ body, onBeforeGenerateToken }) => {
  if (body.type !== "blob.generate-client-token") throw new Error("Upload callbacks aren't used with S3 storage.");
  const payload = body.payload as typeof body.payload & { s3File?: unknown };
  const { pathname, clientPayload, multipart } = payload;
  const opts = await onBeforeGenerateToken(pathname, clientPayload ?? null, !!multipart);
  const file = parseFileInfo(payload.s3File);
  if (!file) return { type: body.type, clientToken: encodeS3Ticket({ v: 1, step: "describe" }) };

  const b = bucket();
  const contentType = contentTypeFor(pathname, file.contentType);
  if (!contentTypeAllowed(contentType, opts.allowedContentTypes)) throw new Error(`Content type mismatch, ${contentType} is not allowed.`);
  if (opts.maximumSizeInBytes !== undefined && file.size > opts.maximumSizeInBytes) throw new Error(`File is too large (the limit is ${opts.maximumSizeInBytes} bytes).`);
  const key = opts.addRandomSuffix ? withRandomSuffix(keyOf(pathname)) : keyOf(pathname);
  const seconds = expiresIn(opts.validUntil);
  const noOverwrite = !opts.allowOverwrite;
  const url = s3Url(key, b);
  const partSize = partSizeFor(file.size);

  if ((!multipart || file.size <= partSize) && file.size <= MAX_SINGLE_PUT) {
    const uploadUrl = await getSignedUrl(
      s3Client(),
      new PutObjectCommand({ Bucket: b, Key: key, ContentType: contentType, ContentLength: file.size, ...(noOverwrite ? { IfNoneMatch: "*" } : {}) }),
      signing(seconds, ["content-type", "content-length", ...(noOverwrite ? ["if-none-match"] : [])]),
    );
    const headers: Record<string, string> = { "content-type": contentType, ...(noOverwrite ? { "if-none-match": "*" } : {}) };
    return { type: body.type, clientToken: encodeS3Ticket({ v: 1, step: "put", pathname: key, url, contentType, uploadUrl, headers }) };
  }

  if (noOverwrite) {
    const exists = await s3Client()
      .send(new HeadObjectCommand({ Bucket: b, Key: key }))
      .then(() => true)
      .catch((e) => (isNotFound(e) ? false : Promise.reject(e)));
    if (exists) throw new Error(ALREADY_EXISTS);
  }
  const created = await s3Client().send(new CreateMultipartUploadCommand({ Bucket: b, Key: key, ContentType: contentType }));
  const UploadId = created.UploadId;
  if (!UploadId) throw new Error("Storage did not start the upload.");
  const count = Math.ceil(file.size / partSize);
  const partUrls = await Promise.all(
    Array.from({ length: count }, (_, i) => {
      const length = i === count - 1 ? file.size - partSize * (count - 1) : partSize;
      return getSignedUrl(s3Client(), new UploadPartCommand({ Bucket: b, Key: key, UploadId, PartNumber: i + 1, ContentLength: length }), signing(seconds, ["content-length"]));
    }),
  );
  const completeUrl = await getSignedUrl(
    s3Client(),
    new CompleteMultipartUploadCommand({ Bucket: b, Key: key, UploadId, ...(noOverwrite ? { IfNoneMatch: "*" } : {}) }),
    signing(seconds, noOverwrite ? ["if-none-match"] : []),
  );
  const abortUrl = await getSignedUrl(s3Client(), new AbortMultipartUploadCommand({ Bucket: b, Key: key, UploadId }), signing(seconds, []));
  return {
    type: body.type,
    clientToken: encodeS3Ticket({
      v: 1,
      step: "multipart",
      pathname: key,
      url,
      contentType,
      partSize,
      partUrls,
      completeUrl,
      completeHeaders: noOverwrite ? { "if-none-match": "*" } : {},
      abortUrl,
    }),
  };
}) as (...args: Parameters<typeof blobHandleUpload>) => Promise<HandleUploadResult>;

/**
 * The S3 stand-in for a Blob client token to one fixed path (website attachments). It can't be a Blob token, so it
 * is an `s3:` ticket holding a presigned POST form: the uploader POSTs `fields` + the file to `uploadUrl`.
 * S3's policy caps the size (maximumSizeInBytes), pins the key, and pins the type when exactly one is allowed.
 * POST can't refuse an existing key, so allowOverwrite:false relies on the server-chosen random path.
 */
export const s3ClientToken = (async (options) => {
  const b = bucket();
  const key = options.addRandomSuffix ? withRandomSuffix(keyOf(options.pathname)) : keyOf(options.pathname);
  const max = options.maximumSizeInBytes ?? MAX_SINGLE_PUT;
  const conditions: NonNullable<Parameters<typeof createPresignedPost>[1]["Conditions"]> = [["content-length-range", 0, max]];
  const fields: Record<string, string> = {};
  if (options.allowedContentTypes?.length === 1) {
    fields["Content-Type"] = options.allowedContentTypes[0];
    conditions.push({ "Content-Type": options.allowedContentTypes[0] });
  }
  const post = await createPresignedPost(s3Client(), { Bucket: b, Key: key, Conditions: conditions, Fields: fields, Expires: expiresIn(options.validUntil) });
  return encodeS3Ticket({ v: 1, step: "post", pathname: key, url: s3Url(key, b), uploadUrl: post.url, fields: post.fields });
}) as typeof blobClientToken;
