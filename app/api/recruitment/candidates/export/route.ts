import { NextResponse, type NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { candidatesCsv, listCandidates } from "@/lib/recruitment/candidates";
import { assertRecruiter, HttpError, inDepartments, UUID_RE } from "@/lib/recruitment/dal";

/** The Candidates list as CSV, with the same filters as the page, for the recruiter's departments. */
export async function GET(req: NextRequest) {
  try {
    const u = await assertRecruiter();
    const sp = req.nextUrl.searchParams;
    const id = (k: string) => { const v = sp.get(k) ?? ""; return UUID_RE.test(v) ? v : undefined; };
    const score = sp.get("score");
    const rows = await listCandidates({
      scope: inDepartments(u, sql`c.department_id`), jobId: id("job"), departmentId: id("dept"), status: sp.get("status") || undefined,
      score: score === "high" || score === "mid" || score === "low" || score === "none" ? score : undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined, q: sp.get("q") ?? undefined,
    }, 20000);
    return new NextResponse(candidatesCsv(rows), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="candidates-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" },
    });
  } catch (e) {
    if (e instanceof HttpError) return new NextResponse(e.message, { status: e.status });
    return new NextResponse("Error", { status: 500 });
  }
}
