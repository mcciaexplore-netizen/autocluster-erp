/**
 * Browser side of the file-storage layer: sends a file straight to storage with a ticket from the server
 * (see handleUpload in lib/storage). Same call as @vercel/blob/client `upload(pathname, file, { access, handleUploadUrl, ... })`.
 *
 * The browser doesn't need to know which service is used: it asks the app's upload route for a ticket exactly as
 * @vercel/blob/client does, and the answer says what to do.
 *   - A Vercel Blob client token: the file goes to Blob with @vercel/blob/client `put` (what `upload` does after
 *     fetching the token), so Blob uploads behave as before.
 *   - An `s3:` ticket (STORAGE_PROVIDER=s3, lib/storage/s3-plan.ts): the browser asks once more with the file's size
 *     and type, then PUTs the file (or its parts, for multipart) to the presigned S3 links.
 */
import { put as blobPut, type upload as blobUpload } from "@vercel/blob/client";
import { decodeS3Ticket, type S3FileInfo, type S3MultipartTicket, type S3PutTicket } from "./s3-plan";

type UploadArgs = Parameters<typeof blobUpload>;
type PutBody = UploadArgs[1];
type UploadOptions = UploadArgs[2];
type PutResult = Awaited<ReturnType<typeof blobUpload>>;

/** The upload route's own answer when it refuses, for example that the person may not add this kind of file. */
class UploadRefused extends Error {}
export const refusedReason = (e: unknown): string | null => (e instanceof Error && e.cause instanceof UploadRefused ? e.cause.message : null);

/** The ticket request, byte for byte as @vercel/blob/client sends it; `s3File` is only added on S3's second request. */
async function requestTicket(pathname: string, options: UploadOptions, s3File?: S3FileInfo): Promise<string> {
  const url = new URL(options.handleUploadUrl, typeof location !== "undefined" ? location.href : undefined).href;
  const payload: Record<string, unknown> = { pathname, clientPayload: options.clientPayload ?? null, multipart: options.multipart ?? false };
  if (s3File) payload.s3File = s3File;
  const res = await fetch(url, {
    method: "POST",
    body: JSON.stringify({ type: "blob.generate-client-token", payload }),
    headers: { "content-type": "application/json", ...options.headers },
    signal: options.abortSignal,
  });
  // Same wording as @vercel/blob/client, so callers that show or match it see what they saw before.
  if (!res.ok) {
    // What our own upload route said, in plain words, for the person (see refusedReason).
    const said = await res.json().then((b: { error?: unknown }) => (typeof b?.error === "string" ? b.error : null), () => null);
    throw new Error(s3File ? "The upload could not be authorised. Please try again." : "Vercel Blob: Failed to  retrieve the client token", { cause: said ? new UploadRefused(said) : undefined });
  }
  try {
    const { clientToken } = (await res.json()) as { clientToken?: unknown };
    if (typeof clientToken !== "string") throw new Error();
    return clientToken;
  } catch {
    throw new Error(s3File ? "The upload could not be authorised. Please try again." : "Vercel Blob: Failed to retrieve the client token");
  }
}

export async function upload(pathname: string, body: PutBody, options: UploadOptions): Promise<PutResult> {
  const token = await requestTicket(pathname, options);
  const ticket = decodeS3Ticket(token);
  if (!ticket) {
    // Vercel Blob: the rest of what @vercel/blob/client `upload` does once it has the token.
    const { handleUploadUrl: _url, clientPayload: _payload, headers: _headers, ...putOptions } = options;
    void _url;
    void _payload;
    void _headers;
    return blobPut(pathname, body, { ...putOptions, token });
  }
  if (ticket.step !== "describe") throw new Error("Unexpected upload ticket.");

  const file = await asBlob(body);
  const second = decodeS3Ticket(await requestTicket(pathname, options, { size: file.size, contentType: options.contentType || file.type || "" }));
  if (second?.step === "put") return putWhole(file, second, options);
  if (second?.step === "multipart") return putParts(file, second, options);
  throw new Error("Unexpected upload ticket.");
}

async function asBlob(body: PutBody): Promise<Blob> {
  if (body instanceof Blob) return body;
  if (typeof body === "string" || body instanceof ArrayBuffer || body instanceof Uint8Array) return new Blob([body as BlobPart]);
  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) return new Response(body).blob();
  throw new Error("This kind of file body can't be uploaded from the browser.");
}

