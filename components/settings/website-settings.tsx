"use client";

import { CheckCircle2, CircleAlert, Globe, Loader2, Mail, Route, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveWebsiteEmailsAction, saveWebsiteRoutesAction, type WebsiteEmailsInput } from "@/lib/actions/website-settings";
import { DEFAULT_WEBSITE_ACK_BODY, DEFAULT_WEBSITE_ACK_SUBJECT, DEFAULT_WEBSITE_STAGE_BODY, DEFAULT_WEBSITE_STAGE_SUBJECT, fillWebsiteEmail, WEBSITE_EMAIL_PLACEHOLDERS } from "@/lib/crm/website-emails";
import type { WebsiteSettings as Data } from "@/lib/website-settings-data";

const NONE = "none";
const SAMPLE = { contact_name: "Ravi Kumar", company: "Sample Components Pvt Ltd", reference: "EN/2026-27/0042", topic: "Rubber & polymer testing", stage: "contacted" };

export function WebsiteSettings({ data }: { data: Data }) {
  return (
    <div className="flex flex-col gap-6">
      <StatusSection status={data.status} />
      <RoutingSection data={data} />
      <EmailsSection data={data} />
    </div>
  );
}

function StatusSection({ status }: { status: Data["status"] }) {
  const line = (ok: boolean, yes: string, no: string) => (
    <li className="flex items-start gap-2">
      {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden /> : <CircleAlert className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden />}
      <span>{ok ? yes : no}</span>
    </li>
  );
  return (
    <FormSection title="Connection" description="Whether the website can send enquiries here, and whether emails go out." icon={<Globe className="size-5" />}>
      <ul className="flex flex-col gap-2 text-base">
        {line(status.websiteConnected, "The website is connected to this copy of the ERP.", "The website isn't connected to this copy yet. Ask your admin to set up the website key.")}
        {line(status.emailReady, "Emails are set up.", "Emails aren't set up on this copy, so none are sent. They are listed as \"not sent\".")}
      </ul>
      <p className="mt-3 text-sm text-muted-foreground">
        Last 7 days: {status.sentThisWeek} email{status.sentThisWeek === 1 ? "" : "s"} sent{status.notSentThisWeek ? `, ${status.notSentThisWeek} not sent` : ""}.
      </p>
    </FormSection>
  );
}

