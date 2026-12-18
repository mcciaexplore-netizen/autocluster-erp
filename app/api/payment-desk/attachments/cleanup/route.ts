/**
 * Removes pending uploads the person no longer needs (a file they replaced, files of a submission that failed).
 * Ported from the original's POST /api/attachments/cleanup, narrowed to files in the person's own organisation's
 * pending-uploads folder (lib/payadv/form/pending-cleanup.ts).
 *
 *   POST { pathnames: string[] (at most 10) }  ->  200 { ok: true } | 400 { error }
 */
import { NextResponse } from "next/server";
import { routeAllowPa } from "@/lib/payadv/context";
import { cleanupPendingUploads } from "@/lib/payadv/form/pending-cleanup";

export async function POST(request: Request) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const result = await cleanupPendingUploads(gate.ctx.org.id, await request.json().catch(() => null));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
