"use client";

import { ArrowLeft, Code2, ExternalLink, FileText, LayoutTemplate, Loader2, RotateCcw, Save, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { forwardRef, useCallback, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { PageFrame } from "@/components/events/page-frame";
import { VisualEditor, type VisualEditorHandle } from "@/components/events/visual-editor";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveEventPageAction } from "@/lib/actions/event-pages";
import { hasPageContent, MAX_PAGE_HTML, sanitizeEventHtml } from "@/lib/events/page-html";
import { PAGE_TEMPLATES, type PageTemplate } from "@/lib/events/page-templates";
import type { PublicEvent } from "@/lib/events/rules";
import { whenLabel } from "@/lib/events/when-label";
import { cn } from "@/lib/utils";

type Mode = "visual" | "html";

const TABS: { mode: Mode; label: string; hint: string; icon: typeof FileText }[] = [
  { mode: "visual", label: "Visual editor", hint: "Write and format like in a word processor", icon: FileText },
  { mode: "html", label: "HTML code", hint: "Type or paste HTML code and see it beside the code", icon: Code2 },
];

/** What the Register / Change event form asks the embedded editor for when it saves. */
export interface PageEditorHandle {
  /** The page as it stands now, which editor wrote it, whether it differs from what was last saved, and whether it is too long to store. */
  getValue: () => { html: string; mode: "visual" | "html"; dirty: boolean; tooLong: boolean };
  /** Tells the editor this is now the saved page (so it is no longer "changed"). */
  markSaved: (html: string) => void;
}

interface Props {
  /** The event the page belongs to; null while the event is still being registered (the form then saves the page with the event). */
  eventId: string | null;
  /** The event as the website words it (dates, times, place). */
  preview: PublicEvent;
  org: string;
  initialHtml: string;
  initialMode: "visual" | "html";
  /** Inside the Register / Change event form: no heading, address banner or Save buttons; the form saves the page together with the event. */
  embedded?: boolean;
  /** Ctrl+S inside the embedded editor (the form saves). */
  onSaveShortcut?: () => void;
  /** The standalone screen only. */
  slug?: string;
  title?: string;
  showOnWebsite?: boolean;
  /** When the page was last saved ("" when it never was), worded on the server. */
  savedLabel?: string;
}

/** The editor for the page of one event: a visual (word-processor) editor and an HTML code editor with a live preview. */
export const PageEditor = forwardRef<PageEditorHandle, Props>(function PageEditor(
  { eventId, slug = "", title = "", showOnWebsite = false, preview, org, initialHtml, initialMode, savedLabel = "", embedded = false, onSaveShortcut },
  ref,
) {
  const visual = useRef<VisualEditorHandle>(null);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [html, setHtml] = useState(initialHtml);
  const [savedHtml, setSavedHtml] = useState(initialHtml);
  const [saved, setSaved] = useState(savedLabel);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [ask, setAsk] = useState<null | { title: string; text: string; yes: string; run: () => void }>(null);
  const [pending, start] = useTransition();

  const deferred = useDeferredValue(html);
  const cleaned = useMemo(() => sanitizeEventHtml(deferred), [deferred]);
  const shown = useMemo(() => (hasPageContent(cleaned.html) ? cleaned.html : ""), [cleaned.html]);
  const dirty = cleaned.html !== savedHtml;
  useUnsavedChangesWarning(dirty);
  const tooLong = html.length > MAX_PAGE_HTML;

  const onVisualChange = useCallback((h: string) => setHtml(h), []);

  /** The page as it stands now, whichever editor is showing. */
  const current = useCallback(() => (mode === "visual" ? (visual.current?.getHtml() ?? html) : html), [mode, html]);

  const switchTo = (next: Mode) => {
    if (next === mode) return;
    let h = current();
    if (next === "visual") h = visual.current?.setHtml(h) ?? h;
    setHtml(h);
    setMode(next);
  };

  useImperativeHandle(
    ref,
    () => ({
      getValue: () => {
        const h = current();
        return { html: h, mode, dirty: sanitizeEventHtml(h).html !== savedHtml, tooLong: h.length > MAX_PAGE_HTML };
      },
      markSaved: (h: string) => setSavedHtml(h),
    }),
    [current, mode, savedHtml],
  );

  const save = useCallback(() => {
    if (pending || !eventId) return;
    const h = current();
    if (h.length > MAX_PAGE_HTML) return void toast.error("This page is too long. Remove some text or smaller pictures.");
    start(async () => {
      const r = await saveEventPageAction(eventId, mode, h);
      if (!r.ok) return void toast.error(r.message);
      setSavedHtml(r.data.html);
      setSaved(whenLabel(r.data.updatedAt));
      if (r.data.removed.length || mode === "visual") {
        setHtml(r.data.html);
      }
      if (r.data.removed.length) toast.warning(`Saved. ${r.data.removed[0]}`);
      else toast.success(showOnWebsite ? "Page saved. It shows on the website within about a minute." : "Page saved. It will show on the website once Website is switched on for this event.");
    });
  }, [pending, current, eventId, mode, showOnWebsite]);

  // Ctrl+S saves (inside the visual editor it is handled by the editor itself). Embedded: the form saves.
  useEffect(() => {
    if (embedded) return;
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, embedded]);

  const applyTemplate = (t: PageTemplate | null) => {
    const h = t ? t.build({ title: preview.title, dateLabel: preview.dateLabel, timeLabel: preview.timeLabel, placeLabel: preview.placeLabel, org }) : "";
    const put = () => {
      const clean = visual.current?.setHtml(h) ?? h;
      setHtml(mode === "html" ? h : clean);
      setTemplateOpen(false);
    };
    if (hasPageContent(current())) {
      setTemplateOpen(false);
      setAsk({ title: t ? `Start from “${t.name}”?` : "Clear the page?", text: "This replaces everything written on the page so far. You can still go back with “Undo changes” until you save.", yes: t ? "Yes, use this template" : "Yes, clear it", run: put });
    } else put();
  };

  const revert = () =>
    setAsk({
      title: "Undo all changes since the last save?",
      text: "The page goes back to the way it was when it was last saved.",
      yes: "Yes, undo changes",
      run: () => {
        visual.current?.setHtml(savedHtml);
        setHtml(savedHtml);
      },
    });

  const liveAddress = `/website/events/${slug}`;

  return (
    <div>
      {embedded ? null : (
      <>
      <PageHeader
        title="Event page"
        description={
          <>
            Write the page for <span className="font-medium text-foreground">{title}</span>: the text, pictures and layout visitors read on the website.
          </>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/events">
                <ArrowLeft aria-hidden /> Events
              </Link>
            </Button>
            <Button type="button" onClick={save} disabled={pending || tooLong}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save page
            </Button>
          </>
        }
      />

      <div className={cn("mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border px-4 py-3 text-sm", showOnWebsite ? "border-sky-200 bg-sky-50 text-sky-950" : "border-amber-300 bg-amber-50 text-amber-950")}>
        {showOnWebsite ? (
          <>
            <span>
              This event is <strong>on the website</strong>. Its page is at{" "}
              <a href={liveAddress} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                {liveAddress}
              </a>
              <ExternalLink className="mb-0.5 ml-1 inline size-3.5" aria-hidden />
            </span>
            <span className="text-sky-900/80">The website&apos;s team can also read it from <code className="rounded bg-white/70 px-1.5 py-0.5">/api/public/events/{slug}/page</code></span>
          </>
        ) : (
          <span>
            <TriangleAlert className="mb-0.5 mr-1.5 inline size-4" aria-hidden />
            This event is <strong>not shown on the website</strong>, so its page is not public yet. You can still write it; switch <strong>Website</strong> on in Events to publish.
          </span>
        )}
      </div>
      </>
      )}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="How to edit the page" className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <button
              key={t.mode}
              type="button"
              role="tab"
              id={`tab-${t.mode}`}
              aria-selected={mode === t.mode}
              aria-controls={`panel-${t.mode}`}
              title={t.hint}
              onClick={() => switchTo(t.mode)}
              className={cn(
                "inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                mode === t.mode ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-primary",
              )}
            >
              <t.icon className="size-4" aria-hidden /> {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Popover open={templateOpen} onOpenChange={setTemplateOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm">
                <LayoutTemplate aria-hidden /> Start from a template
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-96 gap-1">
              <p className="px-1 pb-1 text-xs text-muted-foreground">A template fills the page with this event&apos;s name, date, time and venue. Replace the [bracketed] parts with your own words.</p>
              {PAGE_TEMPLATES.map((t) => (
                <button key={t.id} type="button" onClick={() => applyTemplate(t)} className="rounded-lg px-2.5 py-2 text-left hover:bg-muted">
                  <span className="block text-sm font-medium">{t.name}</span>
                  {t.description ? <span className="block text-xs text-muted-foreground">{t.description}</span> : null}
                </button>
              ))}
              <button type="button" onClick={() => applyTemplate(null)} className="rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground hover:bg-muted">
                Blank page
              </button>
            </PopoverContent>
          </Popover>
          <Button type="button" variant="ghost" size="sm" onClick={revert} disabled={!dirty}>
            <RotateCcw aria-hidden /> Undo changes
          </Button>
        </div>
      </div>

      <div id="panel-visual" role="tabpanel" aria-labelledby="tab-visual" hidden={mode !== "visual"}>
        <VisualEditor ref={visual} initialHtml={initialHtml} onChange={onVisualChange} onSave={embedded ? (onSaveShortcut ?? (() => {})) : save} />
        <p className="mt-2 text-sm text-muted-foreground">
          Tip: you can paste straight from Word or another web page; the formatting comes along and anything unsafe is dropped.{embedded ? "" : " Ctrl+S saves."}
        </p>
      </div>

      <div id="panel-html" role="tabpanel" aria-labelledby="tab-html" hidden={mode !== "html"} className={cn("gap-4 lg:grid-cols-2", mode === "html" ? "grid" : "hidden")}>
        <div className="min-w-0">
          <label htmlFor="page-code" className="mb-1.5 block text-sm font-medium">
            HTML code
          </label>
          <textarea
            id="page-code"
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            spellCheck={false}
            wrap="off"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={'<h2 style="text-align:center">Your heading</h2>\n<p>Type or paste your HTML here…</p>'}
            className="block h-[560px] w-full resize-y rounded-2xl border bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 placeholder:text-slate-500 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          />
          <p className="mt-2 text-sm text-muted-foreground">
            Only formatting is kept: text, headings, lists, tables, links, pictures and inline <code>style=&quot;…&quot;</code>. Scripts, forms, frames and <code>&lt;style&gt;</code> blocks are removed.
          </p>
          {cleaned.removed.length ? (
            <div role="status" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-medium">Left out of the page:</p>
              <ul className="mt-1 list-disc pl-5">
                {cleaned.removed.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-sm font-medium">Live preview</p>
          <div className="h-[560px] overflow-auto rounded-2xl border bg-white">{shown ? <PageFrame html={shown} title="Live preview of the page" /> : <p className="p-6 text-muted-foreground">Nothing to show yet. Type some HTML on the left.</p>}</div>
        </div>
      </div>

      {embedded ? (
        tooLong ? (
          <p className="mt-3 text-sm font-medium text-destructive" role="alert">
            This page is too long to save. Remove some text or smaller pictures.
          </p>
        ) : null
      ) : (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {tooLong ? <span className="font-medium text-destructive">This page is too long to save. Remove some text or smaller pictures.</span> : dirty ? <span className="font-medium text-amber-700">You have changes that are not saved.</span> : saved ? `Saved ${saved}.` : "Not saved yet."}
          </p>
          <Button type="button" onClick={save} disabled={pending || tooLong}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save page
          </Button>
        </div>
      )}

      <AlertDialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
            <AlertDialogDescription className="text-base">{ask?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>No, keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                ask?.run();
                setAsk(null);
              }}
            >
              {ask?.yes}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
});
