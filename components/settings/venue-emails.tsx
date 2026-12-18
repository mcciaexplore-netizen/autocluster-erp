"use client";

import { Loader2, Mail, RotateCcw, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveVenueEmailsAction } from "@/lib/actions/venues";
import { VENUE_EMAIL_DEFAULTS, VENUE_EMAIL_KINDS, VENUE_EMAIL_PLACEHOLDERS } from "@/lib/venues/emails";
import type { VenueSettings } from "@/lib/venues-data";

/** Settings > Venues > Emails: the team inbox, and each visitor email's switch, subject and text. */
export function VenueEmailsForm({ data }: { data: VenueSettings }) {
  const router = useRouter();
  const initial = data.emails;
  const [v, setV] = useState(initial);
  const [saving, start] = useTransition();
  const [openKind, setOpenKind] = useState<string | null>(null);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  useUnsavedChangesWarning(dirty);
  const ro = !data.canEdit;

  const save = () =>
    start(async () => {
      const r = await saveVenueEmailsAction(v);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Venue emails saved.");
      router.refresh();
    });

  return (
    <FormSection title="Emails" description="What visitors are emailed about their booking. Emails go out once email is set up (Resend); until then each one is logged on the booking as not sent." icon={<Mail className="size-5" />}>
      <Field label="Venue team inbox" optional helper="Gets a copy of every confirmed booking. Separate several with commas.">
        {(p) => <Input {...p} type="text" value={v.team} onChange={(e) => setV({ ...v, team: e.target.value })} disabled={ro} placeholder="venues@example.org" />}
      </Field>
      <ul className="flex flex-col divide-y rounded-xl border">
        {VENUE_EMAIL_KINDS.map((k) => {
          const t = v.templates[k];
          const d = VENUE_EMAIL_DEFAULTS[k];
          const edited = t.subject !== d.subject || t.body !== d.body;
          return (
            <li key={k} className="flex flex-col gap-3 p-3">
              <div className="flex items-start justify-between gap-3">
                <span>
                  <span className="block text-base font-medium">{d.label}</span>
                  <span className="block text-sm text-muted-foreground">
                    {d.when}
                    {edited ? " · wording changed" : ""}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setOpenKind(openKind === k ? null : k)}>
                    {openKind === k ? "Hide" : "Wording"}
                  </Button>
                  <Switch aria-label={`Send "${d.label}"`} checked={t.on} disabled={ro} onCheckedChange={(on) => setV({ ...v, templates: { ...v.templates, [k]: { ...t, on } } })} />
                </span>
              </div>
              {openKind === k ? (
                <div className="flex flex-col gap-3">
                  <Field label="Subject">{(p) => <Input {...p} value={t.subject} disabled={ro} maxLength={200} onChange={(e) => setV({ ...v, templates: { ...v.templates, [k]: { ...t, subject: e.target.value } } })} />}</Field>
                  <Field label="Text" helper={`You can use ${VENUE_EMAIL_PLACEHOLDERS.join(" ")}`}>
                    {(p) => <Textarea {...p} rows={8} value={t.body} disabled={ro} maxLength={5000} onChange={(e) => setV({ ...v, templates: { ...v.templates, [k]: { ...t, body: e.target.value } } })} />}
                  </Field>
                  {edited && !ro ? (
                    <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setV({ ...v, templates: { ...v.templates, [k]: { ...t, subject: d.subject, body: d.body } } })}>
                      <RotateCcw aria-hidden /> Back to the original
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!ro ? (
        <Button onClick={save} disabled={saving || !dirty} className="self-start">
          {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save emails
        </Button>
      ) : null}
    </FormSection>
  );
}
