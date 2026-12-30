"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { createDocumentAction, updateDocumentAction } from "@/lib/actions/documents";
import { DOC_LIMIT } from "@/lib/documents/rules";

export interface DocumentFormValue {
  number: string;
  title: string;
  typeId: string;
  deptCode: string;
  ownerId: string;
  reviewOn: string;
}

/** Registers a document, or changes its details. */
export function DocumentFormDialog({ id, value, types, depts, people, onClose, onCreated }: { id: string | null; value: DocumentFormValue; types: { id: number; name: string }[]; depts: { code: string; name: string }[]; people: { id: string; name: string }[]; onClose: () => void; onCreated?: (id: string) => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState(value);
  const set = (p: Partial<DocumentFormValue>) => setV((x) => ({ ...x, ...p }));
  const submit = () => {
    const data = { ...v, typeId: Number(v.typeId || 0), deptCode: v.deptCode || null };
    if (id) run(() => updateDocumentAction(id, data), "Saved", onClose);
    else
      run(() => createDocumentAction(data), "Document registered", (r) => {
        onClose();
        onCreated?.(r.id);
      });
  };
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={id ? "Change the details" : "Register a document"} description={id ? undefined : "The owner then adds the first version as a PDF."} submitLabel={id ? "Save" : "Register"} pending={pending} onSubmit={submit}>
      <Field label="Document number" required>
        {(p) => <input {...p} value={v.number} onChange={(e) => set({ number: e.target.value })} maxLength={DOC_LIMIT.number} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Title" required>
        {(p) => <input {...p} value={v.title} onChange={(e) => set({ title: e.target.value })} maxLength={DOC_LIMIT.title} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Type" required>
        {(p) => (
          <select {...p} value={v.typeId} onChange={(e) => set({ typeId: e.target.value })} className={fieldCls}>
            <option value="">Choose</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Department" helper="A common document is open to all staff.">
        {(p) => (
          <select {...p} value={v.deptCode} onChange={(e) => set({ deptCode: e.target.value })} className={fieldCls}>
            <option value="">Common (all staff)</option>
            {depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Owner" required helper="Writes the document and sends each version for checking.">
        {(p) => (
          <select {...p} value={v.ownerId} onChange={(e) => set({ ownerId: e.target.value })} className={fieldCls}>
            <option value="">Choose</option>
            {people.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Review date" optional>
        {(p) => <input {...p} type="date" value={v.reviewOn} onChange={(e) => set({ reviewOn: e.target.value })} className={fieldCls} />}
      </Field>
    </FormDialog>
  );
}
