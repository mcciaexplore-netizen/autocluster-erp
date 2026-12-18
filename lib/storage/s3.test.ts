/**
 * The file-storage layer's S3 branch (STORAGE_PROVIDER=s3), with the AWS SDK and @vercel/blob replaced by stand-ins:
 * put/get/head/del map to the right S3 commands and Blob-shaped results, browser tickets are presigned with the
 * caller's limits, Vercel Blob stays the default, and an unknown provider is refused plainly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sent, signed, posts, blob, aws } = vi.hoisted(() => ({
  sent: [] as { name: string; input: Record<string, unknown> }[],
  signed: [] as { name: string; input: Record<string, unknown>; headers: string[] }[],
  posts: [] as Record<string, unknown>[],
  aws: { reply: (() => ({})) as (name: string, input: Record<string, unknown>) => unknown },
  blob: {
    put: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ pathname: "blob-put" })),
    get: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null),
    head: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ size: 1 })),
    del: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => undefined),
    handleUpload: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ type: "blob.generate-client-token", clientToken: "vercel_blob_client_x" })),
    clientToken: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => "vercel_blob_client_y"),
  },
}));

vi.mock("@aws-sdk/client-s3", () => {
  const command = (name: string) =>
    class {
      static commandName = name;
      constructor(public input: Record<string, unknown>) {}
    };
  return {
    S3Client: class {
      async send(cmd: { input: Record<string, unknown>; constructor: { commandName: string } }) {
        const name = cmd.constructor.commandName;
        sent.push({ name, input: cmd.input });
        const r = aws.reply(name, cmd.input);
        if (r instanceof Error) throw r;
        return r;
      }
    },
    PutObjectCommand: command("PutObject"),
    GetObjectCommand: command("GetObject"),
    HeadObjectCommand: command("HeadObject"),
    DeleteObjectsCommand: command("DeleteObjects"),
    CreateMultipartUploadCommand: command("CreateMultipartUpload"),
    UploadPartCommand: command("UploadPart"),
    CompleteMultipartUploadCommand: command("CompleteMultipartUpload"),
    AbortMultipartUploadCommand: command("AbortMultipartUpload"),
  };
});

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: async (_c: unknown, cmd: { input: Record<string, unknown>; constructor: { commandName: string } }, o: { signableHeaders: Set<string> }) => {
    signed.push({ name: cmd.constructor.commandName, input: cmd.input, headers: [...o.signableHeaders] });
    return `https://signed.example/${cmd.constructor.commandName}/${String(cmd.input.PartNumber ?? "")}`;
  },
}));

vi.mock("@aws-sdk/s3-presigned-post", () => ({
  createPresignedPost: async (_c: unknown, o: Record<string, unknown>) => {
    posts.push(o);
    return { url: "https://bucket.s3.example/", fields: { key: o.Key as string, Policy: "p" } };
  },
}));

vi.mock("@vercel/blob", () => ({ put: blob.put, get: blob.get, head: blob.head, del: blob.del }));
vi.mock("@vercel/blob/client", () => ({ handleUpload: blob.handleUpload, generateClientTokenFromReadWriteToken: blob.clientToken, put: vi.fn() }));

import * as storage from "./index";
import { decodeS3Ticket, type S3MultipartTicket, type S3PostTicket, type S3PutTicket } from "./s3-plan";
import { BLOB_NOT_SET_MESSAGE, blobAuth, blobConfigured, blobToken, storageNotSetMessage } from "../blob";
import { connectionRows } from "../connections";

const ENV = ["STORAGE_PROVIDER", "S3_BUCKET", "S3_REGION", "BLOB_READ_WRITE_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k];
  for (const k of ENV) delete process.env[k];
  sent.length = 0;
  signed.length = 0;
  posts.length = 0;
  aws.reply = () => ({});
  vi.clearAllMocks();
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const useS3 = () => {
  process.env.STORAGE_PROVIDER = "s3";
  process.env.S3_BUCKET = "erp-files";
};

const ticketBody = (pathname: string, multipart = false, s3File?: { size: number; contentType: string }) =>
  ({ type: "blob.generate-client-token", payload: { pathname, clientPayload: null, multipart, ...(s3File ? { s3File } : {}) } }) as storage.HandleUploadBody;

describe("Vercel Blob stays the default", () => {
  it("passes every call straight to @vercel/blob when STORAGE_PROVIDER is unset or vercel-blob", async () => {
    await storage.put("local/po/a.pdf", "x", { access: "private", token: "t" });
    process.env.STORAGE_PROVIDER = "vercel-blob";
    await storage.get("local/po/a.pdf", { access: "private", token: "t" });
    await storage.head("local/po/a.pdf", { token: "t" });
    await storage.del(["a", "b"], { token: "t" });
    const req = new Request("http://x");
    await storage.handleUpload({ token: "t", request: req, body: ticketBody("local/po/a.pdf"), onBeforeGenerateToken: async () => ({}) });
    await storage.generateClientTokenFromReadWriteToken({ token: "t", pathname: "p" });
    expect(blob.put).toHaveBeenCalledWith("local/po/a.pdf", "x", { access: "private", token: "t" });
    expect(blob.get).toHaveBeenCalledTimes(1);
    expect(blob.head).toHaveBeenCalledTimes(1);
    expect(blob.del).toHaveBeenCalledWith(["a", "b"], { token: "t" });
    expect(blob.handleUpload).toHaveBeenCalledTimes(1);
    expect(blob.clientToken).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);
  });

  it("keeps the Blob settings and message", () => {
    expect(blobConfigured()).toBe(false);
    expect(BLOB_NOT_SET_MESSAGE).toContain("BLOB_READ_WRITE_TOKEN");
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_secret";
    expect(blobToken()).toBe("vercel_blob_rw_secret");
    expect(blobAuth()).toEqual({ token: "vercel_blob_rw_secret" });
  });

  it("refuses an unknown provider with a plain message", () => {
    process.env.STORAGE_PROVIDER = "gcs";
    expect(() => storage.get("a", { access: "private" })).toThrow(/"gcs" isn't built.*STORAGE_PROVIDER=s3/);
    expect(blob.get).not.toHaveBeenCalled();
  });
});

describe("S3 settings", () => {
  it("counts as set up once S3_BUCKET is there, and names it when missing", () => {
    process.env.STORAGE_PROVIDER = "s3";
    process.env.BLOB_READ_WRITE_TOKEN = "ignored";
    expect(blobConfigured()).toBe(false);
    expect(storageNotSetMessage()).toContain("S3_BUCKET is missing");
    process.env.S3_BUCKET = "erp-files";
    expect(blobConfigured()).toBe(true);
    expect(blobToken()).toBe("s3"); // a marker, never a secret
    expect(blobAuth()).toEqual({});
  });

  it("Settings > Connections asks for S3_BUCKET instead of the Blob token with S3", () => {
    const s3 = connectionRows({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", S3_REGION: "ap-south-1" }).find((r) => r.key === "blob")!;
    expect(s3).toMatchObject({ status: "CONNECTED", needs: ["S3_BUCKET"], extrasSet: ["STORAGE_PROVIDER", "S3_REGION"] });
    const blobRow = connectionRows({}).find((r) => r.key === "blob")!;
    expect(blobRow).toMatchObject({ status: "NOT_SET_UP", missing: ["BLOB_READ_WRITE_TOKEN"] });
    expect(blobRow.extras).toEqual(expect.arrayContaining(["S3_BUCKET", "S3_REGION"]));
  });

  it("refuses to work without S3_BUCKET", async () => {
    process.env.STORAGE_PROVIDER = "s3";
    await expect(storage.head("a")).rejects.toThrow("S3_BUCKET is missing");
  });
});

describe("S3 server calls", () => {
  it("put: private object, no overwrite unless asked, content type kept, Blob-shaped result", async () => {
    useS3();
    aws.reply = () => ({ ETag: '"e1"' });
    const r = await storage.put("live/approvals/f1/0", Buffer.from("abc"), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/octet-stream" });
    expect(sent[0]).toMatchObject({ name: "PutObject", input: { Bucket: "erp-files", Key: "live/approvals/f1/0", ContentType: "application/octet-stream" } });
    expect(sent[0].input).not.toHaveProperty("IfNoneMatch");
    expect(sent[0].input).not.toHaveProperty("ACL");
    expect(r).toMatchObject({ pathname: "live/approvals/f1/0", url: "s3://erp-files/live/approvals/f1/0", contentType: "application/octet-stream", etag: '"e1"' });

    const s = await storage.put("local/po/My file.pdf", "x", { access: "private", addRandomSuffix: true });
    expect(sent[1].input.IfNoneMatch).toBe("*");
    expect(sent[1].input.ContentType).toBe("application/pdf");
    expect(s.pathname).toMatch(/^local\/po\/My file-[A-Za-z0-9]{24}\.pdf$/);
    expect(s.url).toBe(`s3://erp-files/local/po/My%20file-${s.pathname.slice(-28, -4)}.pdf`);
  });

  it("put: an existing file is refused like Blob", async () => {
    useS3();
    aws.reply = () => Object.assign(new Error("PreconditionFailed"), { $metadata: { httpStatusCode: 412 } });
    await expect(storage.put("live/x.pdf", "x", { access: "private" })).rejects.toThrow(/already exists/);
  });

  it("get: stream and details, null when missing, accepts the s3:// url too", async () => {
    useS3();
    const stream = new ReadableStream<Uint8Array>();
    aws.reply = (_n, input) =>
      input.Key === "gone.pdf"
        ? Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })
        : { Body: { transformToWebStream: () => stream }, ContentType: "application/pdf", ContentLength: 42, ETag: '"e"', LastModified: new Date(0) };
    const got = await storage.get("s3://erp-files/live/a%20b.pdf", { access: "private", useCache: false });
    expect(sent[0].input).toMatchObject({ Bucket: "erp-files", Key: "live/a b.pdf" });
    expect(got).toMatchObject({ statusCode: 200, stream, blob: { pathname: "live/a b.pdf", size: 42, contentType: "application/pdf", url: "s3://erp-files/live/a%20b.pdf" } });
    expect(await storage.get("gone.pdf", { access: "private" })).toBeNull();
  });

  it("head: size and type; throws when missing", async () => {
    useS3();
    aws.reply = (_n, input) =>
      input.Key === "gone" ? Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }) : { ContentLength: 7, ContentType: "image/png", LastModified: new Date(0) };
    const h = await storage.head("pa/org/pending/b/x.png");
    expect(sent[0]).toMatchObject({ name: "HeadObject", input: { Bucket: "erp-files", Key: "pa/org/pending/b/x.png" } });
    expect(h).toMatchObject({ size: 7, contentType: "image/png", pathname: "pa/org/pending/b/x.png", url: "s3://erp-files/pa/org/pending/b/x.png" });
    await expect(storage.head("gone")).rejects.toThrow(/not found/);
  });

  it("del: one or many, in batches of 1000", async () => {
    useS3();
    await storage.del("live/a.pdf");
    await storage.del(Array.from({ length: 1500 }, (_, i) => `k${i}`));
    expect(sent.map((s) => (s.input.Delete as { Objects: unknown[] }).Objects.length)).toEqual([1, 1000, 500]);
    expect(sent[0].input).toMatchObject({ Bucket: "erp-files", Delete: { Objects: [{ Key: "live/a.pdf" }], Quiet: true } });
    aws.reply = () => ({ Errors: [{ Key: "k", Code: "AccessDenied" }] });
    await expect(storage.del("k")).rejects.toThrow(/AccessDenied/);
  });
});

describe("S3 browser upload tickets", () => {
  const limits = { allowedContentTypes: ["application/pdf", "image/*"], maximumSizeInBytes: 10 * 1024 * 1024, addRandomSuffix: true, validUntil: Date.now() + 10 * 60 * 1000 };

  it("first asks the browser for the file's size and type, running the route's checks", async () => {
    useS3();
    const check = vi.fn(async () => limits);
    const r = await storage.handleUpload({ token: "s3", request: new Request("http://x"), body: ticketBody("local/po/a.pdf"), onBeforeGenerateToken: check });
    expect(check).toHaveBeenCalledWith("local/po/a.pdf", null, false);
    expect(r.type).toBe("blob.generate-client-token");
    expect(decodeS3Ticket((r as { clientToken: string }).clientToken)).toEqual({ v: 1, step: "describe" });
    expect(signed).toHaveLength(0);
  });

  it("then signs one PUT with the exact type and size, no overwrite", async () => {
    useS3();
    const r = await storage.handleUpload({
      token: "s3",
      request: new Request("http://x"),
      body: ticketBody("local/po/a.pdf", false, { size: 1234, contentType: "application/pdf" }),
      onBeforeGenerateToken: async () => limits,
    });
    const t = decodeS3Ticket((r as { clientToken: string }).clientToken) as S3PutTicket;
    expect(t.step).toBe("put");
    expect(t.pathname).toMatch(/^local\/po\/a-[A-Za-z0-9]{24}\.pdf$/);
    expect(t.url).toBe(`s3://erp-files/${t.pathname}`);
    expect(t.headers).toEqual({ "content-type": "application/pdf", "if-none-match": "*" });
    expect(signed[0]).toMatchObject({ name: "PutObject", input: { Bucket: "erp-files", Key: t.pathname, ContentType: "application/pdf", ContentLength: 1234, IfNoneMatch: "*" } });
    expect(signed[0].headers).toEqual(["content-type", "content-length", "if-none-match"]);
  });

  it("refuses a type or size outside the route's limits", async () => {
    useS3();
    const ask = (s3File: { size: number; contentType: string }) =>
      storage.handleUpload({ token: "s3", request: new Request("http://x"), body: ticketBody("local/po/a.pdf", false, s3File), onBeforeGenerateToken: async () => limits });
    await expect(ask({ size: 10, contentType: "text/html" })).rejects.toThrow(/not allowed/);
    await expect(ask({ size: 11 * 1024 * 1024, contentType: "image/png" })).rejects.toThrow(/too large/);
    await expect(ask({ size: -1, contentType: "image/png" })).rejects.toThrow(/Invalid/);
    expect(signed).toHaveLength(0);
  });

  it("multipart: starts the upload and signs every part at its exact size, the completion and the abort", async () => {
    useS3();
    aws.reply = (name) => (name === "HeadObject" ? Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }) : { UploadId: "up-1" });
    const size = 20 * 1024 * 1024 + 5;
    const r = await storage.handleUpload({
      token: "s3",
      request: new Request("http://x"),
      body: ticketBody("preview/audio/1-talk.webm", true, { size, contentType: "audio/webm" }),
      onBeforeGenerateToken: async () => ({ maximumSizeInBytes: 200 * 1024 * 1024, addRandomSuffix: true }),
    });
    const t = decodeS3Ticket((r as { clientToken: string }).clientToken) as S3MultipartTicket;
    expect(t.step).toBe("multipart");
    expect(t.partSize).toBe(8 * 1024 * 1024);
    expect(t.partUrls).toHaveLength(3);
    expect(sent.find((s) => s.name === "CreateMultipartUpload")?.input).toMatchObject({ Bucket: "erp-files", ContentType: "audio/webm", Key: t.pathname });
    const parts = signed.filter((s) => s.name === "UploadPart");
    expect(parts.map((p) => p.input.ContentLength)).toEqual([8 * 1024 * 1024, 8 * 1024 * 1024, size - 16 * 1024 * 1024]);
    expect(parts.every((p) => p.input.UploadId === "up-1" && p.headers.includes("content-length"))).toBe(true);
    expect(signed.find((s) => s.name === "CompleteMultipartUpload")).toMatchObject({ input: { IfNoneMatch: "*" }, headers: ["if-none-match"] });
    expect(t.completeHeaders).toEqual({ "if-none-match": "*" });
    expect(signed.some((s) => s.name === "AbortMultipartUpload")).toBe(true);
  });

  it("refuses Blob's completion callbacks", async () => {
    useS3();
    const body = { type: "blob.upload-completed", payload: { blob: {}, tokenPayload: null } } as unknown as storage.HandleUploadBody;
    await expect(storage.handleUpload({ token: "s3", request: new Request("http://x"), body, onBeforeGenerateToken: async () => ({}) })).rejects.toThrow(/callbacks/);
  });

  it("website uploads get a presigned POST capped at the size limit", async () => {
    useS3();
    const token = await storage.generateClientTokenFromReadWriteToken({ token: "s3", pathname: "live/website/u1/drawing.dwg", maximumSizeInBytes: 25 * 1024 * 1024, validUntil: Date.now() + 15 * 60 * 1000, addRandomSuffix: false, allowOverwrite: false });
    const t = decodeS3Ticket(token) as S3PostTicket;
    expect(t).toMatchObject({ step: "post", pathname: "live/website/u1/drawing.dwg", url: "s3://erp-files/live/website/u1/drawing.dwg", uploadUrl: "https://bucket.s3.example/" });
    expect(posts[0]).toMatchObject({ Bucket: "erp-files", Key: "live/website/u1/drawing.dwg", Conditions: [["content-length-range", 0, 25 * 1024 * 1024]] });
    expect(posts[0].Expires).toBeGreaterThan(800);
  });
});
