"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarDays, Globe, Loader2, MapPin, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveEventAction } from "@/lib/actions/events";
import { EVENT_CATEGORY_SUGGESTIONS, eventFormSchema, type EventFormValues } from "@/lib/validation/events";

/** Register a new event (eventId null) or change one. A registered event goes to the website's Events page by itself. */
export function EventForm({ eventId, initial, categories }: { eventId: string | null; initial: EventFormValues; categories: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const form = useForm<EventFormValues>({ resolver: zodResolver(eventFormSchema), defaultValues: initial, mode: "onTouched" });
  const { register, control, handleSubmit, formState } = form;
  const e = formState.errors;
  useUnsavedChangesWarning(formState.isDirty);
  const onWebsite = useWatch({ control, name: "showOnWebsite" });
  const suggestions = [...new Set([...EVENT_CATEGORY_SUGGESTIONS, ...categories])];

  const onSubmit = (ev: React.FormEvent<HTMLFormElement>) => {
    ev.stopPropagation();
    return handleSubmit(
      (v) =>
        start(async () => {
          const r = await saveEventAction(eventId, v);
          if (!r.ok) return void toast.error(r.message);
          form.reset(v);
          toast.success(eventId ? `Event “${r.data.title}” saved` : v.showOnWebsite ? `Event “${r.data.title}” registered. It is now on the website's Events page.` : `Event “${r.data.title}” registered`);
          router.push("/events");
          router.refresh();
        }),
      () => toast.error("Some details need a second look. Please check the fields marked in red."),
    )(ev);
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormSection title="Event" icon={<CalendarDays className="size-5" />}>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Field label="Event name" required error={e.title?.message} helper="e.g. Design Expo 2027" className="md:col-span-2">
            {(p) => <Input {...p} {...register("title")} maxLength={150} autoFocus={!eventId} />}
          </Field>
          <Field label="Type" optional error={e.category?.message} helper="Pick one or type your own, e.g. Exhibition, Workshop">
            {(p) => (
              <>
                <Input {...p} list="event-types" autoComplete="off" {...register("category")} maxLength={60} />
                <datalist id="event-types">
                  {suggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label="Start date" required error={e.startDate?.message}>
            {(p) => <Input {...p} type="date" {...register("startDate")} />}
          </Field>
          <Field label="Short description" optional error={e.summary?.message} helper="One or two lines for the event's card on the website" className="md:col-span-2">
            {(p) => <Textarea {...p} rows={2} {...register("summary")} maxLength={240} />}
          </Field>
          <Field label="Details" optional error={e.description?.message} helper="Programme, who should come, what to bring. Shown under “More about this event”." className="md:col-span-2">
            {(p) => <Textarea {...p} rows={6} {...register("description")} maxLength={5000} />}
          </Field>
        </div>
      </FormSection>

      <FormSection title="When and where" icon={<MapPin className="size-5" />}>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Field label="End date" optional error={e.endDate?.message} helper="Leave empty for a one-day event">
            {(p) => <Input {...p} type="date" {...register("endDate")} />}
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Starts at" optional error={e.startTime?.message}>
              {(p) => <Input {...p} type="time" {...register("startTime")} />}
            </Field>
            <Field label="Ends at" optional error={e.endTime?.message}>
              {(p) => <Input {...p} type="time" {...register("endTime")} />}
            </Field>
          </div>
          <Field label="Venue" optional error={e.venue?.message} helper="e.g. Auto Cluster Exhibition Centre, Hall A">
            {(p) => <Input {...p} {...register("venue")} maxLength={150} />}
          </Field>
          <Field label="Address" optional error={e.address?.message} helper="e.g. H-Block, Chinchwad, Pune">
            {(p) => <Input {...p} {...register("address")} maxLength={300} />}
          </Field>
        </div>
      </FormSection>

      <FormSection title="On the website" description="What visitors see on the main website's Events page." icon={<Globe className="size-5" />}>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Field label="Registration link" optional error={e.registrationUrl?.message} helper="Where visitors register or find out more. Gives the event a “Register” button.">
            {(p) => <Input {...p} type="url" inputMode="url" placeholder="https://" {...register("registrationUrl")} maxLength={500} />}
          </Field>
          <Field label="Poster link" optional error={e.posterUrl?.message} helper="Web address of the poster or banner image">
            {(p) => <Input {...p} type="url" inputMode="url" placeholder="https://" {...register("posterUrl")} maxLength={500} />}
          </Field>
          <label className="flex min-h-11 items-start gap-3 md:col-span-2">
            <Controller control={control} name="showOnWebsite" render={({ field }) => <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Show on the website" className="mt-0.5" />} />
            <span>
              <span className="block text-base font-medium">Show on the website</span>
              <span className="block text-sm text-muted-foreground">
                {onWebsite ? "This event appears on the website's Events page as soon as it is saved." : "Only people here can see this event. Switch on to show it on the website."}
              </span>
            </span>
          </label>
        </div>
      </FormSection>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />}
          {eventId ? "Save event" : "Register event"}
        </Button>
      </div>
    </form>
  );
}
