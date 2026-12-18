/**
 * The website API's front door (/api/public/v1/...). Only the website's server can call it:
 * every request must be signed with the shared secret (lib/public-api/signing.ts).
 *
 * In order: set up? → our key? → not older than 5 minutes → signature matches the exact request →
 * not seen before (replay) → per-visitor and per-key limits → request key (create calls: the same
 * key twice returns the first answer, so a double-submitted form makes one record) → the body is
 * checked again here (zod) → the endpoint runs.
 *
 * Messages are plain sentences the website can show a visitor as they are.
 */
import type { ZodType } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/db";
import { apiRequests, settings } from "@/db/schema";
import { effectiveOff, isLiveCopy, modulesOfPublicPath } from "@/lib/modules";
import { UserFacingError } from "@/db/quote-writer";
import { countHit, PER_KEY, PER_VISITOR, secondsLeft, type LimitKind } from "./limits";
import { HEADER, MAX_SKEW_SECONDS, signatureMatches } from "./signing";

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
  /** A download (e.g. a PDF) instead of a JSON answer. */
  file?: { bytes: Uint8Array; name: string; type: string };
}

export interface PublicContext<T> {
  db: DB;
  body: T;
  visitorIp: string;
  now: Date;
  url: URL;
  params: Record<string, string>;
}

export interface PublicOptions<T> {
  /** Shown in the request log, e.g. "POST /enquiries". */
  endpoint: string;
  limit: LimitKind;
  /** Create calls need a request key (Idempotency-Key) and remember their answer. */
  create?: boolean;
  schema?: ZodType<T>;
}

export const ok = (body: Record<string, unknown>, status = 200): ApiResult => ({ status, body });
export const file = (bytes: Uint8Array, name: string, type = "application/pdf"): ApiResult => ({ status: 200, body: {}, file: { bytes, name, type } });
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}): ApiResult => ({ status, body: { error, ...extra } });

/** The website's key, or null when this copy of the ERP isn't connected to a website. */
export function websiteKey(): { keyId: string; secret: string } | null {
  const keyId = process.env.WEBSITE_API_KEY_ID?.trim();
  const secret = process.env.WEBSITE_API_SECRET?.trim();
  if (!keyId || !secret || secret.length < 32) return null;
  return { keyId, secret };
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;
const PG_UNIQUE = "23505";

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = i.path.map(String).join(".") || "form";
    out[key] ??= i.message;
  }
  return out;
}

