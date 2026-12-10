/**
 * The Audio Translation endpoints, end to end, with the outside services faked:
 *   - Groq (Whisper + Llama), Anthropic and Fireflies: a stand-in for `fetch` that records every request,
 *     so these tests can say exactly what would have been sent.
 *   - Supabase Storage: a small real HTTP server on localhost (the storage client talks to it for real).
 *   - ffmpeg and the PDF writer are the real ones.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import os from "node:os";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDocumentRequest, buildFollowupRequest, FOLLOWUP_SYSTEM_PROMPT, SYSTEM_PROMPT } from "./prompts";

type Server = typeof import("./server");

// ---- a stand-in for Groq / Anthropic / Fireflies ---------------------------------------------------------

interface Upstream { url: string; method: string; headers: Record<string, string>; body: unknown; form?: FormData }
let upstream: Upstream[] = [];
let upstreamReply: (call: Upstream) => Response | Promise<Response> = () => new Response("{}", { status: 500 });
const realFetch = globalThis.fetch;

function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!/^https:\/\/api\.(groq\.com|anthropic\.com|fireflies\.ai)\//.test(url)) return realFetch(input, init);
  const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  const call: Upstream = { url, method: init.method ?? "GET", headers, body: undefined };
  if (init.body instanceof FormData) call.form = init.body;
  else if (typeof init.body === "string") call.body = JSON.parse(init.body);
  upstream.push(call);
  return Promise.resolve(upstreamReply(call));
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });
const groqText = (text: string) => json({ choices: [{ message: { content: text } }] });

// ---- a stand-in for Supabase Storage (real HTTP on localhost) ---------------------------------------------

let storage: http.Server;
let storageUrl = "";
const objects = new Map<string, Buffer>();
let storageCalls: string[] = [];

beforeAll(async () => {
  storage = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      storageCalls.push(`${req.method} ${url.pathname}`);
      const sign = url.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/);
      const get = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
      if (req.method === "POST" && sign) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ url: `/object/upload/sign/${sign[1]}/${sign[2]}?token=tok-${sign[2]}` }));
      } else if (req.method === "GET" && get && objects.has(decodeURIComponent(get[2]))) {
        const body = objects.get(decodeURIComponent(get[2])) as Buffer;
        res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": body.length });
        res.end(body);
      } else if (req.method === "DELETE" && url.pathname === "/storage/v1/object/recordings") {
        for (const name of (JSON.parse(Buffer.concat(chunks).toString() || "{}").prefixes ?? []) as string[]) objects.delete(name);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("[]");
      } else {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Object not found", error: "not_found", statusCode: "404" }));
      }
    });
  });
  await new Promise<void>((resolve) => storage.listen(0, "127.0.0.1", resolve));
  storageUrl = `http://127.0.0.1:${(storage.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => storage.close(() => resolve())));

// ---- loading the server with chosen settings --------------------------------------------------------------

const BASE_ENV: Record<string, string> = { GROQ_API_KEY: "test-groq-key" };

/** The server reads its settings when it is loaded, so each test loads a fresh copy with its own settings. */
async function load(env: Record<string, string> = BASE_ENV): Promise<Server> {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const key of ["GROQ_API_KEY", "ANTHROPIC_API_KEY", "DOCUMENT_PROVIDER", "FIREFLIES_API_KEY", "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_WORKSPACE_ID"]) vi.stubEnv(key, "");
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import("./server");
}
const post = (body: unknown) => new Request("http://erp.test/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  upstream = [];
  storageCalls = [];
  objects.clear();
  upstreamReply = () => new Response("{}", { status: 500 });
  vi.stubGlobal("fetch", fakeFetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ---- health -----------------------------------------------------------------------------------------------

describe("GET /health", () => {
  it("answers with the new name and says what is missing when nothing is set up", async () => {
    const s = await load({});
    const res = await s.healthResponse();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({
      ok: true, configured: false, transcriptionConfigured: false, documentConfigured: false, storageConfigured: false,
      firefliesConfigured: false, agent: "Audio Translation", provider: "Groq Whisper + Groq Llama 3.3 (100% Free)",
      maxUploadMb: 200, chunkMinutes: 15, anthropicWorkspaceId: null, release: "local",
      models: { transcription: "whisper-large-v3-turbo", document: "llama-3.3-70b-versatile", followup: "llama-3.3-70b-versatile" },
    });
  });

  it("is configured with a Groq key and the three Supabase settings; the Anthropic key switches the writer to Claude", async () => {
    const s = await load({ ...BASE_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "svc", FIREFLIES_API_KEY: "ff", ANTHROPIC_API_KEY: "ant", ANTHROPIC_WORKSPACE_ID: "wrk_1" });
    const body = await (await s.healthResponse()).json();
    expect(body).toMatchObject({
      configured: true, storageConfigured: true, firefliesConfigured: true, supabaseUrl: "https://x.supabase.co", supabaseAnonKey: "anon",
      provider: "Groq Whisper + Anthropic Claude", anthropicWorkspaceId: "wrk_1", models: { document: "claude-sonnet-5-5", followup: "claude-sonnet-5-5" },
    });
    expect(JSON.stringify(body)).not.toContain("svc"); // the service-role key never leaves the server
  });
});

// ---- generate ----------------------------------------------------------------------------------------------

describe("POST /generate", () => {
  const minutes = { documentType: "minutes", outputLanguage: "English", customInstructions: "", template: "", blankPolicy: "not-discussed", transcript: "[00:00:01] Speaker 1: We agreed to send the proposal by Friday.", metadata: { filename: "m.m4a", durationLabel: "00:01:00" } };

  it("asks for a transcript first", async () => {
    const s = await load();
    const res = await s.generateResponse(post({ ...minutes, transcript: "  " }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "A transcript is required before generating a document." });
  });

  it("rejects a body that is not JSON", async () => {
    const s = await load();
    const res = await s.generateResponse(post("not json"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON request." });
  });

  it("says so when Groq is not set up (as in the original, after its four attempts: a missing key answers 503, which is retried)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const s = await load({});
      const pending = s.generateResponse(post(minutes));
      await vi.advanceTimersByTimeAsync(30_000);
      const res = await pending;
      expect(res.status).toBe(503);
      expect((await res.json()).error).toBe("Groq is not configured yet. Add GROQ_API_KEY to the Vercel environment, then redeploy.");
      expect(upstream).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the original prompts to Groq and returns the document", async () => {
    upstreamReply = () => groqText("  # MCCIA MEETING MINUTES\n\nDecision: send the proposal.  ");
    const s = await load();
    const res = await s.generateResponse(post(minutes));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ document: "# MCCIA MEETING MINUTES\n\nDecision: send the proposal.", model: "llama-3.3-70b-versatile", provider: "Groq", processingMode: "direct" });
    expect(upstream).toHaveLength(1);
    expect(upstream[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(upstream[0].headers.authorization).toBe("Bearer test-groq-key");
    expect(upstream[0].body).toEqual({
      model: "llama-3.3-70b-versatile", max_tokens: 8192, temperature: 0.1,
      messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: buildDocumentRequest(minutes) }],
    });
  });

  it("writes with Claude when the provider is Anthropic", async () => {
    upstreamReply = () => json({ content: [{ type: "text", text: "Claude wrote this" }, { type: "tool_use" }] });
    const s = await load({ ...BASE_ENV, ANTHROPIC_API_KEY: "ant-key", ANTHROPIC_WORKSPACE_ID: "wrk_9" });
    const res = await s.generateResponse(post(minutes));
    expect(await res.json()).toEqual({ document: "Claude wrote this", model: "claude-sonnet-5-5", provider: "Anthropic", processingMode: "direct" });
    expect(upstream[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(upstream[0].headers).toMatchObject({ "x-api-key": "ant-key", "anthropic-version": "2023-06-01", "anthropic-workspace-id": "wrk_9" });
    expect(upstream[0].body).toEqual({ model: "claude-sonnet-5-5", max_tokens: 8192, temperature: 0.1, system: SYSTEM_PROMPT, messages: [{ role: "user", content: buildDocumentRequest(minutes) }] });
  });

  it("works through a long transcript in stages, then appends the exact transcript to a report", async () => {
    const long = Array.from({ length: 900 }, (_, i) => `[00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}] Speaker 1: Discussion point number ${i} about the committee agenda and member follow-ups.`).join("\n");
    expect(Buffer.byteLength(long)).toBeGreaterThan(24_000);
    upstreamReply = (call) => {
      const system = (call.body as { messages: { content: string }[] }).messages[0].content;
      return groqText(system.startsWith("You extract evidence") ? "Topics: agenda" : "# Report\n\nBody\n\nAppendix: Full Transcript\n\nWRONG ELSEWHERE");
    };
    const s = await load();
    const res = await s.generateResponse(post({ ...minutes, documentType: "report", transcript: long }));
    const body = await res.json();
    expect(body.processingMode).toBe("staged-long-transcript");
    expect(body.document).toBe(`# Report\n\nBody\n\nAppendix: Full Transcript\n\n${long}`);
    const evidenceCalls = upstream.filter((c) => (c.body as { messages: { content: string }[] }).messages[0].content.startsWith("You extract evidence"));
    expect(evidenceCalls.length).toBeGreaterThan(1);
    expect((evidenceCalls[0].body as { max_tokens: number }).max_tokens).toBe(1800);
    expect((evidenceCalls[0].body as { messages: { content: string }[] }).messages[1].content).toMatch(/^Meeting transcript part 1 of \d+\n\nTRANSCRIPT CHUNK:\n/);
    const last = upstream.at(-1)?.body as { messages: { content: string }[] };
    expect(last.messages[0].content).toBe(SYSTEM_PROMPT);
    expect(last.messages[1].content).toMatch(/TRANSCRIPT OR TRANSCRIPT EVIDENCE:\n\[Part 1\]\nTopics: agenda/);
  });

  it("falls back to the timestamp-grounded extractive document when the AI rate limit is reached", async () => {
    upstreamReply = () => json({ error: { message: "rate limited" } }, 429, { "retry-after": "0.001" });
    const s = await load();
    const res = await s.generateResponse(post({ ...minutes, transcript: "[00:00:01] Priya: We need to share the revised proposal with the member companies by tomorrow." }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ model: "timestamped extractive mode", provider: "MCCIA quota-safe fallback", processingMode: "quota-fallback" });
    expect(body.warning).toBe("The AI rate limit was reached, so MCCIA created a timestamp-grounded extractive document without inventing content.");
    expect(body.document).toMatch(/MCCIA MEETING MINUTES/);
    expect(body.document).toMatch(/\[00:00:01\] Priya/);
    expect(upstream).toHaveLength(4); // tried four times before giving up
  });

  it("does not fall back for a template: it says to try again", async () => {
    upstreamReply = () => json({ error: { message: "rate limited" } }, 429, { "retry-after": "0.001" });
    const s = await load();
    const res = await s.generateResponse(post({ ...minutes, documentType: "template", template: "# Title\n[date]" }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("The AI rate limit was reached temporarily. Template filling needs the AI model; your transcript is safe, so please try again in a moment.");
  });

  it("passes other errors from the AI on with their status", async () => {
    upstreamReply = () => json({ error: { message: "bad key" } }, 401);
    const s = await load();
    const res = await s.generateResponse(post(minutes));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "bad key" });
    expect(upstream).toHaveLength(1); // 401 is not retried
  });

  it("reports an empty answer from the AI", async () => {
    upstreamReply = () => groqText("   ");
    const s = await load();
    const res = await s.generateResponse(post(minutes));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "The AI returned no document text." });
  });
});

// ---- follow-up tools ---------------------------------------------------------------------------------------

describe("POST /document/followup", () => {
  const document = "# Minutes\n\nDecision: approve the budget.";

  it("needs a document and a known action", async () => {
    const s = await load();
    let res = await s.followupResponse(post({ action: "translate", document: " " }));
    expect([res.status, (await res.json()).error]).toEqual([400, "A generated document is required for this action."]);
    res = await s.followupResponse(post({ action: "poem", document }));
    expect([res.status, (await res.json()).error]).toEqual([400, "Choose translation, executive version, or attendee email."]);
  });

  it.each([
    ["translate", { targetLanguage: "Marathi" }, 16_000],
    ["executive", {}, 8192],
    ["email", {}, 8192],
  ])("%s: sends the original follow-up prompt and answers with the new version", async (action, extra, maxTokens) => {
    upstreamReply = () => groqText("transformed");
    const s = await load();
    const input = { action, document, ...extra };
    const res = await s.followupResponse(post(input));
    expect(await res.json()).toEqual({ document: "transformed", action, targetLanguage: action === "translate" ? "Marathi" : undefined, model: "llama-3.3-70b-versatile", provider: "Groq" });
    expect(upstream[0].body).toEqual({
      model: "llama-3.3-70b-versatile", max_tokens: maxTokens, temperature: 0.1,
      messages: [{ role: "system", content: FOLLOWUP_SYSTEM_PROMPT }, { role: "user", content: buildFollowupRequest(input) }],
    });
  });

  it("tells people their original document is safe when the AI rate limit is reached", async () => {
    upstreamReply = () => json({ error: { message: "slow down" } }, 429, { "retry-after": "0.001" });
    const s = await load();
    const res = await s.followupResponse(post({ action: "executive", document }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("The AI rate limit was reached. Your original document is safe; please try this tool again in a moment.");
  });
});

// ---- PDF ---------------------------------------------------------------------------------------------------

describe("POST /pdf", () => {
  it("needs a document", async () => {
    const s = await load({});
    const res = await s.pdfResponse(post({ document: "  " }));
    expect([res.status, (await res.json()).error]).toEqual([400, "Generate a document before downloading a PDF."]);
  });

  it("returns a PDF download named after the title, with the Hindi and Marathi text in it", async () => {
    const s = await load({});
    const res = await s.pdfResponse(post({ document: "MCCIA MEETING MINUTES\n\nबैठक आणि English\n\n| # | Action |\n| --- | --- |\n| 1 | निमंत्रण पाठवा |", title: "Meeting: Pune / Q3" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="meeting-pune-q3.pdf"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    expect(Number(res.headers.get("content-length"))).toBe(bytes.length);
    expect(bytes.length).toBeGreaterThan(10_000);
  });

  it("uses MCCIA Document as the default title", async () => {
    const s = await load({});
    const res = await s.pdfResponse(post({ document: "Hello" }));
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="mccia-document.pdf"');
  });
});

// ---- Fireflies ---------------------------------------------------------------------------------------------

describe("POST /import/fireflies", () => {
  const link = "https://app.fireflies.ai/view/Weekly-Sync::abc_DEF-123";
  const transcript = { title: "Committee review", date: 1700000000000, sentences: [
    { index: 2, speaker_name: "Aarushi", start_time: 8, end_time: 12, text: "Let us begin." },
    { index: 1, speaker_name: "Priya", start_time: 2.5, end_time: 7.5, text: "नमस्ते everyone." },
  ] };

  it("rejects links that are not Fireflies transcript links", async () => {
    const s = await load({ FIREFLIES_API_KEY: "ff" });
    const res = await s.firefliesImportResponse(post({ url: "https://example.com/view/x::abc_DEF-123" }));
    expect([res.status, (await res.json()).error]).toEqual([400, "Paste a valid Fireflies transcript link, such as an app.fireflies.ai/view link."]);
  });

  it("says so when the Fireflies key is missing", async () => {
    const s = await load({});
    const res = await s.firefliesImportResponse(post({ url: link }));
    expect([res.status, (await res.json()).error]).toEqual([503, "Fireflies import is not configured yet. Add FIREFLIES_API_KEY to the Vercel environment, then redeploy."]);
  });

  it("imports the transcript with the speaker names and timestamps from Fireflies", async () => {
    upstreamReply = () => json({ data: { transcript } });
    const s = await load({ FIREFLIES_API_KEY: "ff-key" });
    const res = await s.firefliesImportResponse(post({ url: link }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: "[00:00:02] Priya: नमस्ते everyone.\n[00:00:08] Aarushi: Let us begin.",
      duration: 12, durationLabel: "00:00:12", speakerCount: 2, speakers: ["Priya", "Aarushi"], title: "Committee review", meetingDate: 1700000000000,
      filename: "Committee review.fireflies", dominantLanguages: "Imported from Fireflies", audioQuality: "Fireflies transcript available",
      model: "Fireflies transcript", provider: "Fireflies.ai", transcriptionMode: "fireflies-import", diarizationAvailable: true,
    });
    expect(upstream[0].url).toBe("https://api.fireflies.ai/graphql");
    expect(upstream[0].headers.authorization).toBe("Bearer ff-key");
    expect((upstream[0].body as { variables: unknown }).variables).toEqual({ transcriptId: "abc_DEF-123" });
  });

  it("passes on Fireflies errors, and says when the meeting cannot be found", async () => {
    const s = await load({ FIREFLIES_API_KEY: "ff-key" });
    upstreamReply = () => json({ errors: [{ message: "Invalid token" }] });
    let res = await s.firefliesImportResponse(post({ url: link }));
    expect([res.status, (await res.json()).error]).toEqual([400, "Invalid token"]);
    upstreamReply = () => json({ data: { transcript: null } });
    res = await s.firefliesImportResponse(post({ url: link }));
    expect([res.status, (await res.json()).error]).toEqual([404, "The Fireflies meeting was not found or is not accessible with this API key."]);
    upstreamReply = () => json({ data: { transcript: { title: "Empty", sentences: [] } } });
    res = await s.firefliesImportResponse(post({ url: link }));
    expect([res.status, (await res.json()).error]).toEqual([500, "This Fireflies meeting does not contain a completed transcript yet."]);
  });
});

// ---- upload slot + transcription (real ffmpeg, fake Groq and Storage) ------------------------------------

/** A mono 16-bit WAV of a steady tone. */
function wav(seconds: number, rate = 8000): Buffer {
  const samples = seconds * rate;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12_000), i * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8); head.write("fmt ", 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const storageEnv = () => ({ ...BASE_ENV, SUPABASE_URL: storageUrl, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" });
const leftoverTempDirs = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("mccia-groq-"));

describe("POST /uploads/storage-token", () => {
  it("says so when storage is not set up", async () => {
    const s = await load();
    const res = await s.storageTokenResponse(post({ filename: "a.mp3" }));
    expect([res.status, (await res.json()).error]).toEqual([503, "Large-file storage is not configured. Add SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY to the environment."]);
  });

  it("only accepts audio and video file names", async () => {
    const s = await load(storageEnv());
    const res = await s.storageTokenResponse(post({ filename: "notes.txt" }));
    expect([res.status, (await res.json()).error]).toEqual([415, "Unsupported recording filename."]);
  });

  it("hands out a one-time upload slot with a safe, unique name", async () => {
    const s = await load(storageEnv());
    const res = await s.storageTokenResponse(post({ filename: "../../Meeting #1 (final).M4A" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.bucket).toBe("recordings");
    expect(body.path).toMatch(/^[0-9a-f-]{36}-Meeting-1-final-.M4A$/);
    expect(body.token).toBe(`tok-${body.path}`);
    expect(body.signedUrl).toContain(storageUrl);
    expect(storageCalls).toEqual([`POST /storage/v1/object/upload/sign/recordings/${body.path}`]);
  });
});

describe("POST /transcribe", () => {
  it("needs the Groq key, a valid upload reference", async () => {
    let s = await load({});
    let res = await s.transcribeResponse(post({ path: "x.wav" }));
    expect([res.status, (await res.json()).error]).toEqual([503, "Groq is not configured yet. Add GROQ_API_KEY to the Vercel environment, then redeploy."]);
    s = await load(storageEnv());
    res = await s.transcribeResponse(post({ path: "../secret.txt" }));
    expect([res.status, (await res.json()).error]).toEqual([400, "Invalid recording upload reference."]);
    res = await s.transcribeResponse(post({ path: "a/b.wav" }));
    expect(res.status).toBe(400);
  });

  it("converts the recording with ffmpeg, transcribes it with Whisper, joins the chunks, and deletes the upload and the temporary files", async () => {
    objects.set("abc-meeting.wav", wav(3));
    upstreamReply = () => json({ language: "english", text: "Hello world", segments: [{ start: 0.5, end: 2.5, text: " Hello world " }] });
    const before = leftoverTempDirs();
    const s = await load(storageEnv());
    const res = await s.transcribeResponse(post({ path: "abc-meeting.wav", filename: "meeting.wav", mimeType: "audio/wav", durationSeconds: 3 }));
    expect(await res.clone().json()).toMatchObject({
      text: "[00:00:00] Speaker 1: Hello world", plainText: "Hello world", duration: 3, durationLabel: "00:00:03", speakerCount: 1, speakers: ["Speaker 1"],
      detectedLanguages: ["english"], filename: "meeting.wav", dominantLanguages: "english", audioQuality: "Processable", model: "whisper-large-v3-turbo",
      provider: "Groq Whisper", transcriptionMode: "chunked-segment-timestamps", chunkCount: 1, diarizationAvailable: false,
    });
    expect(res.status).toBe(200);

    // what went to Groq: one MP3 chunk and the original Whisper settings
    expect(upstream).toHaveLength(1);
    expect(upstream[0].url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(upstream[0].headers.authorization).toBe("Bearer test-groq-key");
    const form = upstream[0].form as FormData;
    expect(form.get("model")).toBe("whisper-large-v3-turbo");
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.get("timestamp_granularities[]")).toBe("segment");
    expect(form.get("temperature")).toBe("0");
    expect(form.get("prompt")).toBe("This is an MCCIA meeting. Preserve Hindi and Marathi in Devanagari and English words in English. Transcribe faithfully; do not translate or summarize.");
    const file = form.get("file") as File;
    expect(file.name).toBe("chunk-000.mp3");
    expect(file.type).toBe("audio/mpeg");
    const mp3 = Buffer.from(await file.arrayBuffer());
    expect(mp3.length).toBeGreaterThan(1000);
    expect(mp3[0] === 0xff || mp3.subarray(0, 3).toString() === "ID3").toBe(true); // a real MP3 stream

    // private storage: downloaded once, then the temporary upload is deleted; no temporary folder is left behind
    expect(storageCalls).toEqual(["GET /storage/v1/object/recordings/abc-meeting.wav", "DELETE /storage/v1/object/recordings"]);
    expect(objects.has("abc-meeting.wav")).toBe(false);
    expect(leftoverTempDirs()).toEqual(before);
  }, 60_000);

  it("cuts a long recording into chunks and puts each chunk's words at the right time", async () => {
    objects.set("long.wav", wav(6 * 60 + 10));
    let n = 0;
    upstreamReply = () => { n += 1; return json({ language: n === 1 ? "en" : "hi", text: `part ${n}`, segments: [{ start: 1, end: 4, text: `part ${n}` }] }); };
    const s = await load({ ...storageEnv(), GROQ_CHUNK_MINUTES: "5", GROQ_CHUNK_CONCURRENCY: "1" });
    const res = await s.transcribeResponse(post({ path: "long.wav", filename: "long.wav", durationSeconds: 370 }));
    const body = await res.json();
    expect(body.chunkCount).toBe(2);
    expect(body.text).toBe("[00:00:01] Speaker 1: part 1\n[00:05:01] Speaker 1: part 2");
    expect(body.durationLabel).toBe("00:06:10");
    expect(body.dominantLanguages).toBe("en, hi");
    const names = upstream.map((c) => (c.form?.get("file") as File).name);
    expect(names).toEqual(["chunk-000.mp3", "chunk-001.mp3"]);
  }, 90_000);

  it("explains the Groq allowance when it is used up, and still deletes the upload", async () => {
    objects.set("busy.wav", wav(2));
    upstreamReply = () => json({ error: { message: "rate limit" } }, 429, { "retry-after": "0.001" });
    const before = leftoverTempDirs();
    const s = await load(storageEnv());
    const res = await s.transcribeResponse(post({ path: "busy.wav", filename: "busy.wav", durationSeconds: 2 }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("Groq's free transcription allowance is temporarily exhausted. Please wait for the limit to reset and try again.");
    expect(upstream).toHaveLength(4);
    expect(objects.has("busy.wav")).toBe(false);
    expect(leftoverTempDirs()).toEqual(before);
  }, 60_000);

  it("rejects something that is not audio and still deletes the upload", async () => {
    objects.set("fake.wav", Buffer.from("this is not audio at all"));
    const s = await load(storageEnv());
    const res = await s.transcribeResponse(post({ path: "fake.wav", filename: "fake.wav", durationSeconds: 1 }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/^Audio preparation failed/);
    expect(upstream).toHaveLength(0);
    expect(objects.has("fake.wav")).toBe(false);
  }, 60_000);

  it("says storage was not ready when the recording is not there (after four tries, waiting 0.5, 1 and 2 seconds)", async () => {
    const s = await load(storageEnv());
    const res = await s.transcribeResponse(post({ path: "missing.wav", filename: "missing.wav" }));
    expect([res.status, (await res.json()).error]).toEqual([502, "The recording uploaded, but storage was not ready to read it. Please try once more."]);
    expect(storageCalls.filter((c) => c.startsWith("GET"))).toHaveLength(4);
  }, 30_000);
});
