/**
 * Settings > Users > Import from Excel: the onboarding workbook, uploaded (multipart: file, apply=1 to import).
 * Without apply the file is only checked (scripts/onboarding/importer.ts: every row, problems by tab and row, nothing written);
 * with apply a file with no problems is imported through the app's own writers. Safe to repeat: rows already there are updated,
 * never added twice. Needs users.manage (as Settings > Users). Files up to 5 MB.
 *
 * A route rather than a server action: server actions take at most 1 MB unless the limit is raised for every action.
 * The demo site (DEMO_MODE): the file is checked so people can try it, but never imported (the answer says so).
 */
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { logActivity } from "@/lib/activity";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { routeAllow } from "@/lib/auth/guard";
import { auth } from "@/lib/auth/server";
import { hrStoreForImport } from "@/lib/hrstudio/next-handler";
import { ONBOARDING_DEMO_APPLY, ONBOARDING_MAX_BYTES, ONBOARDING_TOO_BIG, type OnboardingResult } from "@/lib/onboarding-import";
import { importOnboarding, type ImportReport } from "@/scripts/onboarding/importer";

const fail = (error: string, status = 400) => Response.json({ error }, { status });

export async function POST(req: Request) {
  const gate = await routeAllow("users.manage");
  if (gate.denied) return gate.denied;

  // A little room for the form's own bytes around the file.
  if (Number(req.headers.get("content-length") ?? 0) > ONBOARDING_MAX_BYTES + 64 * 1024) return fail(ONBOARDING_TOO_BIG, 413);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Please choose the filled-in Excel file first.");
  }
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return fail("Please choose the filled-in Excel file first.");
  if (file.size > ONBOARDING_MAX_BYTES) return fail(ONBOARDING_TOO_BIG, 413);
  if (!/\.xlsx$/i.test(file.name)) return fail("Please upload an Excel file (.xlsx). If you have a .xls or .csv file, open it in Excel and save it as .xlsx.");

  const demo = isDemoMode();
  const apply = form.get("apply") === "1" && !demo;
  const hr = await hrStoreForImport();
  let report: ImportReport;
  try {
    report = await importOnboarding(db, auth, new Uint8Array(await file.arrayBuffer()), { apply, allowDemo: demo, hrStore: hr.store, hrNote: hr.note });
  } catch (e) {
    console.error("onboarding import", e);
    return fail("We couldn't finish reading that file right now. Nothing more was changed. Please try again.", 500);
  }

  if (report.applied) {
    revalidatePath("/", "layout");
    const added = Object.values(report.tallies).reduce((s, t) => s + t.added, 0);
    const changed = Object.values(report.tallies).reduce((s, t) => s + t.changed, 0);
    await logActivity({ area: "Users", action: "import", entityType: "user", entityId: null, summary: `Imported the onboarding workbook ${file.name.slice(0, 120)}: ${added} added, ${changed} changed${report.problems.length ? `, ${report.problems.length} problems` : ""}` });
  }

  const result: OnboardingResult = {
    ok: report.ok,
    applied: report.applied,
    problems: report.problems,
    plan: report.plan,
    tallies: Object.entries(report.tallies).map(([tab, t]) => ({ tab, ...t })),
    // The terminal's per-tab lines are shown as plan / tallies; the others (Payment Desk, HR Studio) as notes.
    notes: [
      ...(demo && form.get("apply") === "1" ? [ONBOARDING_DEMO_APPLY] : []),
      ...(report.applied ? report.lines.filter((l) => /^(Payment Desk|HR Studio|Recommending authorities: set)/.test(l)) : []),
    ],
    needsPassword: report.needsPassword,
    notImported: report.applied ? report.notImported : [],
  };
  return Response.json({ result });
}