function respond(r: ApiResult, headers: Record<string, string> = {}): Response {
  if (r.file) {
    return new Response(new Blob([r.file.bytes as BlobPart], { type: r.file.type }), {
      status: r.status,
      headers: { "Content-Type": r.file.type, "Content-Disposition": `attachment; filename="${r.file.name.replace(/"/g, "")}"`, "Cache-Control": "no-store", ...headers },
    });
  }
  return Response.json(r.body, { status: r.status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** The whole check-and-run, with the database and clock passed in (tests call this directly). */
export async function handlePublicRequest<T>(
  db: DB,
  opts: PublicOptions<T>,
  handler: (ctx: PublicContext<T>) => Promise<ApiResult>,
  request: Request,
  params: Record<string, string>,
  now: Date,
  key = websiteKey(),
): Promise<Response> {
  if (!key) return respond(fail(503, "The website connection isn't set up on this copy of the ERP."));
  const h = (name: string) => request.headers.get(name)?.trim() ?? "";
  const refused = respond(fail(401, "This request isn't allowed."));

  if (h(HEADER.key) !== key.keyId) return refused;
  const timestamp = Number(h(HEADER.timestamp));
  if (!Number.isInteger(timestamp)) return refused;
  if (Math.abs(now.getTime() / 1000 - timestamp) > MAX_SKEW_SECONDS) return respond(fail(401, "This request has expired. Please try again."));

  const url = new URL(request.url);
  const raw = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
  const visitorIp = h(HEADER.visitorIp).slice(0, 64) || "unknown";
  const idempotencyKey = h(HEADER.idempotencyKey);
  const signature = h(HEADER.signature);
  const signed = { method: request.method, path: url.pathname + url.search, timestamp, visitorIp, idempotencyKey, body: raw };
  if (!signature || !signatureMatches(key.secret, signed, signature)) return refused;

  // Settings > Modules: a call for a module that is switched off (Venues, CRM, Job openings) answers as if it didn't exist.
  const mods = modulesOfPublicPath(url.pathname.replace(/^\/api\/public\/v1/, ""));
  if (mods.length) {
    const [sw] = await db.select({ off: settings.disabledModules, known: settings.knownModules }).from(settings).where(eq(settings.id, 1));
    const off = effectiveOff(sw, isLiveCopy());
    if (mods.every((m) => off.includes(m))) return respond(fail(404, "This isn't available."));
  }

  if (opts.create && !IDEMPOTENCY_KEY.test(idempotencyKey)) return respond(fail(400, "This request is missing its request key."));

  // The same signed request twice is a replay (a genuine retry is signed again, with a new time).
  const [seen] = await db.select({ id: apiRequests.id }).from(apiRequests).where(and(eq(apiRequests.keyId, key.keyId), eq(apiRequests.signature, signature)));
  if (seen) return respond(fail(409, "This request was already received."));

  // Limits: per visitor connection for this kind of call, and for the website's key as a whole.
  const tooMany = respond(fail(429, "Too many requests from this connection. Please wait a few minutes and try again."), { "Retry-After": String(secondsLeft(now)) });
  if ((await countHit(db, `ip:${opts.limit}:${visitorIp}`, now)) > PER_VISITOR[opts.limit]) return tooMany;
  if ((await countHit(db, `key:${key.keyId}`, now)) > PER_KEY) return tooMany;

  // A create call seen before with this request key: give back the first answer.
  if (opts.create) {
    const [prior] = await db
      .select({ status: apiRequests.status, response: apiRequests.response })
      .from(apiRequests)
      .where(and(eq(apiRequests.keyId, key.keyId), eq(apiRequests.idempotencyKey, idempotencyKey)));
    if (prior) {
      if (prior.status === null) return respond(fail(409, "This request is still being handled. Please try again in a moment."));
      // Note this retry's signature too, so it can't be replayed either.
      await db.insert(apiRequests).values({ keyId: key.keyId, signature, endpoint: opts.endpoint, status: prior.status, createdAt: now }).onConflictDoNothing();
      return respond({ status: prior.status, body: (prior.response ?? {}) as Record<string, unknown> }, { "Idempotent-Replayed": "true" });
    }
  }

  let rowId: string;
  try {
    const [row] = await db
      .insert(apiRequests)
      .values({ keyId: key.keyId, signature, idempotencyKey: opts.create ? idempotencyKey : null, endpoint: opts.endpoint, createdAt: now })
      .returning({ id: apiRequests.id });
    rowId = row.id;
  } catch (e) {
    if ((e as { code?: string; cause?: { code?: string } }).code === PG_UNIQUE || (e as { cause?: { code?: string } }).cause?.code === PG_UNIQUE) {
      // Two copies arrived at the same moment: the other one is being handled.
      return respond(fail(409, "This request is still being handled. Please try again in a moment."));
    }
    throw e;
  }

  let result: ApiResult;
  try {
    let body = undefined as T;
    if (opts.schema) {
      let json: unknown;
      try {
        json = raw ? JSON.parse(raw) : {};
      } catch {
        json = Symbol("bad");
      }
      const parsed = typeof json === "symbol" ? null : opts.schema.safeParse(json);
      if (!parsed) result = fail(400, "This request couldn't be read.");
      else if (!parsed.success) result = fail(422, "Please check the highlighted fields.", { errors: fieldErrors(parsed.error.issues) });
      else body = parsed.data;
    }
    result ??= await handler({ db, body, visitorIp, now, url, params });
  } catch (e) {
    if (e instanceof UserFacingError) result = fail(409, e.message);
    else {
      console.error(`public api ${opts.endpoint}`, e);
      result = fail(500, "Something went wrong on our side. Please try again, or call us.");
    }
  }

  if (result.status >= 500) {
    // Nothing was saved: let a retry with the same request key run again.
    await db.delete(apiRequests).where(eq(apiRequests.id, rowId));
  } else {
    await db
      .update(apiRequests)
      .set({ status: result.status, response: opts.create ? result.body : null })
      .where(and(eq(apiRequests.id, rowId), isNull(apiRequests.status)));
  }
  return respond(result);
}

/** A Route Handler for one website endpoint. */
export function publicApi<T = undefined>(opts: PublicOptions<T>, handler: (ctx: PublicContext<T>) => Promise<ApiResult>) {
  return async (request: Request, ctx: { params: Promise<Record<string, string | string[]>> }) => {
    const raw = ctx?.params ? await ctx.params : {};
    const params = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.join("/") : v]));
    return handlePublicRequest(defaultDb, opts, handler, request, params, new Date());
  };
}
