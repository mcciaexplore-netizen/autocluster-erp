"use client";

import { CheckCircle2, Loader2, Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { markNdaSignedAction, recordNdaAction, saveCertificateAction, saveContactAction } from "@/lib/actions/crm-companies";
import type { CompanyDetail } from "@/lib/crm-m3-data";
import { CERTIFICATE_KINDS, contactProblems, MAX_EMAILS, MAX_PHONES, PHONE_KINDS, type PhoneKind } from "@/lib/crm/companies";
import type { BlobEnv, UploadedFile } from "@/lib/files";
import { todayInIndia } from "@/lib/tickets";
import { cn } from "@/lib/utils";

export type Contact = CompanyDetail["contacts"][number];
export type Cert = CompanyDetail["certificates"][number];
export type Nda = CompanyDetail["ndas"][number];

const todayIso = () => todayInIndia(); // today in India, not in UTC (which is the day before until 5:30 am)

// ---- Contact dialog ----------------------------------------------------------------------------------------------------

export function ContactDialog({ state, companyId, onClose, onSaved }: { state: { edit: Contact | null } | null; companyId: string; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">{state ? <ContactBody key={state.edit?.id ?? "new"} edit={state.edit} companyId={companyId} onClose={onClose} onSaved={onSaved} /> : null}</DialogContent>
    </Dialog>
  );
}

function ContactBody({ edit, companyId, onClose, onSaved }: { edit: Contact | null; companyId: string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(edit?.name ?? "");
  const [designation, setDesignation] = useState(edit?.designation ?? "");
  const [kind, setKind] = useState<"GENERAL" | "ACCOUNTS">((edit?.kind as "GENERAL" | "ACCOUNTS") ?? "GENERAL");
  const [senior, setSenior] = useState(edit?.isSenior ?? false);
  const [primary, setPrimary] = useState(edit?.isPrimary ?? false);
  const [phones, setPhones] = useState<{ number: string; kind: PhoneKind }[]>(edit?.phones.length ? edit.phones.map((p) => ({ number: p.number, kind: p.kind as PhoneKind })) : [{ number: "", kind: "MOBILE" }]);
  const [emails, setEmails] = useState<{ email: string; label: string }[]>(edit?.emails.length ? edit.emails.map((e) => ({ email: e.email, label: e.label ?? "" })) : [{ email: "", label: "" }]);
  const [touched, setTouched] = useState(false);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const problems = contactProblems({ name, phones, emails });
  return (
    <>
    {reasonDialog}
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        setTouched(true);
        if (problems.length) return;
        start(async () => {
          const reason = edit ? await askReason({ title: `Why are you changing ${edit.name}?`, description: "Every change needs a reason. It is kept in the history.", confirmLabel: "Save changes" }) : null;
          if (edit && !reason) return;
          const r = await saveContactAction(companyId, edit?.id ?? null, { name, designation, kind, isSenior: senior, isPrimary: primary, phones, emails }, reason ?? undefined);
          if (!r.ok) return void toast.error(r.message);
          toast.success("Contact saved");
          onSaved();
          onClose();
        });
      }}
    >
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">{edit ? `Edit ${edit.name}` : "Add contact person"}</DialogTitle>
        <DialogDescription>A mobile number and an email address are needed. You can add more of each.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Name" required>
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />}
        </Field>
        <Field label="Designation" optional>
          {(p) => <Input {...p} value={designation} onChange={(e) => setDesignation(e.target.value)} maxLength={120} />}
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium">
          Phone numbers <span className="text-destructive">*</span>
        </legend>
        {phones.map((p, i) => (
          <div key={i} className="flex gap-2">
            <Select value={p.kind} onValueChange={(k) => setPhones(phones.map((x, n) => (n === i ? { ...x, kind: k as PhoneKind } : x)))}>
              <SelectTrigger aria-label={`Kind of number ${i + 1}`} className="w-32 shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PHONE_KINDS).map(([k, l]) => (
                  <SelectItem key={k} value={k}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input aria-label={`Phone number ${i + 1}`} inputMode="tel" value={p.number} onChange={(e) => setPhones(phones.map((x, n) => (n === i ? { ...x, number: e.target.value } : x)))} maxLength={20} placeholder="98220 12345" />
            {phones.length > 1 ? (
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove number ${i + 1}`} onClick={() => setPhones(phones.filter((_, n) => n !== i))}>
                <Trash2 aria-hidden />
              </Button>
            ) : null}
          </div>
        ))}
        {phones.length < MAX_PHONES ? (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setPhones([...phones, { number: "", kind: "OFFICE" }])}>
              <Plus aria-hidden /> Add another number
            </Button>
          </div>
        ) : null}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium">
          Email addresses <span className="text-destructive">*</span>
        </legend>
        {emails.map((m, i) => (
          <div key={i} className="flex gap-2">
            <Input aria-label={`Email ${i + 1}`} type="email" value={m.email} onChange={(e) => setEmails(emails.map((x, n) => (n === i ? { ...x, email: e.target.value } : x)))} maxLength={200} placeholder="name@company.com" />
            <Input aria-label={`Label for email ${i + 1}`} value={m.label} onChange={(e) => setEmails(emails.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)))} maxLength={40} placeholder="e.g. accounts" className="w-36 shrink-0" />
            {emails.length > 1 ? (
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove email ${i + 1}`} onClick={() => setEmails(emails.filter((_, n) => n !== i))}>
                <Trash2 aria-hidden />
              </Button>
            ) : null}
          </div>
        ))}
        {emails.length < MAX_EMAILS ? (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setEmails([...emails, { email: "", label: "" }])}>
              <Plus aria-hidden /> Add another email
            </Button>
          </div>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <label className="flex min-h-10 items-center gap-2.5">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={kind === "ACCOUNTS"} onChange={(e) => setKind(e.target.checked ? "ACCOUNTS" : "GENERAL")} />
          <span>Account contact person</span>
        </label>
        <label className="flex min-h-10 items-center gap-2.5">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={senior} onChange={(e) => setSenior(e.target.checked)} />
          <span>Senior contact (upper authority)</span>
        </label>
        <label className="flex min-h-10 items-center gap-2.5">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />
          <span>Main contact</span>
        </label>
      </div>
      {touched && problems.length ? (
        <ul role="alert" className="list-disc rounded-xl border border-destructive/50 bg-destructive/5 py-3 pr-4 pl-8 text-sm font-medium text-destructive">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save contact
        </Button>
      </DialogFooter>
    </form>
    </>
  );
}

// ---- Certificate dialog --------------------------------------------------------------------------------------------------

export function CertificateDialog({ state, companyId, env, onClose, onSaved }: { state: { edit: Cert | null } | null; companyId: string; env: BlobEnv; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">{state ? <CertificateBody key={state.edit?.id ?? "new"} edit={state.edit} companyId={companyId} env={env} onClose={onClose} onSaved={onSaved} /> : null}</DialogContent>
    </Dialog>
  );
}

function CertificateBody({ edit, companyId, env, onClose, onSaved }: { edit: Cert | null; companyId: string; env: BlobEnv; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState(edit?.kind ?? "");
  const [number, setNumber] = useState(edit?.number ?? "");
  const [issuedOn, setIssuedOn] = useState(edit?.issuedOn ?? "");
  const [expiresOn, setExpiresOn] = useState(edit?.expiresOn ?? "");
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [touched, setTouched] = useState(false);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const err = {
    kind: kind ? undefined : "Please choose MSME or MCCIA.",
    number: number.trim() ? undefined : "Please enter the certificate number.",
    expiry: issuedOn && expiresOn && expiresOn < issuedOn ? "The expiry date is before the issue date." : undefined,
  };
  return (
    <>
    {reasonDialog}
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        setTouched(true);
        if (Object.values(err).some(Boolean)) return;
        start(async () => {
          const reason = edit ? await askReason({ title: "Why are you changing this certificate?", description: "Every change needs a reason. It is kept in the history.", confirmLabel: "Save changes" }) : null;
          if (edit && !reason) return;
          // Leaving the file out keeps the copy already on file; a new upload replaces it.
          const r = await saveCertificateAction(companyId, edit?.id ?? null, { kind: kind as "MSME" | "MCCIA", number, issuedOn: issuedOn || null, expiresOn: expiresOn || null, ...(file ? { fileId: file.id } : {}) }, reason ?? undefined);
          if (!r.ok) return void toast.error(r.message);
          toast.success("Certificate saved");
          onSaved();
          onClose();
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>{edit ? "Edit certificate" : "Add certificate"}</DialogTitle>
        <DialogDescription>A discount for an MSME or MCCIA member depends on this certificate. Add its expiry date so you are warned in time.</DialogDescription>
      </DialogHeader>
      <Field label="Certificate" required error={touched ? err.kind : undefined}>
        {(p) => (
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger {...p} className="w-full">
              <SelectValue placeholder="Choose one" />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(CERTIFICATE_KINDS).map(([k, l]) => (
                <SelectItem key={k} value={k}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <Field label="Certificate number" required error={touched ? err.number : undefined}>
        {(p) => <Input {...p} value={number} onChange={(e) => setNumber(e.target.value)} maxLength={60} />}
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Issued on" optional>
          {(p) => <Input {...p} type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />}
        </Field>
        <Field label="Expires on" optional error={touched ? err.expiry : undefined}>
          {(p) => <Input {...p} type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />}
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">Copy of the certificate</span>
        {file ? (
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-800">
            <CheckCircle2 className="size-4" aria-hidden /> {file.name} uploaded
          </p>
        ) : edit?.fileName ? (
          <p className="text-sm text-muted-foreground">Now on file: {edit.fileName}. Upload another to replace it.</p>
        ) : null}
        <FileDropzone env={env} multiple={false} id="cert-file" onUploaded={(f) => setFile(f[0] ?? null)} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save certificate
        </Button>
      </DialogFooter>
    </form>
    </>
  );
}

// ---- NDA dialog ------------------------------------------------------------------------------------------------------------------

export function NdaDialog({ state, companyId, leadId, env, templateId, onClose, onSaved }: { state: { signing: Nda | null } | null; companyId: string; leadId?: string; env: BlobEnv; templateId: string | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">{state ? <NdaBody key={state.signing?.id ?? "new"} signing={state.signing} companyId={companyId} leadId={leadId} env={env} templateId={templateId} onClose={onClose} onSaved={onSaved} /> : null}</DialogContent>
    </Dialog>
  );
}

function NdaBody({ signing, companyId, leadId, env, templateId, onClose, onSaved }: { signing: Nda | null; companyId: string; leadId?: string; env: BlobEnv; templateId: string | null; onClose: () => void; onSaved: () => void }) {
  // "ACDRI shared": nothing to upload yet. "ACDRI signed" and "Customer's own": the document is attached.
  const [what, setWhat] = useState<"shared" | "signed" | "customer">(signing ? "signed" : "shared");
  const [on, setOn] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [touched, setTouched] = useState(false);
  const [pending, start] = useTransition();
  const needFile = what !== "shared";
  const fileError = needFile && !file ? (what === "signed" ? "Please upload the signed copy." : "Please attach the customer's NDA document.") : undefined;
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        setTouched(true);
        if (fileError) return;
        start(async () => {
          const r = signing
            ? await markNdaSignedAction(signing.id, { fileId: file!.id, signedOn: on || todayIso() })
            : await recordNdaAction({
                companyId,
                leadId: leadId ?? null,
                kind: what === "customer" ? "CUSTOMER" : "ACDRI",
                status: what === "shared" ? "SHARED" : what === "signed" ? "SIGNED" : "ATTACHED",
                sharedOn: what === "shared" ? on || todayIso() : null,
                signedOn: what === "signed" ? on || todayIso() : null,
                fileId: file?.id ?? null,
                note,
              });
          if (!r.ok) return void toast.error(r.message);
          toast.success("NDA saved");
          onSaved();
          onClose();
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>{signing ? "Upload the signed NDA" : "Add NDA"}</DialogTitle>
        <DialogDescription>{signing ? "Upload the copy the customer signed and returned." : "An NDA is only needed when the customer asks for one. It never stops an enquiry."}</DialogDescription>
      </DialogHeader>
      {!signing ? (
        <div role="radiogroup" aria-label="Which NDA" className="flex flex-col gap-2">
          {([["shared", "I shared ACDRI's NDA with the customer"], ["signed", "I have ACDRI's NDA signed by the customer"], ["customer", "The customer's own NDA (attach the document)"]] as const).map(([k, l]) => (
            <label key={k} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3", what === k && "border-primary bg-primary/5")}>
              <input type="radio" name="nda-what" className="size-4 accent-[var(--primary)]" checked={what === k} onChange={() => setWhat(k)} />
              <span>{l}</span>
            </label>
          ))}
          {what === "shared" && templateId ? (
            <a href={`/api/files/${templateId}?download=1`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
              Download ACDRI&apos;s NDA to share
            </a>
          ) : null}
          {what === "shared" && !templateId ? <p className="text-sm text-muted-foreground">ACDRI&apos;s NDA template is added in Settings &gt; CRM.</p> : null}
        </div>
      ) : null}
      <Field label={signing || what === "signed" ? "Signed on" : what === "shared" ? "Shared on" : "Dated"} optional helper="Today if left empty">
        {(p) => <Input {...p} type="date" value={on} onChange={(e) => setOn(e.target.value)} />}
      </Field>
      {needFile ? (
        <div className="flex flex-col gap-2">
          <span className="text-base font-medium">{what === "signed" ? "Signed copy" : "NDA document"}</span>
          {file ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-800">
              <CheckCircle2 className="size-4" aria-hidden /> {file.name} uploaded
            </p>
          ) : null}
          <FileDropzone env={env} multiple={false} id="nda-file" onUploaded={(f) => setFile(f[0] ?? null)} />
          {touched && fileError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {fileError}
            </p>
          ) : null}
        </div>
      ) : null}
      {!signing ? (
        <Field label="Note" optional>
          {(p) => <Textarea {...p} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}
        </Field>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save
        </Button>
      </DialogFooter>
    </form>
  );
}
