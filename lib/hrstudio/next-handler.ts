/**
 * HR Studio inside ERP1: the one place that connects HR Studio's own Express API (lib/hrstudio/server, copied from the original without
 * changes to its logic) to a Next.js route handler (app/api/hr/[[...path]]/route.ts).
 *
 * It does three things the original did in server.ts / server/vercel.ts:
 *  1. opens the store once per server process and builds the Express app with the same options as the original server.ts did;
 *  2. turns a Next.js `Request` into the Node request the Express app expects, and the Express response back into a `Response`;
 *  3. answers 503 with the original's "database is not connected" message when the store cannot be opened;
 *  4. gives the signed-in ERP1 person their HR Studio session first (lib/hrstudio/sso.ts), so there is one sign-in, not two.
 *
 * Differences from the original, all technical (see HRMS-INTEGRATION.md):
 *  - company registration, the sample-account buttons and HR Studio's own sign-in and password endpoints are off (people sign in to ERP1);
 *  - the store is chosen by DATABASE_PATH first (a local SQLite file, the original's local mode) and only then DATABASE_URL (Neon). In the
 *    original DATABASE_URL came first; in ERP1 it is always set (it is ERP1's own database), so the order is reversed;
 *  - the request path arrives as /api/hr/... and is handed to Express as /api/... exactly as the original routes expect it.
 */
import "server-only";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { resolve } from "node:path";
import { createApp } from "./server/app";
import { openCloudStore } from "./server/cloud-store";
import { configuredMailer } from "./server/integrations";
import { Store } from "./server/store";
import { ensureHrSession, sessionCookie, sessionToken, type ErpIdentity } from "./sso";
import { syncErpDirectory, type ErpDirectory, type SyncResult } from "./erp-people";

type ExpressApp = ReturnType<typeof createApp>;
interface HrRuntime {
  app: ExpressApp;
  store: Store;
  secureCookies: boolean;
}

const globalForHr = globalThis as unknown as { __hrStudioRuntime?: Promise<HrRuntime> };

/**
 * Same options as the original server.ts used for a local / single-server run, except that company registration and the sample-account
 * buttons are off: people come in through the ERP1 sign-in (lib/hrstudio/sso.ts).
 */
async function initialize(): Promise<HrRuntime> {
  const env = process.env;
  const store =
    env.DATABASE_PATH
      ? new Store(resolve(env.DATABASE_PATH))
      : await openCloudStore();
  try {
    const secureCookies = env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : env.NODE_ENV === "production";
    const app = createApp(store, {
      secureCookies,
      appUrl: env.APP_URL && !env.APP_URL.includes("MY_APP_URL") ? env.APP_URL : undefined,
      mailer: configuredMailer(),
      registrationOpen: false,
      demoLoginEnabled: false,
    });
    return { app, store, secureCookies };
  } catch (error) {
    await store.close();
    throw error;
  }
}

function hrApp(): Promise<HrRuntime> {
  // Concurrent first requests share one start-up; a failed start-up is tried again on the next request.
  return (globalForHr.__hrStudioRuntime ??= initialize().catch((error) => {
    globalForHr.__hrStudioRuntime = undefined;
    throw error;
  }));
}

const SYNC_EVERY_MS = 60 * 1000;
const globalForSync = globalThis as unknown as { __hrDirectorySyncedAt?: number };

async function syncDue(store: Store, load: () => Promise<ErpDirectory>) {
  const now = Date.now();
  if (globalForSync.__hrDirectorySyncedAt && now - globalForSync.__hrDirectorySyncedAt < SYNC_EVERY_MS) return;
  globalForSync.__hrDirectorySyncedAt = now;
  try {
    await syncErpDirectory(store, await load());
  } catch (error) {
    globalForSync.__hrDirectorySyncedAt = undefined;
    console.error("HR Studio: could not bring in the ERP's people", error);
  }
}

/**
 * ERPOne: brings the ERP's people and departments into HR Studio now (after a person or department is saved in Settings).
 * Does nothing when HR Studio's database or company workspace isn't set up yet.
 */
export async function syncHrDirectoryNow(load: () => Promise<ErpDirectory>): Promise<SyncResult | null> {
  try {
    const { store } = await hrApp();
    const result = await syncErpDirectory(store, await load());
    globalForSync.__hrDirectorySyncedAt = Date.now();
    return result;
  } catch (error) {
    console.error("HR Studio: could not bring in the ERP's people", error);
    return null;
  }
}

/** ERPOne: HR Studio's store, for the onboarding import (Settings > Users > Import from Excel). null, with the reason, when it can't be opened. */
export async function hrStoreForImport(): Promise<{ store: Store | null; note?: string }> {
  try {
    return { store: (await hrApp()).store };
  } catch {
    return { store: null, note: "its database could not be opened" };
  }
}

/**
 * Collects what Express writes instead of sending it down a socket. Express replaces a response's prototype on entry
 * (app.response), so the overrides are own properties set in the constructor, not class methods.
 */
class CapturedResponse extends ServerResponse {
  readonly chunks: Buffer[] = [];
  readonly whenDone: Promise<void>;

