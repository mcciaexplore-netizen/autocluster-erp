import { db } from "@/db";
import { openableVersion } from "@/db/documents-writer";
import { routeAllow } from "@/lib/auth/guard";
import { readDocFile } from "@/lib/documents-file";
import { stampLine, type VersionStatus } from "@/lib/documents/rules";
import { stampPdf } from "@/lib/documents/stamp";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A copy of a controlled document: the current version, or `?version=` for one the person may see. Every page says it is uncontrolled when
 * printed (the words are in Settings > Documents). `?source=1` gives the Word or Excel file, to the owner, the Quality Manager and Admin only.
 */
export async function GET(request: Request, ctx: RouteContext<"/documents/[id]/file">) {
  const gate = await routeAllow("documents.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  const q = new URL(request.url).searchParams;
  const version = q.get("version");
  const missing = new Response("This document could not be found, or it is not open to you.", { status: 404 });
  if (!UUID.test(id) || (version && !UUID.test(version))) return missing;
  const source = q.get("source") === "1";
  const v = await openableVersion(db, gate.me, id, version, source);
  if (!v) return missing;
  const f = await readDocFile(v.fileId);
  if (!f) return new Response("This file is not available right now.", { status: 503 });
  const status = v.v.status as VersionStatus;
  const bytes = source ? f.bytes : await stampPdf(f.bytes, stampLine(v.stamp, v.d.number, v.v.version, status, formatDate(todayInIndia())), { superseded: status === "SUPERSEDED" });
  const name = source ? f.name : `${v.d.number}-v${v.v.version}.pdf`;
  const ascii = name.replace(/[^A-Za-z0-9._ -]+/g, "-");
  // Sent in pieces, so a large document is not held back by the host's limit on one answer.
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 65_536) c.enqueue(bytes.slice(i, i + 65_536));
      c.close();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": source ? f.mime : "application/pdf",
      "Content-Disposition": `${source || q.get("download") === "1" ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