function RoutingSection({ data }: { data: Data }) {
  const router = useRouter();
  const [rows, setRows] = useState(() => data.routes.map((r) => ({ ...r, notifyEmail: r.notifyEmail ?? "" })));
  const [saving, start] = useTransition();
  const dirty = rows.some((r, i) => r.deptCode !== data.routes[i].deptCode || r.assigneeId !== data.routes[i].assigneeId || r.notifyEmail !== (data.routes[i].notifyEmail ?? ""));
  useUnsavedChangesWarning(dirty);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const people = data.people.filter((p) => p.isActive || rows.some((r) => r.assigneeId === p.id));

  const save = () =>
    start(async () => {
      const r = await saveWebsiteRoutesAction(rows.map((x) => ({ serviceId: x.serviceId, deptCode: x.deptCode, assigneeId: x.assigneeId, notifyEmail: x.notifyEmail })));
      if (!r.ok) return void toast.error(r.message);
      toast.success("Website routing saved.");
      router.refresh();
    });

  return (
    <FormSection
      title="Website routing"
      description="Where each kind of website enquiry goes: its department, the person it's assigned to, and an optional team inbox that also gets an email."
      icon={<Route className="size-5" />}
    >
      <ul className="flex flex-col divide-y">
        {rows.map((r, i) => (
          <li key={r.serviceId} className="grid gap-3 py-4 first:pt-0 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)] md:items-end">
            <div className="text-base font-medium text-primary md:pb-2.5">{r.label}</div>
            <Field label="Department">
              {(p) => (
                <Select value={r.deptCode ?? NONE} onValueChange={(v) => set(i, { deptCode: v === NONE ? null : v })} disabled={!data.canEdit}>
                  <SelectTrigger {...p} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>No department</SelectItem>
                    {data.departments.map((d) => (
                      <SelectItem key={d.code} value={d.code}>
                        {d.code}: {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Assigned to">
              {(p) => (
                <Select value={r.assigneeId ?? NONE} onValueChange={(v) => set(i, { assigneeId: v === NONE ? null : v })} disabled={!data.canEdit}>
                  <SelectTrigger {...p} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Nobody yet</SelectItem>
                    {people.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                        {m.isActive ? "" : " (inactive)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Team inbox" optional>
              {(p) => <Input {...p} type="text" inputMode="email" placeholder="e.g. lab@yourdomain.in" value={r.notifyEmail} onChange={(e) => set(i, { notifyEmail: e.target.value })} disabled={!data.canEdit} />}
            </Field>
          </li>
        ))}
      </ul>
      {data.canEdit ? (
        <div className="mt-4 flex justify-end">
          <Button onClick={save} disabled={saving || !dirty} size="lg">
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save routing
          </Button>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">Only people allowed to change the website routing can change this.</p>
      )}
    </FormSection>
  );
}

function EmailsSection({ data }: { data: Data }) {
  const router = useRouter();
  const [v, setV] = useState<WebsiteEmailsInput>(data.emails);
  const [saving, start] = useTransition();
  const dirty = (Object.keys(data.emails) as (keyof WebsiteEmailsInput)[]).some((k) => v[k] !== data.emails[k]);
  useUnsavedChangesWarning(dirty);
  const on = !data.canEdit;
  const sample = { ...SAMPLE, org_name: data.orgName };

  const save = () =>
    start(async () => {
      const r = await saveWebsiteEmailsAction(v);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Website enquiry emails saved.");
      router.refresh();
    });

  const template = (subjectKey: "websiteAckSubject" | "websiteStageSubject", bodyKey: "websiteAckBody" | "websiteStageBody", defaults: [string, string]) => (
    <div className="flex flex-col gap-4">
      <Field label="Subject" required>
        {(p) => <Input {...p} value={v[subjectKey]} onChange={(e) => setV({ ...v, [subjectKey]: e.target.value })} disabled={on} />}
      </Field>
      <Field label="Text" required helper={<>Preview of the subject: <span className="text-foreground">{fillWebsiteEmail(v[subjectKey], sample)}</span></>}>
        {(p) => <Textarea {...p} rows={8} value={v[bodyKey]} onChange={(e) => setV({ ...v, [bodyKey]: e.target.value })} disabled={on} />}
      </Field>
      {data.canEdit && (v[subjectKey] !== defaults[0] || v[bodyKey] !== defaults[1]) ? (
        <Button type="button" variant="outline" className="self-start" onClick={() => setV({ ...v, [subjectKey]: defaults[0], [bodyKey]: defaults[1] })}>
          Use the standard wording
        </Button>
      ) : null}
    </div>
  );

  return (
    <FormSection title="Website enquiry emails" description={`Emails to the visitor, and the reminder to your team. You can use ${WEBSITE_EMAIL_PLACEHOLDERS.join(" ")} in the wording.`} icon={<Mail className="size-5" />}>
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-4">
          <SwitchRow label="Thank the visitor when an enquiry arrives" hint="Gives them the enquiry number. On by default." checked={v.websiteAckEnabled} onChange={(c) => setV({ ...v, websiteAckEnabled: c })} disabled={on} />
          {template("websiteAckSubject", "websiteAckBody", [DEFAULT_WEBSITE_ACK_SUBJECT, DEFAULT_WEBSITE_ACK_BODY])}
        </div>
        <div className="flex flex-col gap-4 border-t pt-6">
          <SwitchRow label="Email the visitor when their enquiry changes stage" hint="Off by default. Won reads as &quot;confirmed&quot; and Lost as &quot;closed&quot;." checked={v.websiteStageEmailsEnabled} onChange={(c) => setV({ ...v, websiteStageEmailsEnabled: c })} disabled={on} />
          {template("websiteStageSubject", "websiteStageBody", [DEFAULT_WEBSITE_STAGE_SUBJECT, DEFAULT_WEBSITE_STAGE_BODY])}
        </div>
        <div className="flex flex-col gap-4 border-t pt-6">
          <SwitchRow
            label="Remind the team when a website enquiry has no update"
            hint="Emails the assigned person and the team inbox once, if the enquiry is still in the first stage."
            checked={v.websiteNudgeEnabled}
            onChange={(c) => setV({ ...v, websiteNudgeEnabled: c })}
            disabled={on}
          />
          <Field label="Remind after (hours)" required className="max-w-48">
            {(p) => <Input {...p} type="number" inputMode="numeric" min={4} max={240} value={String(v.websiteNudgeHours)} onChange={(e) => setV({ ...v, websiteNudgeHours: Number(e.target.value) || 0 })} disabled={on || !v.websiteNudgeEnabled} />}
          </Field>
        </div>
      </div>
      {data.canEdit ? (
        <div className="mt-6 flex justify-end">
          <Button onClick={save} disabled={saving || !dirty} size="lg">
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save emails
          </Button>
        </div>
      ) : null}
    </FormSection>
  );
}

function SwitchRow({ label, hint, checked, onChange, disabled }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-start justify-between gap-4">
      <span>
        <span className="block text-base font-medium text-foreground">{label}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </label>
  );
}
