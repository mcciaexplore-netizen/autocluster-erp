"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Handshake, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveCrmSettings } from "@/lib/actions/settings";
import {
  DEFAULT_LEAD_EMAIL_BODY_TEMPLATE,
  DEFAULT_LEAD_EMAIL_SUBJECT_TEMPLATE,
  DEFAULT_LEAD_WHATSAPP_TEMPLATE,
  fillLeadTemplate,
  LEAD_TEMPLATE_PLACEHOLDERS,
} from "@/lib/crm/templates";
import { financialYear, formatQuoteNo } from "@/lib/pricing";
import { crmSettingsSchema, type CrmSettingsInput } from "@/lib/validation/settings";

const LEAD_SAMPLE = { contact_name: "Rohan Kulkarni", company: "Sahyadri Auto Components Pvt Ltd", enquiry_title: "3D printing of 20 prototype parts" };
const DONT_MOVE = "none";

/**
 * Settings > CRM: enquiry numbers, the WhatsApp and email messages staff send to an enquirer, and the automatic move when a
 * quotation is created. (These used to sit on the General tab; the CRM tab now holds everything for the module.)
 */
export function CrmGeneralForm({ initial, orgName, stages }: { initial: CrmSettingsInput; orgName: string; stages: { id: string; name: string; type: "OPEN" | "WON" | "LOST" }[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<CrmSettingsInput>({ resolver: zodResolver(crmSettingsSchema), defaultValues: initial, mode: "onTouched" });
  const { register, control, handleSubmit, formState, reset, setValue } = form;
  const e = formState.errors;
  useUnsavedChangesWarning(formState.isDirty);

  const onSubmit = (ev: React.FormEvent<HTMLFormElement>) =>
    handleSubmit(
      (v) =>
        startTransition(async () => {
          const res = await saveCrmSettings(v);
          if (!res.ok) return void toast.error(res.message);
          reset(v);
          toast.success("CRM settings saved");
          router.refresh();
        }),
      () => toast.error("Some settings need a second look. Please check the fields marked in red."),
    )(ev);

  const leadPrefix = useWatch({ control, name: "leadPrefix" }) || "EN";
  const leadWhatsapp = useWatch({ control, name: "leadWhatsappTemplate" });
  const wonStage = stages.find((st) => st.type === "WON")?.name ?? "Won";

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormSection title="Numbers, messages and automatic moves" description="Enquiry numbers, the messages staff send to an enquirer, and what happens after a quotation." icon={<Handshake className="size-5" />}>
        <div className="flex flex-col gap-5">
          <Field
            label="Enquiry number prefix"
            required
            error={e.leadPrefix?.message}
            helper={`New enquiries will look like ${formatQuoteNo(leadPrefix.toUpperCase(), financialYear(new Date()), 1)}. Existing enquiries keep their numbers.`}
          >
            {(p) => <Input {...p} className="uppercase md:max-w-sm" {...register("leadPrefix")} />}
          </Field>
          <p className="text-sm text-muted-foreground">
            In the messages below, these words are filled in for you:{" "}
            {LEAD_TEMPLATE_PLACEHOLDERS.map((ph) => (
              <code key={ph} className="mr-1 rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
                {ph}
              </code>
            ))}
          </p>
          <Field
            label="WhatsApp message for enquiries"
            required
            error={e.leadWhatsappTemplate?.message}
            helper={
              <>
                Preview: <span className="text-foreground">{fillLeadTemplate(leadWhatsapp ?? "", { ...LEAD_SAMPLE, org_name: orgName })}</span>{" "}
                <button
                  type="button"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                  onClick={() => setValue("leadWhatsappTemplate", DEFAULT_LEAD_WHATSAPP_TEMPLATE, { shouldDirty: true, shouldValidate: true })}
                >
                  Use the standard wording
                </button>
              </>
            }
          >
            {(p) => <Textarea {...p} rows={3} {...register("leadWhatsappTemplate")} />}
          </Field>
          <Field label="Email subject for enquiries" required error={e.leadEmailSubjectTemplate?.message}>
            {(p) => <Input {...p} {...register("leadEmailSubjectTemplate")} />}
          </Field>
          <Field
            label="Email message for enquiries"
            required
            error={e.leadEmailBodyTemplate?.message}
            helper={
              <button
                type="button"
                className="font-medium text-primary underline-offset-4 hover:underline"
                onClick={() => {
                  setValue("leadEmailSubjectTemplate", DEFAULT_LEAD_EMAIL_SUBJECT_TEMPLATE, { shouldDirty: true, shouldValidate: true });
                  setValue("leadEmailBodyTemplate", DEFAULT_LEAD_EMAIL_BODY_TEMPLATE, { shouldDirty: true, shouldValidate: true });
                }}
              >
                Use the standard email
              </button>
            }
          >
            {(p) => <Textarea {...p} rows={8} {...register("leadEmailBodyTemplate")} />}
          </Field>
          <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4">
            <p className="font-medium">Automatic moves</p>
            <Field label="When a quotation is created from an enquiry, move it to:" error={e.quoteCreatedMoveToStageId?.message}>
              {(p) => (
                <Controller
                  control={control}
                  name="quoteCreatedMoveToStageId"
                  render={({ field }) => (
                    <Select value={field.value || DONT_MOVE} onValueChange={(v) => field.onChange(v === DONT_MOVE ? "" : v)}>
                      <SelectTrigger {...p} className="w-full md:max-w-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={DONT_MOVE}>Don&apos;t move</SelectItem>
                        {stages
                          .filter((st) => st.type === "OPEN")
                          .map((st) => (
                            <SelectItem key={st.id} value={st.id}>
                              {st.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
            <p className="text-sm text-muted-foreground">
              When that quotation is <strong className="text-foreground">Accepted</strong>, the enquiry is always marked as <strong className="text-foreground">{wonStage}</strong>.
            </p>
          </div>
        </div>
      </FormSection>

      <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-4">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {formState.isDirty ? "You have unsaved changes." : "All changes saved."}
        </p>
        <Button type="submit" size="lg" disabled={pending || !formState.isDirty}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />}
          Save CRM settings
        </Button>
      </div>
    </form>
  );
}
