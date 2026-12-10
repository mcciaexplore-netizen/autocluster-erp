import { ExternalLink, MailX } from "lucide-react";
import Link from "next/link";
import { whenIst } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import type { EmailRow, OpenEmail } from "@/lib/payadv/data/emails";
import { cn } from "@/lib/utils";

const BASE = "/settings/payment-desk/emails";

/** What the person is looking at, in plain words. Wording of the note for preview mode is fixed (it is what testers look for). */
export function ModeNote({ mode }: { mode: "preview" | "live" }) {
  return mode === "preview" ? (
    <p role="status" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <strong>Preview mode: no email was really sent (set EMAIL_MODE=live to send).</strong> Each email the Payment Desk would send is kept here instead, exactly as it would have gone out, so you can read it and open its links.
    </p>
  ) : (
    <p role="status" className="mb-5 rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
      Live mode: emails are really sent. Only emails that failed to send are listed here.
    </p>
  );
}

function StatusChip({ status }: { status: EmailRow["status"] }) {
  return (
    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", status === "failed" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-100 text-slate-700")}>
      {status === "failed" ? "Failed to send" : "Not sent (preview)"}
    </span>
  );
}

/** One email, rendered the way a mail program would show it, in a sandboxed frame (no scripts, no navigation). */
function Viewer({ email }: { email: OpenEmail }) {
  return (
    <section id="viewer" aria-label="Email" className="mb-6 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words">{email.subject ?? "(no subject)"}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            To {email.to ?? "nobody (no email address on file)"} · {email.kind ?? "email"} · {whenIst.format(new Date(email.at))}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={BASE}>Close</Link>
        </Button>
      </div>

      {email.links.length ? (
        <div className="mt-4 rounded-xl border bg-muted/40 p-3 text-sm">
          <p className="mb-2 font-medium">Links in this email</p>
          <p className="mb-2 text-xs text-muted-foreground">Links inside the preview below do not work. Open them from here.</p>
          <ul className="flex flex-col gap-1.5">
            {email.links.map((href) => (
              <li key={href} className="min-w-0">
                <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-start gap-1.5 text-primary underline-offset-2 hover:underline">
                  <ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-all">{href}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* sandbox="" = every restriction on: no scripts, no forms, no pop-ups, no navigation. The HTML is the app's own template, but a name typed by a person is inside it. */}
      <iframe title={`Preview of: ${email.subject ?? "email"}`} srcDoc={email.html} sandbox="" referrerPolicy="no-referrer" className="mt-4 h-[640px] w-full rounded-xl border bg-white" />
    </section>
  );
}

/** The organisation's recent previewed / failed emails, newest first; click one to read it. Read only. */
export function EmailsView({ mode, rows, open, limit }: { mode: "preview" | "live"; rows: EmailRow[]; open: OpenEmail | null; limit: number }) {
  return (
    <>
      <ModeNote mode={mode} />
      {open ? <Viewer email={open} /> : null}

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border bg-card px-6 py-12 text-center">
          <MailX aria-hidden className="size-8 text-muted-foreground" />
          <p className="font-medium">{mode === "preview" ? "No emails yet" : "No failed emails"}</p>
          <p className="max-w-md text-sm text-muted-foreground">{mode === "preview" ? "Submit or process a request and the emails it would send will appear here." : "Nothing has failed to send."}</p>
        </div>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            {rows.length >= limit ? `The latest ${limit} emails, newest first.` : `${rows.length} ${rows.length === 1 ? "email" : "emails"}, newest first.`} Times are India time.
          </p>
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">When</th>
                  <th className="px-3 py-3 font-medium">To</th>
                  <th className="px-3 py-3 font-medium">Subject</th>
                  <th className="px-3 py-3 font-medium">Kind</th>
                  <th className="px-3 py-3 font-medium">Request</th>
                  <th className="px-3 py-3 font-medium">Result</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className={cn("align-top", open?.id === r.id && "bg-primary/5")}>
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">{whenIst.format(new Date(r.at))}</td>
                    <td className="px-3 py-3 break-all">{r.to ?? <span className="text-muted-foreground">no email on file</span>}</td>
                    <td className="max-w-sm px-3 py-3">
                      {r.subject ?? "-"}
                      {r.status === "failed" && r.error ? <p className="mt-1 text-xs break-words text-muted-foreground">{r.error}</p> : null}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">{r.kind ?? "-"}</td>
                    <td className="px-3 py-3 font-mono text-xs whitespace-nowrap">{r.record ?? "-"}</td>
                    <td className="px-3 py-3">
                      <StatusChip status={r.status} />
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      {r.status === "preview" ? (
                        <Button asChild variant="outline" size="sm">
                          <Link href={`${BASE}?open=${r.id}#viewer`}>Read</Link>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
