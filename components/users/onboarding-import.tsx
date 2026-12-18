"use client";

import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ONBOARDING_MAX_BYTES, ONBOARDING_TOO_BIG, type OnboardingResult } from "@/lib/onboarding-import";

type State = { step: "choose" } | { step: "checked"; file: File; result: OnboardingResult } | { step: "done"; result: OnboardingResult };

async function send(file: File, apply: boolean): Promise<{ result?: OnboardingResult; error?: string }> {
  const form = new FormData();
  form.set("file", file);
  if (apply) form.set("apply", "1");
  try {
    const res = await fetch("/api/settings/onboarding-import", { method: "POST", body: form });
    const body = (await res.json().catch(() => ({}))) as { result?: OnboardingResult; error?: string };
    if (!res.ok || !body.result) return { error: body.error ?? "We couldn't read that file right now. Please try again." };
    return body;
  } catch {
    return { error: "The file didn't reach the server. Please check the connection and try again." };
  }
}

/**
 * Settings > Users > "Import from Excel": 1. download the onboarding workbook, 2. upload it filled in, 3. read the check
 * (what would be added or changed, per tab; problems by tab and row), 4. confirm to import. The server checks again on import.
 */
export function OnboardingImportButton() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [state, setState] = useState<State>({ step: "choose" });
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const close = (o: boolean) => {
    setOpen(o);
    if (!o) setTimeout(() => setState({ step: "choose" }), 200);
  };

  const check = (file: File | undefined) => {
    if (!file) return;
    if (file.size > ONBOARDING_MAX_BYTES) return void toast.error(ONBOARDING_TOO_BIG);
    start(async () => {
      const r = await send(file, false);
      if (fileRef.current) fileRef.current.value = "";
      if (!r.result) return void toast.error(r.error);
      setState({ step: "checked", file, result: r.result });
    });
  };

  const apply = (file: File) =>
    start(async () => {
      const r = await send(file, true);
      if (!r.result) return void toast.error(r.error);
      if (!r.result.applied) {
        // The demo site, or a problem found on the second check: show it as a check.
        setState({ step: "checked", file, result: r.result });
        return;
      }
      toast.success(r.result.ok ? "The workbook was imported" : "Imported, with some problems: see the list");
      router.refresh();
      setState({ step: "done", result: r.result });
    });

  return (
    <>
      <Button size="lg" variant="outline" onClick={() => setOpen(true)}>
        <FileSpreadsheet aria-hidden /> Import from Excel
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="size-5" aria-hidden /> Import from Excel
            </DialogTitle>
            <DialogDescription>Set up departments, staff, approval levels, Payment Desk vendors and HR-only employees in one go, from the onboarding workbook.</DialogDescription>
          </DialogHeader>

          {state.step === "choose" ? (
            <ol className="flex flex-col gap-4">
              <li className="rounded-xl border p-4">
                <p className="font-medium">1. Download the template</p>
                <p className="mb-3 text-sm text-muted-foreground">One tab per list, with a note on how to fill it in, one made-up example row, and dropdowns for 500 rows. Dates are written DD-MM-YYYY.</p>
                <Button asChild variant="outline">
                  <a href="/api/settings/onboarding-template" download data-skip-unsaved>
                    <Download aria-hidden /> Download Excel template
                  </a>
                </Button>
              </li>
              <li className="rounded-xl border p-4">
                <p className="font-medium">2. Upload the filled file</p>
                <p className="mb-3 text-sm text-muted-foreground">Up to 5 MB. The file is checked first and nothing is saved until you confirm.</p>
                <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" id="onboarding-import-file" onChange={(e) => check(e.target.files?.[0])} />
                <Button asChild disabled={pending}>
                  <label htmlFor="onboarding-import-file" className="cursor-pointer">
                    {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />} Choose Excel file
                  </label>
                </Button>
              </li>
            </ol>
          ) : null}

          {state.step === "checked" ? (
            <div className="flex flex-col gap-4">
              <Notes notes={state.result.notes} />
              {state.result.problems.length ? (
                <>
                  <p className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                    <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
                    <span>
                      {state.result.problems.length} {state.result.problems.length === 1 ? "thing needs" : "things need"} fixing in <b>{state.file.name}</b>. Nothing was imported. Fix {state.result.problems.length === 1 ? "it" : "them"} in the file and upload it again.
                    </span>
                  </p>
                  <Problems problems={state.result.problems} />
                </>
              ) : (
                <>
                  <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden />
                    <span>
                      Every row of <b>{state.file.name}</b> is fine. This is what Import now will do:
                    </span>
                  </p>
                  <table className="w-full text-sm">
                    <tbody className="divide-y">
                      {state.result.plan.map((p) => (
                        <tr key={p.tab}>
                          <th scope="row" className="py-2 pr-4 text-left align-top font-medium whitespace-nowrap">
                            {p.tab}
                          </th>
                          <td className={p.text === "nothing to import" ? "py-2 text-muted-foreground" : "py-2"}>{p.text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-sm text-muted-foreground">People with “Can sign in” = Yes get a sign-in; afterwards use Reset password on each of them to get a temporary password to give them.</p>
                </>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={pending} onClick={() => setState({ step: "choose" })}>
                  Upload another file
                </Button>
                {!state.result.problems.length ? (
                  <Button disabled={pending} onClick={() => apply(state.file)}>
                    {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Import now
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {state.step === "done" ? (
            <div className="flex flex-col gap-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1 pr-4 font-normal">List</th>
                    <th className="py-1 pr-4 font-normal">Added</th>
                    <th className="py-1 pr-4 font-normal">Changed</th>
                    <th className="py-1 font-normal">Already up to date</th>
                  </tr>
                </thead>
                <tbody className="divide-y tabular-nums">
                  {state.result.tallies.map((t) => (
                    <tr key={t.tab}>
                      <th scope="row" className="py-2 pr-4 text-left font-medium">
                        {t.tab}
                      </th>
                      <td className="py-2 pr-4">{t.added}</td>
                      <td className="py-2 pr-4">{t.changed}</td>
                      <td className="py-2">{t.unchanged}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Notes notes={state.result.notes} />
              {state.result.problems.length ? <Problems problems={state.result.problems} /> : null}
              {state.result.needsPassword.length ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
                  <p className="font-medium">
                    {state.result.needsPassword.length} {state.result.needsPassword.length === 1 ? "person has" : "people have"} a sign-in with a temporary password nobody has seen.
                  </p>
                  <p className="mb-2">Open each person below and use Reset password: it shows a temporary password once, to give to them. They choose their own when they first sign in.</p>
                  <ul className="list-disc pl-5">
                    {state.result.needsPassword.map((p) => (
                      <li key={p.email}>
                        {p.name} ({p.email})
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {state.result.notImported.length ? (
                <div className="text-sm">
                  <p className="font-medium">Not imported, and why</p>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {state.result.notImported.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setState({ step: "choose" })}>
                  Import another file
                </Button>
                <Button onClick={() => close(false)}>Done</Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

/** Problems grouped by tab, each with its row number. */
function Problems({ problems }: { problems: OnboardingResult["problems"] }) {
  const tabs = [...new Set(problems.map((p) => p.tab))];
  return (
    <div className="flex flex-col gap-3">
      {tabs.map((tab) => (
        <section key={tab} className="rounded-xl border p-3">
          <h3 className="mb-1 font-medium">{tab}</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {problems
              .filter((p) => p.tab === tab)
              .map((p, i) => (
                <li key={i}>
                  {p.row ? <span className="font-medium tabular-nums">Row {p.row}: </span> : null}
                  {p.message}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