  constructor(req: IncomingMessage) {
    super(req);
    let sent = false;
    let resolveDone!: () => void;
    this.whenDone = new Promise<void>((done) => (resolveDone = done));
    const self = this as unknown as Record<string, unknown>;
    // Express asks res.headersSent in its error path; nothing has gone to a socket, so answer from what was written.
    Object.defineProperty(this, "headersSent", { get: () => sent, configurable: true });

    self.writeHead = (statusCode: number, ...rest: unknown[]) => {
      this.statusCode = statusCode;
      if (typeof rest[0] === "string") this.statusMessage = rest[0];
      const headers = rest.find((r) => r && typeof r === "object") as Record<string, number | string | string[]> | undefined;
      if (headers) for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
      sent = true;
      return this;
    };
    self.write = (chunk: unknown, encodingOrCallback?: unknown, callback?: unknown) => {
      sent = true;
      if (chunk != null && chunk !== "") {
        this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string, typeof encodingOrCallback === "string" ? (encodingOrCallback as BufferEncoding) : "utf8"));
      }
      const done = typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
      if (typeof done === "function") (done as () => void)();
      return true;
    };
    self.end = (chunk?: unknown, encodingOrCallback?: unknown, callback?: unknown) => {
      if (typeof chunk === "function") {
        (chunk as () => void)();
      } else {
        (self.write as (c: unknown, e?: unknown, cb?: unknown) => boolean)(chunk, encodingOrCallback, callback);
      }
      sent = true;
      self.finished = true;
      queueMicrotask(() => {
        this.emit("finish");
        this.emit("close");
        resolveDone();
      });
      return this;
    };
  }
}

/** The part of the address Express and the original's rate limiter read (req.ip). */
function clientAddress(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "127.0.0.1";
}

/** The internal header that carries the ERP1 organisation profile to the payslip page (set here, never taken from the browser). */
const PROFILE_HEADER = "x-erp-company-profile";
const PAYSLIP_PATH = /^\/api\/suite\/payroll\/[^/]+\/payslip\/[^/]+$/;

/** HR Studio's own sign-in, registration, sample-account and password endpoints: sign-in happens in ERP1, so they are not offered. */
const OWN_SIGN_IN = /^\/api\/auth\/(login|register|demo|password)$/;

const noStore = { "Cache-Control": "no-store" };

/**
 * Runs one request through the HR Studio Express app. `expressPath` is the path Express sees (e.g. /api/auth/me).
 * `identity` is the signed-in ERP1 person; their HR Studio session is set up first (lib/hrstudio/sso.ts). Without it (the device events
 * endpoint, which has its own keys) the request goes straight through.
 */
export async function runHrStudio(request: Request, expressPath: string, identity?: ErpIdentity | null): Promise<Response> {
  if (identity && OWN_SIGN_IN.test(expressPath))
    return Response.json({ error: "Sign in with your ERP1 account." }, { status: 404, headers: noStore });
  let app: ExpressApp, store: Store, secureCookies: boolean;
  try {
    ({ app, store, secureCookies } = await hrApp());
  } catch {
    console.error("HR Studio could not open its database. Check DATABASE_PATH (or DATABASE_URL) and the database setup.");
    return Response.json(
      { error: "The HR Studio database is not connected yet. Complete the server database setup and try again." },
      { status: 503, headers: noStore },
    );
  }

  // One sign-in: the ERP1 person gets (or already has) their HR Studio session.
  let newSession: string | null = null;
  let cookieHeader = request.headers.get("cookie") ?? "";
  if (identity) {
    const sso = await ensureHrSession(store, identity, sessionToken(cookieHeader));
    if (!sso.ok) return Response.json({ error: sso.message }, { status: sso.status, headers: noStore });
    newSession = sso.token;
    if (newSession) {
      // Replace any old HR Studio session cookie the browser sent with the new one, for this request.
      const others = cookieHeader.split(";").map((part) => part.trim()).filter((part) => part && !part.startsWith("hrstudio_session="));
      cookieHeader = [...others, `hrstudio_session=${newSession}`].join("; ");
    }
  }

  // ERPOne: keep HR Studio's directory in step with the ERP's people and departments (at most once a minute per server).
  if (identity?.directory && !identity.demoRole) await syncDue(store, identity.directory);

  const url = new URL(request.url);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const body = hasBody ? Buffer.from(await request.arrayBuffer()) : null;

  const socket = new Socket();
  Object.defineProperty(socket, "remoteAddress", { value: clientAddress(request) });
  if (url.protocol === "https:") Object.defineProperty(socket, "encrypted", { value: true });
  const req = new IncomingMessage(socket);
  req.method = request.method;
  req.url = `${expressPath}${url.search}`;
  req.httpVersion = "1.1";
  req.httpVersionMajor = 1;
  req.httpVersionMinor = 1;
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => (headers[name.toLowerCase()] = value));
  if (identity) headers.cookie = cookieHeader;
  // The organisation profile for a payslip's company block: always dropped from what the browser sent, added here only for a payslip.
  delete headers[PROFILE_HEADER];
  if (identity?.companyProfile && request.method === "GET" && PAYSLIP_PATH.test(expressPath)) {
    try {
      headers[PROFILE_HEADER] = Buffer.from(JSON.stringify(await identity.companyProfile()), "utf8").toString("base64");
    } catch {
      // No profile: the payslip's company fields are simply blank.
    }
  }
  // Express reads the host from the header; keep the one the browser sent.
  if (!headers.host) headers.host = url.host;
  // The body parser only reads a body when the request says it has one.
  if (body && body.length && !headers["content-length"] && !headers["transfer-encoding"]) headers["content-length"] = String(body.length);
  req.headers = headers;
  if (body && body.length) req.push(body);
  req.push(null);

  const res = new CapturedResponse(req);
  (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
  await res.whenDone;

  const out = new Headers();
  for (const [name, value] of Object.entries(res.getHeaders())) {
    if (value == null) continue;
    if (Array.isArray(value)) for (const v of value) out.append(name, String(v));
    else out.set(name, String(value));
  }
  if (newSession) out.append("Set-Cookie", sessionCookie(newSession, secureCookies));
  const status = res.statusCode || 200;
  const empty = status === 204 || status === 304 || request.method === "HEAD";
  return new Response(empty ? null : new Uint8Array(Buffer.concat(res.chunks)), { status, headers: out });
}
