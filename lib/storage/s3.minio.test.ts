/**
 * The S3 branch of the file-storage layer against a real S3-compatible server (Versity S3 Gateway in CI; any S3-compatible server works), through the same functions the
 * app uses: put / head / get / del, a browser upload with one presigned PUT, a multipart browser upload (> 8 MB) and
 * a presigned POST form (website attachments). The browser side is lib/storage/client.ts itself, talking to a tiny
 * local "upload route" that calls handleUpload, exactly as the app's routes do.
 *
 * Skipped unless S3_TEST_ENDPOINT is set, so `npx vitest run` stays green without a test server. GitHub Actions
 * (.github/workflows/docker-s3.yml) runs it. By hand, with any S3-compatible server on this computer:
 *   S3_TEST_ENDPOINT=http://localhost:9000 S3_TEST_BUCKET=erpone-test AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… \
 *     npx vitest run lib/storage/s3.minio.test.ts
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { CreateBucketCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ENDPOINT = process.env.S3_TEST_ENDPOINT?.trim();
const BUCKET = process.env.S3_TEST_BUCKET?.trim() || "erpone-test";
const MiB = 1024 * 1024;

describe.skipIf(!ENDPOINT)("S3 storage against an S3-compatible test server", () => {
  const saved: Record<string, string | undefined> = {};
  const folder = `ci-${Date.now()}`;
  const created: string[] = [];
  let server: Server;
  let routeUrl = "";
  let storage: typeof import("./index");
  let browser: typeof import("./client");

  beforeAll(async () => {
    for (const k of ["STORAGE_PROVIDER", "S3_BUCKET", "S3_REGION", "S3_ENDPOINT"]) saved[k] = process.env[k];
    process.env.STORAGE_PROVIDER = "s3";
    process.env.S3_BUCKET = BUCKET;
    process.env.S3_REGION = process.env.S3_TEST_REGION || "us-east-1";
    process.env.S3_ENDPOINT = ENDPOINT;

    storage = await import("./index");
    browser = await import("./client");
    const { s3Client } = await import("./s3");
    const exists = await s3Client()
      .send(new HeadBucketCommand({ Bucket: BUCKET }))
      .then(() => true)
      .catch(() => false);
    if (!exists) await s3Client().send(new CreateBucketCommand({ Bucket: BUCKET }));

    // The app's upload routes in miniature: the caller's limits, then handleUpload.
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      try {
        const result = await storage.handleUpload({
          request: req as never,
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          onBeforeGenerateToken: async () => ({
            allowedContentTypes: ["text/plain", "application/octet-stream"],
            maximumSizeInBytes: 20 * MiB,
            addRandomSuffix: true,
          }),
        });
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    routeUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/upload`;
  }, 30_000);

  afterAll(async () => {
    if (created.length) await storage.del(created).catch(() => {});
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("put, head, get, refuse an overwrite, del", async () => {
    const pathname = `${folder}/notes/hello.txt`;
    const put = await storage.put(pathname, "Hello from ERPOne", { access: "private", contentType: "text/plain" });
    created.push(put.pathname);
    expect(put.pathname).toBe(pathname);
    expect(put.url).toBe(`s3://${BUCKET}/${pathname}`);

    const head = await storage.head(put.url);
    expect(head.size).toBe(17);
    expect(head.contentType).toBe("text/plain");

    const got = await storage.get(pathname, { access: "private" });
    expect(got?.statusCode).toBe(200);
    expect(await new Response(got!.stream).text()).toBe("Hello from ERPOne");

    await expect(storage.put(pathname, "again", { access: "private" })).rejects.toThrow(/already exists/);
    await storage.put(pathname, "replaced", { access: "private", allowOverwrite: true });
    expect((await storage.head(pathname)).size).toBe(8);

    await storage.del(put.url);
    await expect(storage.head(pathname)).rejects.toThrow(/not found/);
    expect(await storage.get(pathname, { access: "private" })).toBeNull();
    await storage.del(pathname); // a missing file is not an error
  });

  it("browser upload with one presigned PUT (type signed, so S3 refuses another)", async () => {
    const text = "a small browser upload";
    const result = await browser.upload(`${folder}/single/small.txt`, new Blob([text], { type: "text/plain" }), {
      access: "private",
      handleUploadUrl: routeUrl,
      contentType: "text/plain",
    });
    created.push(result.pathname);
    expect(result.pathname).toMatch(new RegExp(`^${folder}/single/small-[A-Za-z0-9]{24}\\.txt$`));
    const head = await storage.head(result.url);
    expect(head.size).toBe(text.length);
    expect(head.contentType).toBe("text/plain");

    // The signed link must not accept a different type than the one signed.
    const ticket = await fetch(routeUrl, {
      method: "POST",
      body: JSON.stringify({
        type: "blob.generate-client-token",
        payload: { pathname: `${folder}/single/other.txt`, clientPayload: null, multipart: false, s3File: { size: 4, contentType: "text/plain" } },
      }),
    }).then((r) => r.json() as Promise<{ clientToken: string }>);
    const t = JSON.parse(ticket.clientToken.slice(3)) as { uploadUrl: string; headers: Record<string, string> };
    const wrong = await fetch(t.uploadUrl, { method: "PUT", body: "abcd", headers: { ...t.headers, "content-type": "application/pdf" } });
    expect(wrong.ok).toBe(false);
  });

  it("multipart browser upload of a file over 8 MB", async () => {
    const size = 9 * MiB + 123;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const result = await browser.upload(`${folder}/multi/big.bin`, new Blob([bytes], { type: "application/octet-stream" }), {
      access: "private",
      handleUploadUrl: routeUrl,
      multipart: true,
      contentType: "application/octet-stream",
    });
    created.push(result.pathname);
    // Two parts: 8 MB + the rest. Some S3-compatible servers write the quotes as &#34; (AWS itself sends plain quotes).
    expect(result.etag).toMatch(/-2("|&#34;)?$/);

    const got = await storage.get(result.url, { access: "private" });
    const back = new Uint8Array(await new Response(got!.stream).arrayBuffer());
    expect(back.length).toBe(size);
    expect(back[0]).toBe(bytes[0]);
    expect(back[8 * MiB]).toBe(bytes[8 * MiB]);
    expect(back[size - 1]).toBe(bytes[size - 1]);
  }, 60_000);

  it("presigned POST form to a server-chosen path (website attachments)", async () => {
    const token = await storage.generateClientTokenFromReadWriteToken({
      pathname: `${folder}/website/brochure.pdf`,
      addRandomSuffix: true,
      maximumSizeInBytes: 1024,
      allowedContentTypes: ["application/pdf"],
    });
    const t = JSON.parse(token.slice(3)) as { step: string; pathname: string; url: string; uploadUrl: string; fields: Record<string, string> };
    expect(t.step).toBe("post");
    const form = new FormData();
    for (const [k, v] of Object.entries(t.fields)) form.append(k, v);
    form.append("file", new Blob(["%PDF-1.4 tiny"], { type: "application/pdf" }), "brochure.pdf");
    const res = await fetch(t.uploadUrl, { method: "POST", body: form });
    expect(res.status).toBeLessThan(300);
    created.push(t.pathname);
    expect((await storage.head(t.url)).size).toBe(13);

    // Over the size cap: S3's policy refuses it.
    const big = new FormData();
    for (const [k, v] of Object.entries(t.fields)) big.append(k, v);
    big.append("file", new Blob([new Uint8Array(2048)], { type: "application/pdf" }), "big.pdf");
    expect((await fetch(t.uploadUrl, { method: "POST", body: big })).ok).toBe(false);
  });
});
