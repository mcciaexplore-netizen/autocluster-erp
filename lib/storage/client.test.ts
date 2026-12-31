/**
 * The browser upload (lib/storage/client.ts) with fetch and @vercel/blob/client replaced: a Blob token goes on to
 * Blob's own `put`, an `s3:` ticket leads to the second request with the file's size and type and then a PUT
 * (or parts + completion) to the presigned links.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { blobPut } = vi.hoisted(() => ({ blobPut: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ pathname: "from-blob" })) }));
vi.mock("@vercel/blob/client", () => ({ put: blobPut }));

import { refusedReason, upload } from "./client";
import { encodeS3Ticket } from "./s3-plan";

type Call = { url: string; method: string; body: unknown; headers: Record<string, string> };
let calls: Call[] = [];
let answer: (c: Call) => Response;

beforeEach(() => {
  calls = [];
  blobPut.mockClear();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const c = { url: String(url), method: init.method ?? "GET", body: init.body, headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(c);
    return answer(c);
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });

describe("browser upload", () => {
  it("Vercel Blob: one ticket request as @vercel/blob/client sends it, then Blob's put with that token", async () => {
    answer = () => json({ type: "blob.generate-client-token", clientToken: "vercel_blob_client_abc" });
    const file = new Blob(["%PDF-1"], { type: "application/pdf" });
    const progress = vi.fn();
    const r = await upload("local/po/a.pdf", file, { access: "private", handleUploadUrl: "http://app/api/files/upload", contentType: "application/pdf", onUploadProgress: progress });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].body as string)).toEqual({ type: "blob.generate-client-token", payload: { pathname: "local/po/a.pdf", clientPayload: null, multipart: false } });
    expect(blobPut).toHaveBeenCalledWith("local/po/a.pdf", file, { access: "private", contentType: "application/pdf", onUploadProgress: progress, token: "vercel_blob_client_abc" });
    expect(r).toEqual({ pathname: "from-blob" });
  });

  it("carries what our own route said, so the box can show it; any other failure carries nothing", async () => {
    const refused = async () => upload("x.pdf", new Blob(["a"]), { access: "private", handleUploadUrl: "http://app/u" }).then(() => null, (e: unknown) => refusedReason(e));
    answer = () => new Response(JSON.stringify({ error: "Your role does not let you add files here." }), { status: 403 });
    expect(await refused()).toBe("Your role does not let you add files here.");
    answer = () => new Response("<html>", { status: 502 });
    expect(await refused()).toBeNull();
    expect(refusedReason(new Error("network"))).toBeNull();
  });

  it("keeps Blob's error when the route refuses the ticket", async () => {
    answer = () => new Response("{}", { status: 400 });
    await expect(upload("x.pdf", new Blob(["a"]), { access: "private", handleUploadUrl: "http://app/u" })).rejects.toThrow("Vercel Blob: Failed to  retrieve the client token");
  });

  it("S3: describes the file, then PUTs it to the signed link with the signed headers", async () => {
    const put = encodeS3Ticket({ v: 1, step: "put", pathname: "local/po/a-XYZ.pdf", url: "s3://b/local/po/a-XYZ.pdf", contentType: "application/pdf", uploadUrl: "https://s3/put", headers: { "content-type": "application/pdf", "if-none-match": "*" } });
    answer = (c) => {
      if (c.url === "https://s3/put") return new Response(null, { status: 200, headers: { etag: '"e"' } });
      const body = JSON.parse(c.body as string);
      return json({ type: "blob.generate-client-token", clientToken: body.payload.s3File ? put : encodeS3Ticket({ v: 1, step: "describe" }) });
    };
    const file = new Blob(["%PDF-1"], { type: "application/pdf" });
    const progress = vi.fn();
    const r = await upload("local/po/a.pdf", file, { access: "private", handleUploadUrl: "http://app/u", onUploadProgress: progress });
    expect(calls.map((c) => c.url)).toEqual(["http://app/u", "http://app/u", "https://s3/put"]);
    expect(JSON.parse(calls[1].body as string).payload.s3File).toEqual({ size: 6, contentType: "application/pdf" });
    expect(calls[2]).toMatchObject({ method: "PUT", body: file, headers: { "content-type": "application/pdf", "if-none-match": "*" } });
    expect(r).toMatchObject({ pathname: "local/po/a-XYZ.pdf", url: "s3://b/local/po/a-XYZ.pdf", contentType: "application/pdf", etag: '"e"' });
    expect(progress).toHaveBeenLastCalledWith({ loaded: 6, total: 6, percentage: 100 });
    expect(blobPut).not.toHaveBeenCalled();
  });

  it("S3 multipart: sends every part, then completes with their ETags", async () => {
    const t = encodeS3Ticket({
      v: 1,
      step: "multipart",
      pathname: "preview/audio/r.webm",
      url: "s3://b/preview/audio/r.webm",
      contentType: "audio/webm",
      partSize: 4,
      partUrls: ["https://s3/p1", "https://s3/p2", "https://s3/p3"],
      completeUrl: "https://s3/complete",
      completeHeaders: { "if-none-match": "*" },
      abortUrl: "https://s3/abort",
    });
    answer = (c) => {
      if (c.url.startsWith("https://s3/p")) return new Response(null, { status: 200, headers: { etag: `"${c.url.slice(-2)}"` } });
      if (c.url === "https://s3/complete") return new Response("<CompleteMultipartUploadResult><ETag>&quot;all-3&quot;</ETag></CompleteMultipartUploadResult>", { status: 200 });
      const body = JSON.parse(c.body as string);
      return json({ clientToken: body.payload.s3File ? t : encodeS3Ticket({ v: 1, step: "describe" }) });
    };
    const r = await upload("preview/audio/r.webm", new Blob(["0123456789"], { type: "audio/webm" }), { access: "private", handleUploadUrl: "http://app/u", multipart: true });
    const parts = calls.filter((c) => c.url.startsWith("https://s3/p"));
    expect(parts.map((p) => (p.body as Blob).size)).toEqual([4, 4, 2]);
    const done = calls.find((c) => c.url === "https://s3/complete")!;
    expect(done.headers).toEqual({ "if-none-match": "*" });
    expect(done.body).toBe('<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>&quot;p1&quot;</ETag></Part><Part><PartNumber>2</PartNumber><ETag>&quot;p2&quot;</ETag></Part><Part><PartNumber>3</PartNumber><ETag>&quot;p3&quot;</ETag></Part></CompleteMultipartUpload>');
    expect(r).toMatchObject({ pathname: "preview/audio/r.webm", etag: '"all-3"' });
  });

  it("S3 multipart: a refused part aborts the upload", async () => {
    const t = encodeS3Ticket({ v: 1, step: "multipart", pathname: "p", url: "s3://b/p", contentType: "audio/webm", partSize: 4, partUrls: ["https://s3/p1"], completeUrl: "https://s3/c", completeHeaders: {}, abortUrl: "https://s3/abort" });
    answer = (c) => {
      if (c.url === "https://s3/p1") return new Response("<Error>SignatureDoesNotMatch</Error>", { status: 403 });
      if (c.url === "https://s3/abort") return new Response(null, { status: 204 });
      const body = JSON.parse(c.body as string);
      return json({ clientToken: body.payload.s3File ? t : encodeS3Ticket({ v: 1, step: "describe" }) });
    };
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const p = upload("p", new Blob(["012"]), { access: "private", handleUploadUrl: "http://app/u", multipart: true });
    const caught = p.catch((e: Error) => e);
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(String(await caught)).toMatch(/refused the upload \(403\)/);
    expect(calls.filter((c) => c.url === "https://s3/p1")).toHaveLength(3);
    expect(calls.at(-1)).toMatchObject({ url: "https://s3/abort", method: "DELETE" });
  });
});
