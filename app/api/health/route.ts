/**
 * Health check for a load balancer or container platform (AWS App Runner, ECS, EC2 + Docker HEALTHCHECK).
 * Open without sign-in (proxy.ts). Answers only {ok:true} or {ok:false}: no data, no settings, no error text.
 *
 * It also asks the database a trivial question (select 1) with a short time limit, so a copy of the app
 * that can't reach its database is reported as not healthy (503) and the platform can replace or restart it.
 * Add ?shallow=1 to skip the database (the app itself is up).
 */
import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";

const NO_STORE = { "Cache-Control": "no-store" };

async function databaseAnswers(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), 3000);
  });
  try {
    // Inside the try: without DATABASE_URL the first use of db throws straight away.
    const query = db.execute(sql`select 1`).then(
      () => true,
      () => false,
    );
    return await Promise.race([query, timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: Request) {
  // Never prerendered at build time: every call is a real check.
  await connection();
  if (new URL(request.url).searchParams.get("shallow") === "1") return Response.json({ ok: true }, { headers: NO_STORE });
  const ok = await databaseAnswers();
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: NO_STORE });
}
