"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { credentialsCsv } from "@/lib/hr-link/access-rules";
import { giveErpAccessAction } from "@/lib/hr-link/access-actions";
import type { AccessRunResult } from "@/lib/hr-link/erp-access";

export interface AccessPreview {
  canCreate: boolean;
  signIn: number;
  nameOnly: number;
  alreadyThere: number;
  skipped: { name: string; message: string }[];
}

/**
 * "Give ERP access" for the people in HR Studio: shows what would happen (numbers only), asks once, then shows the temporary passwords ONCE
 * (they are never stored) with a list to download. The ERP Admin only; everyone else just sees the numbers.
 */
export function GiveAccess({ preview }: { preview: AccessPreview }) {
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<AccessRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const total = preview.signIn + preview.nameOnly;

  const run = () =>
    start(async () => {
      setError(null);
      const r = await giveErpAccessAction();
      setAsking(false);
      if (r.ok) setResult(r.data);
      else setError(r.message);
    });

  const logins = result?.created.filter((c) => c.kind === "signin" && c.tempPassword) ?? [];
  const download = () => {
    const csv = credentialsCsv(logins.map((c) => ({ name: c.name, email: c.email ?? "", role: result?.role ?? "Staff", tempPassword: c.tempPassword ?? "" })));
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "erp-temporary-passwords.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-label="ERP access for HR Studio people" className="mt-10 rounded-2xl border bg-card p-5">
      <h2 className="font-title text-2xl text-primary">ERP access for HR Studio people</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        HR Studio is the list of people. Giving ERP access makes each employee an ERP person (Settings &gt; Users), so every module can use them: the ones with a sign-in are Attendance members at once. For CRM, Planning, Inventory and the rest, an Admin gives the person that role in Settings &gt; Users, and they then appear in that module&rsquo;s lists. Only people who have no ERP record yet are added; nobody who is already in ERP is changed.
      </p>

      <dl className="mt-4 grid gap-4 sm:grid-cols-3">
        <div>
          <dd className="text-2xl font-semibold tabular-nums">{preview.signIn}</dd>
          <dt className="text-xs text-muted-foreground">would get a sign-in (they have an email of their own), Staff role: Attendance check-in and leave</dt>
        </div>
        <div>
          <dd className="text-2xl font-semibold tabular-nums">{preview.nameOnly}</dd>
          <dt className="text-xs text-muted-foreground">would become ERP people without a sign-in (no email of their own yet); an Admin switches it on in Settings &gt; Users</dt>
        </div>
        <div>
          <dd className="text-2xl font-semibold tabular-nums">{preview.alreadyThere}</dd>
          <dt className="text-xs text-muted-foreground">already in ERP, left as they are</dt>
        </div>
      </dl>

      {preview.skipped.length ? (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium">{preview.skipped.length} will be skipped</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {preview.skipped.map((s) => (
              <li key={s.name + s.message}>
                <span className="font-medium text-foreground">{s.name}</span>: {s.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {total > 0 && !result ? (
        preview.canCreate ? (
          <div className="mt-4">
            {asking ? (
              <div role="alertdialog" aria-label="Confirm giving ERP access" className="rounded-xl border bg-muted/40 p-4 text-sm">
                <p>
                  This adds {total} {total === 1 ? "person" : "people"} to ERP now ({preview.signIn} with a sign-in, {preview.nameOnly} without). Temporary passwords are shown once on the next screen and never stored.
                </p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" onClick={run} disabled={pending}>
                    {pending ? "Adding…" : `Yes, add ${total}`}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setAsking(false)} disabled={pending}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button onClick={() => setAsking(true)}>Give ERP access to {total} {total === 1 ? "person" : "people"}</Button>
            )}
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">Only an ERP Admin (who manages users) can do this.</p>
        )
      ) : null}
      {total === 0 && !result ? <p className="mt-4 text-sm text-muted-foreground">Everyone in HR Studio who can be added is already in ERP.</p> : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="mt-4 space-y-3" role="status">
          <p className="text-sm">
            Added {result.created.length} {result.created.length === 1 ? "person" : "people"} ({logins.length} with a sign-in{result.failed.length ? `, ${result.failed.length} could not be added` : ""}). They are now ERP people in Settings &gt; Users; those with a sign-in are in Attendance. Give a role there for CRM, Planning or anything else.
          </p>
          {logins.length ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-medium">Temporary passwords: shown only now. Download the list and give each person their own password privately; they must change it when they first sign in.</p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left">
                  <thead className="text-xs uppercase tracking-wide">
                    <tr>
                      <th className="py-1 pr-3 font-semibold">Name</th>
                      <th className="py-1 pr-3 font-semibold">Sign-in email</th>
                      <th className="py-1 font-semibold">Temporary password</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logins.map((c) => (
                      <tr key={c.userId} className="border-t border-amber-200">
                        <td className="py-1 pr-3">{c.name}</td>
                        <td className="py-1 pr-3">{c.email}</td>
                        <td className="py-1 font-mono">{c.tempPassword}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button className="mt-3" size="sm" onClick={download}>
                Download the list (CSV)
              </Button>
            </div>
          ) : null}
          {result.failed.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-destructive">
              {result.failed.map((f) => (
                <li key={f.employeeId}>
                  {f.name}: {f.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
