"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveTdsDetailsAction } from "@/lib/actions/invoicing";
import { CERTIFICATE_MAX, sectionShort, TDS_SECTIONS } from "@/lib/invoicing/tds";

/** The section and the certificate of the TDS on one payment, and the small form to add the certificate when it arrives. */
export function TdsDetails({ p, mayChange }: { p: { id: string; section: string | null; certificate: string | null }; mayChange: boolean }) {
  const { pending, run } = useAct();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ section: p.section ?? "", certificate: p.certificate ?? "" });
  return (
    <span className="block text-xs text-muted-foreground wrap-anywhere">
      Section: {sectionShort(p.section)}. {p.certificate ? `Certificate ${p.certificate}.` : "No certificate yet."}
      {mayChange ? (
        <Button type="button" variant="link" size="sm" className="h-auto px-1 py-0 text-xs" onClick={() => setOpen(true)}>
          {p.certificate ? "Change" : "Add certificate"}
        </Button>
      ) : null}
      {open ? (
        <FormDialog open onOpenChange={setOpen} title="TDS details" pending={pending} onSubmit={() => run(() => saveTdsDetailsAction(p.id, v), "Saved", () => setOpen(false))}>
          <Field label="Section" required>
            {(f) => (
              <select {...f} value={v.section} onChange={(e) => setV({ ...v, section: e.target.value })} className={fieldCls}>
                <option value="">Choose</option>
                {Object.entries(TDS_SECTIONS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Certificate number (Form 16A)" optional>
            {(f) => <input {...f} value={v.certificate} onChange={(e) => setV({ ...v, certificate: e.target.value })} maxLength={CERTIFICATE_MAX} className={fieldCls} autoComplete="off" />}
          </Field>
        </FormDialog>
      ) : null}
    </span>
  );
}