interface Sent {
  status: number;
  etag: string | null;
  text: string;
}

/** One request with upload progress (XMLHttpRequest in the browser; fetch elsewhere). Content-Length is set by the browser. */
function send(method: string, url: string, body: Blob | string | null, headers: Record<string, string>, signal?: AbortSignal, onProgress?: (loaded: number) => void): Promise<Sent> {
  if (typeof XMLHttpRequest === "undefined") {
    return fetch(url, { method, body, headers, signal }).then(async (r) => ({ status: r.status, etag: r.headers.get("etag"), text: await r.text() }));
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => resolve({ status: xhr.status, etag: xhr.getResponseHeader("etag"), text: xhr.responseText });
    xhr.onerror = () => reject(new Error("The upload was interrupted. Please check the connection and try again."));
    xhr.onabort = () => reject(new DOMException("The upload was cancelled.", "AbortError"));
    if (signal) {
      if (signal.aborted) return xhr.abort();
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(body);
  });
}

function refused(status: number, text: string): Error {
  if (status === 412) return new Error("A file with this name is already stored. Please rename the file and try again.");
  if (status === 403 && /expired/i.test(text)) return new Error("The upload link expired. Please try again.");
  return new Error(`Storage refused the upload (${status}). Please try again.`);
}

function progress(options: UploadOptions, loaded: number, total: number) {
  options.onUploadProgress?.({ loaded, total, percentage: total ? Math.round((loaded / total) * 10000) / 100 : 100 });
}

function result(t: S3PutTicket | S3MultipartTicket, etag: string): PutResult {
  const name = t.pathname.slice(t.pathname.lastIndexOf("/") + 1).replace(/"/g, "");
  return { url: t.url, downloadUrl: t.url, pathname: t.pathname, contentType: t.contentType, contentDisposition: `attachment; filename="${name}"`, etag };
}

async function putWhole(file: Blob, t: S3PutTicket, options: UploadOptions): Promise<PutResult> {
  const r = await send("PUT", t.uploadUrl, file, t.headers, options.abortSignal, (n) => progress(options, n, file.size));
  if (r.status < 200 || r.status >= 300) throw refused(r.status, r.text);
  progress(options, file.size, file.size);
  return result(t, r.etag ?? "");
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function putParts(file: Blob, t: S3MultipartTicket, options: UploadOptions): Promise<PutResult> {
  const etags: string[] = new Array(t.partUrls.length);
  const loaded: number[] = new Array(t.partUrls.length).fill(0);
  const report = () => progress(options, Math.min(file.size, loaded.reduce((a, b) => a + b, 0)), file.size);
  let next = 0;
  const worker = async () => {
    while (next < t.partUrls.length) {
      const i = next++;
      const part = file.slice(i * t.partSize, Math.min(file.size, (i + 1) * t.partSize));
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await send("PUT", t.partUrls[i], part, {}, options.abortSignal, (n) => {
            loaded[i] = n;
            report();
          });
          if (r.status < 200 || r.status >= 300) throw refused(r.status, r.text);
          if (!r.etag) throw new Error("Storage did not return the part's ETag (the bucket's CORS rules must expose the ETag header).");
          etags[i] = r.etag;
          loaded[i] = part.size;
          report();
          break;
        } catch (e) {
          if (attempt >= 3 || options.abortSignal?.aborted || (e as Error).name === "AbortError") throw e;
          loaded[i] = 0;
          await new Promise((r) => setTimeout(r, 500 * attempt));
        }
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(4, t.partUrls.length) }, worker));
    const xml = `<CompleteMultipartUpload>${etags.map((e, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${xmlEscape(e)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
    const done = await send("POST", t.completeUrl, xml, t.completeHeaders, options.abortSignal);
    // S3 can answer 200 with an <Error> body for a failed completion.
    if (done.status < 200 || done.status >= 300 || /<Error>/.test(done.text)) throw refused(done.status >= 300 ? done.status : 500, done.text);
    progress(options, file.size, file.size);
    return result(t, done.text.match(/<ETag>([^<]*)<\/ETag>/)?.[1]?.replace(/&quot;/g, '"') ?? "");
  } catch (e) {
    await fetch(t.abortUrl, { method: "DELETE" }).catch(() => {});
    throw e;
  }
}
