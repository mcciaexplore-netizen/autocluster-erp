"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarDays, FileText, Globe, IndianRupee, Loader2, MapPin, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { EventCard } from "@/components/events/event-card";
import { PageEditor, type PageEditorHandle } from "@/components/events/page-editor";
import { PosterPicker } from "@/components/events/poster-picker";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveEventPageAction } from "@/lib/actions/event-pages";
import { saveEventAction } from "@/lib/actions/events";
import { previewEventFromForm } from "@/lib/events/preview-event";
import { EVENT_CATEGORY_SUGGESTIONS, eventFormSchema, isWebAddress, type EventFormValues } from "@/lib/validation/events";
import { cn } from "@/lib/utils";

/**
 * Register a new event (eventId null) or change one. A registered event goes to the website's Events page by itself.
 * The card beside the form shows how the event will look on the website's Events page, as you type.
 * The "Website page" section holds the page editor (visual or HTML code); the page is saved together with the event.
 */
export function EventForm({
  eventId,
  initial,
  categories,
  org,
  page,
  poster,
}: {
  eventId: string | null;
  initial: EventFormValues;
  categories: string[];
  org: string;
  /** The picture already uploaded for this event, as a data address (none for a new event). */
  poster: string | null;
  /** The page written so far (none for a new event). */
  page: { mode: "visual" | "html"; html: string } | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const editor = useRef<PageEditorHandle>(null);
  // Once a new event is saved but its page is not (for example the page was too long), the form stays open: saving again changes that event instead of registering a second one.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const savedId = eventId ?? createdId;
  // The app keeps a form it has shown alive in the background, so a finished registration clears the form (and the editor, by remounting it)
  // instead of leaving the last event's details for the next "Register event".
  const [editorKey, setEditorKey] = useState(0);
  // The poster picture: what the event has uploaded now, and what was chosen in this form but is not saved yet ("" = nothing new, "remove", or a new picture).
  const [uploaded, setUploaded] = useState<string | null>(poster);
  const [posterChange, setPosterChange] = useState("");
  const picture = posterChange.startsWith("data:") ? posterChange : posterChange === "remove" ? null : uploaded;
  const form = useForm<EventFormValues>({ resolver: zodResolver(eventFormSchema), defaultValues: initial, mode: "onTouched" });
  const { register, control, handleSubmit, formState } = form;
  const e = formState.errors;
  useUnsavedChangesWarning(formState.isDirty || posterChange !== "");
  const onWebsite = useWatch({ control, name: "showOnWebsite" });
  const [wTitle, wCategory, wSummary, wDescription, wStart, wEnd, wStartTime, wEndTime, wVenue, wAddress, wPoster, wRegister, wFeeKind, wFeeAmount] = useWatch({
    control,
    name: ["title", "category", "summary", "description", "startDate", "endDate", "startTime", "endTime", "venue", "address", "posterUrl", "registrationUrl", "feeKind", "feeAmount"],
  });
  const preview = useMemo(
    () =>
      previewEventFromForm(
        {
          title: wTitle, category: wCategory, summary: wSummary, description: wDescription, startDate: wStart, endDate: wEnd, startTime: wStartTime, endTime: wEndTime, venue: wVenue, address: wAddress,
          posterUrl: wPoster && isWebAddress(wPoster) ? wPoster : "", registrationUrl: wRegister, feeKind: wFeeKind, feeAmount: wFeeAmount,
        },
        savedId ?? "new",
        picture,
      ),
    [wTitle, wCategory, wSummary, wDescription, wStart, wEnd, wStartTime, wEndTime, wVenue, wAddress, wPoster, wRegister, wFeeKind, wFeeAmount, savedId, picture],
  );
  const suggestions = [...new Set([...EVENT_CATEGORY_SUGGESTIONS, ...categories])];

  const onSubmit = (ev: React.FormEvent<HTMLFormElement>) => {
    ev.stopPropagation();
    return handleSubmit(
      (v) =>
        start(async () => {
          const pg = editor.current?.getValue();
          if (pg?.tooLong) return void toast.error("The website page is too long to save. Remove some text or smaller pictures, then save again.");
          const r = await saveEventAction(savedId, v, posterChange);
          if (!r.ok) return void toast.error(r.message);
          form.reset(v);
          if (!savedId) setCreatedId(r.data.id);
          if (posterChange) {
            setUploaded(posterChange === "remove" ? null : posterChange);
            setPosterChange("");
          }
          let pageNote = "";
          if (pg?.dirty) {
            const pr = await saveEventPageAction(r.data.id, pg.mode, pg.html);
            if (!pr.ok) {
              router.refresh();
              return void toast.error(`Event “${r.data.title}” was saved, but its website page was not: ${pr.message}`);
            }
            editor.current?.markSaved(pr.data.html);
            pageNote = pr.data.removed.length ? ` The page was saved too. ${pr.data.removed[0]}` : " Its website page is saved too.";
          }
          const done = savedId
            ? `Event “${r.data.title}” saved.${pageNote}`
            : v.showOnWebsite
              ? `Event “${r.data.title}” registered. It is now on the website's Events page.${pageNote}`
              : `Event “${r.data.title}” registered.${pageNote}`;
          toast.success(done);
          if (!eventId) {
            form.reset(initial);
            setCreatedId(null);
            setUploaded(null);
            setPosterChange("");
            setEditorKey((k) => k + 1);
          }
          router.push("/events");
          router.refresh();
        }),
      () => toast.error("Some details need a second look. Please check the fields marked in red."),
    )(ev);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_21rem] xl:items-start">
      <div className="flex min-w-0 flex-col gap-6">
      <FormSection title="Event" icon={<CalendarDays className="size-5" />}>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Field label="Event name" required error={e.title?.message} helper="e.g. Design Expo 2027" className="md:col-span-2">
            {(p) => <Input {...p} {...register("title")} maxLength={150} autoFocus={!eventId} />}
          </Field>
          <div className="md:col-span-2">
            <p className="mb-1.5 text-sm font-medium">
              Event photo <span className="font-normal text-muted-foreground">(optional)</span>
            </p>
            <PosterPicker
              src={picture}
              onPick={(d) => {
                setPosterChange(d);
                form.setValue("posterUrl", "", { shouldDirty: true, shouldValidate: true });
              }}
              onRemove={() => setPosterChange(uploaded ? "remove" : "")}
            />
            <p className="mt-2 text-sm text-muted-foreground">This photo is the top of the event&apos;s card on the website. Any picture works: after you choose it, move and zoom it to decide what the card shows, or show the whole picture. The card beside the form shows the result.</p>
          </div>
          {picture ? null : (
            <Field label="Or a photo web address" optional error={e.posterUrl?.message} helper="Web address of a picture that is already on the internet" className="md:col-span-2">
              {(p) => <Input {...p} type="url" inputMode="url" placeholder="https://" {...register("posterUrl")} maxLength={500} />}
            </Field>
          )}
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
          <Field label="Event from date" required error={e.startDate?.message}>
            {(p) => <Input {...p} type="date" {...register("startDate")} />}
          </Field>
          <Field label="Event to date" optional error={e.endDate?.message} helper="Leave empty for a one-day event">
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
          <Field label="Venue" optional error={e.venue?.message} helper="Shown on the card, e.g. SB Road, Hall A. Type Online for an online event.">
            {(p) => <Input {...p} {...register("venue")} maxLength={150} />}
          </Field>
          <Field label="Address" optional error={e.address?.message} helper="e.g. H-Block, Chinchwad, Pune">
            {(p) => <Input {...p} {...register("address")} maxLength={300} />}
          </Field>
          <Field label="Fee" optional error={e.feeAmount?.message} helper="Shown on the card: Free, or the fee in rupees" className="md:col-span-2">
            {(p) => (
              <div className="flex flex-wrap items-center gap-2">
                <Controller
                  control={control}
                  name="feeKind"
                  render={({ field }) => (
                    <div role="radiogroup" aria-label="Fee" className="flex gap-2">
                      {(
                        [
                          ["none", "Not shown"],
                          ["free", "Free"],
                          ["paid", "Paid"],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          role="radio"
                          aria-checked={field.value === k}
                          onClick={() => field.onChange(k)}
                          className={cn(
                            "inline-flex h-11 items-center rounded-full border px-4 text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                            field.value === k ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-primary",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                />
                {wFeeKind === "paid" ? (
                  <div className="relative">
                    <IndianRupee className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input {...p} {...register("feeAmount")} inputMode="numeric" placeholder="4000" maxLength={12} className="w-40 pl-9" aria-label="Fee in rupees" />
                  </div>
                ) : null}
              </div>
            )}
          </Field>
        </div>
      </FormSection>

      <FormSection title="On the website" description="What visitors see on the main website's Events page." icon={<Globe className="size-5" />}>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Field label="Registration link" optional error={e.registrationUrl?.message} helper="Where visitors register or find out more. Gives the event a “Register” button.">
            {(p) => <Input {...p} type="url" inputMode="url" placeholder="https://" {...register("registrationUrl")} maxLength={500} />}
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
      </div>

      <aside aria-label="How it looks on the website" className="xl:sticky xl:top-20">
        <div className="rounded-2xl border bg-sky-50/70 p-4">
          <p className="text-sm font-semibold">How it looks on the website</p>
          <p className="mb-3 text-xs text-muted-foreground">This card changes as you fill in the form.</p>
          <EventCard event={preview} />
          <p className="mt-3 text-xs text-muted-foreground">
            {onWebsite ? "This card appears on the website's Events page once the event is saved." : "This event is not shown on the website. This is how it would look if you switch it on."}
          </p>
        </div>
      </aside>
      </div>

      <FormSection
        title="Website page"
        description="The full page visitors read when they open this event on the website: write it here like in a word processor, or paste HTML code and see it beside the code. It is saved together with the event. Fill in the event details above first: the templates use them."
        icon={<FileText className="size-5" />}
      >
        <PageEditor
          key={editorKey}
          ref={editor}
          embedded
          eventId={savedId}
          preview={preview}
          org={org}
          initialHtml={page?.html ?? ""}
          initialMode={page?.mode ?? "visual"}
          onSaveShortcut={() => formRef.current?.requestSubmit()}
        />
      </FormSection>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />}
          {savedId ? "Save event" : "Register event"}
        </Button>
      </div>
    </form>
  );
}
