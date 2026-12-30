"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Field } from "@/components/forms/field";
import { Notice, Section } from "@/components/maintenance/ui";
import { FormDialog, fieldCls, Tag, useAct } from "@/components/projects/ui";
import { textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { addNablTestsAction, removeNablCertificateAction, removeNablTestAction, saveNablCertificateAction } from "@/lib/actions/documents";
import type { NablScopeView } from "@/lib/documents-data";
import { DOC_LIMIT } from "@/lib/documents/rules";
import { formatDate } from "@/lib/format";
import { HistoryList } from "./ui";

type Cert = NablScopeView["certificates"][number];

/** One test per line; the standard goes after a bar: "Tensile strength | IS 1608". */
export const scopeLines = (text: string) =>
  text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const at = l.search(/[|\t]/);
    return at < 0 ? { testName: l, standard: "" } : { testName: l.slice(0, at).trim(), standard: l.slice(at + 1).trim() };
  });

export function NablScope({ data }: { data: NablScopeView }) {
  const { pending, run } = useAct();
  const [cert, setCert] = useState<Cert | "new" | null>(null);
  const [adding, setAdding] = useState<Cert | null>(null);
  const [gone, setGone] = useState<{ title: string; text: string; go: () => void } | null>(null);
  const [lines, setLines] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        className="mb-0 md:mb-0"
        title="NABL scope"
        description="The accredited tests of each lab. A test report whose test is not here prints without the NABL mark and says so. A lab with nothing entered prints its reports as before."
        actions={
          data.manage ? (
            <Button type="button" onClick={() => setCert("new")}>
              <Plus aria-hidden /> Add a certificate
            </Button>
          ) : null
        }
      />
      {data.manage && !data.hasMark ? <Notice>No NABL mark is uploaded yet (Settings &gt; Documents), so covered reports print without a picture.</Notice> : null}
      {data.certificates.length ? (
        data.certificates.map((c) => (
          <Section
            key={c.id}
            title={c.dept}
            hint={`Certificate ${c.certificateNo}, valid ${c.validFrom ? `from ${formatDate(c.validFrom)} ` : ""}until ${formatDate(c.validUntil)}`}
            actions={
              data.manage ? (
                <>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setLines(""); setAdding(c); }}>
                    Add tests
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setCert(c)}>
                    Change
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setGone({ title: `Take certificate ${c.certificateNo} off the list?`, text: "Its tests are no longer covered. Reports already issued stay as they are.", go: () => run(() => removeNablCertificateAction(c.id), "Taken off the list", () => setGone(null)) })}>
                    Remove
                  </Button>
                </>
              ) : null
            }
          >
            <div className="mb-3 flex flex-wrap gap-2">
              <Tag tone={c.state === "ENDED" ? "late" : c.state === "SOON" ? "soon" : "ok"}>{c.state === "ENDED" ? "Ended" : c.left === 0 ? "Ends today" : c.state === "SOON" ? `Ends in ${c.left} ${c.left === 1 ? "day" : "days"}` : "Valid"}</Tag>
              <Tag>
                {c.tests.length} {c.tests.length === 1 ? "test" : "tests"}
              </Tag>
            </div>
            {c.tests.length ? (
              <ul className="divide-y rounded-xl border">
                {c.tests.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0 wrap-anywhere">
                      {t.testName}
                      <span className="block text-sm text-muted-foreground">{t.standard || "Any standard"}</span>
                    </span>
                    {data.manage ? (
                      <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${t.testName}`} onClick={() => setGone({ title: `Take ${t.testName} off the scope?`, text: "New reports with this test print without the NABL mark.", go: () => run(() => removeNablTestAction(t.id), "Taken off the scope", () => setGone(null)) })}>
                        <X aria-hidden />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No tests entered yet.</p>
            )}
          </Section>
        ))
      ) : (
        <p className="rounded-2xl border bg-card p-6 text-muted-foreground">No NABL certificate is entered yet.</p>
      )}
      {data.manage ? (
        <Section title="History" hint={`Reminders go to the Quality Manager and the HOD ${data.reminders} days before a certificate ends.`}>
          <HistoryList rows={data.history} />
        </Section>
      ) : null}
      {cert ? <CertDialog cert={cert === "new" ? null : cert} labs={data.labs} onClose={() => setCert(null)} /> : null}
      <FormDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} title="Add tests to the scope" description={adding ? `${adding.dept}, certificate ${adding.certificateNo}` : undefined} submitLabel="Add" pending={pending} onSubmit={() => adding && run(() => addNablTestsAction(adding.id, scopeLines(lines)), "Scope saved", () => setAdding(null))}>
        <Field label="Tests, one on each line" required helper="Write the test as the report names it, then | and the standard. Without a standard, the test is covered for any. You can paste two columns from Excel.">
          {(p) => <textarea {...p} value={lines} onChange={(e) => setLines(e.target.value)} rows={8} placeholder={"Tensile strength | IS 1608\nHardness"} className={textareaCls} />}
        </Field>
      </FormDialog>
      <FormDialog open={!!gone} onOpenChange={(o) => !o && setGone(null)} title={gone?.title ?? ""} submitLabel="Remove" pending={pending} onSubmit={() => gone?.go()}>
        <p>{gone?.text}</p>
      </FormDialog>
    </div>
  );
}

function CertDialog({ cert, labs, onClose }: { cert: Cert | null; labs: NablScopeView["labs"]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ deptCode: cert?.deptCode ?? "", certificateNo: cert?.certificateNo ?? "", validFrom: cert?.validFrom ?? "", validUntil: cert?.validUntil ?? "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={cert ? "Change the certificate" : "Add a NABL certificate"} pending={pending} onSubmit={() => run(() => saveNablCertificateAction(cert?.id ?? null, v), "Certificate saved", onClose)}>
      <Field label="Lab" required>
        {(p) => (
          <select {...p} value={v.deptCode} onChange={(e) => setV({ ...v, deptCode: e.target.value })} className={fieldCls}>
            <option value="">Choose</option>
            {labs.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Certificate number" required>
        {(p) => <input {...p} value={v.certificateNo} onChange={(e) => setV({ ...v, certificateNo: e.target.value })} maxLength={DOC_LIMIT.number} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Valid from" optional>
        {(p) => <input {...p} type="date" value={v.validFrom} onChange={(e) => setV({ ...v, validFrom: e.target.value })} className={fieldCls} />}
      </Field>
      <Field label="Valid until" required>
        {(p) => <input {...p} type="date" value={v.validUntil} onChange={(e) => setV({ ...v, validUntil: e.target.value })} className={fieldCls} />}
      </Field>
    </FormDialog>
  );
}
