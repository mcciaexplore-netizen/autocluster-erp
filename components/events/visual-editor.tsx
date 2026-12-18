"use client";

import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  Columns3,
  Eraser,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Minus,
  Redo2,
  Rows3,
  Strikethrough,
  Subscript,
  Superscript,
  Table2,
  Trash2,
  Underline,
  Undo2,
} from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { buildPageDocument, EDITOR_FRAME_SANDBOX } from "@/lib/events/page-document";
import { hasPageContent, sanitizeEventHtml } from "@/lib/events/page-html";
import { cn } from "@/lib/utils";

/**
 * The visual (Word-like) editor for an event page. The page lives in a frame that runs no scripts and has the same
 * look as the website's event page, so what is typed here is what visitors will see. Everything that goes in or comes
 * out is cleaned (lib/events/page-html.ts); pasting from Word or a web page keeps the formatting and drops the rest.
 */
export interface VisualEditorHandle {
  /** The page as cleaned html, right now ("" when it is empty). */
  getHtml(): string;
  /** Puts a page in the editor. Returns the cleaned html that was put there. */
  setHtml(html: string): string;
}

interface Props {
  initialHtml: string;
  /** Called a moment after the text changes, with the cleaned html. */
  onChange: (html: string) => void;
  /** Ctrl+S inside the editor. */
  onSave: () => void;
  className?: string;
}

const FONTS = ["Arial", "Calibri", "Cambria", "Courier New", "Georgia", "Segoe UI", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];
const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 36, 48];
const BLOCKS: { value: string; label: string }[] = [
  { value: "p", label: "Normal text" },
  { value: "h1", label: "Heading 1" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" },
  { value: "h4", label: "Heading 4" },
  { value: "blockquote", label: "Quote" },
  { value: "pre", label: "Code" },
];
const TEXT_COLORS = ["#111827", "#4b5563", "#9ca3af", "#dc2626", "#ea580c", "#d97706", "#00a651", "#0d9488", "#0b6cb5", "#4f46e5", "#7030a0", "#db2777"];
const HIGHLIGHTS = ["#ffff00", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#fed7aa", "#e5e7eb"];
const MAX_IMAGE_BYTES = 300 * 1024;

const subscribeNothing = () => () => {};

/** Replaces what is in the page (kept out of the component so the editor logic only reads the frame's document). */
function putBody(d: Document, html: string) {
  d.body.innerHTML = html || "<p><br></p>";
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface ToolState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  sup: boolean;
  sub: boolean;
  ul: boolean;
  ol: boolean;
  left: boolean;
  center: boolean;
  right: boolean;
  full: boolean;
  block: string;
  font: string;
  inTable: boolean;
  inLink: boolean;
}
const NO_STATE: ToolState = { bold: false, italic: false, underline: false, strike: false, sup: false, sub: false, ul: false, ol: false, left: false, center: false, right: false, full: false, block: "p", font: "", inTable: false, inLink: false };
const same = (a: ToolState, b: ToolState) => (Object.keys(a) as (keyof ToolState)[]).every((k) => a[k] === b[k]);

export const VisualEditor = forwardRef<VisualEditorHandle, Props>(function VisualEditor({ initialHtml, onChange, onSave, className }, ref) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const attached = useRef<Document | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const raf = useRef(0);
  const pending = useRef<string | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  // false while the server draws the page and while it hydrates, true in the browser: the frame is only made in the browser
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [srcDoc] = useState(() => buildPageDocument(initialHtml, { editable: true }));
  const [fullscreen, setFullscreen] = useState(false);
  const [st, setSt] = useState<ToolState>(NO_STATE);

  useEffect(() => {
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;
  });

  const doc = () => frameRef.current?.contentDocument ?? null;
  const win = () => frameRef.current?.contentWindow ?? null;

  const read = useCallback((): string => {
    const d = frameRef.current?.contentDocument;
    if (!d?.body) return "";
    const html = sanitizeEventHtml(d.body.innerHTML).html;
    return hasPageContent(html) ? html : "";
  }, []);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onChangeRef.current(read()), 250);
  }, [read]);

  const refresh = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const d = frameRef.current?.contentDocument;
      const w = frameRef.current?.contentWindow;
      if (!d || !w) return;
      const q = (c: string) => {
        try {
          return d.queryCommandState(c);
        } catch {
          return false;
        }
      };
      const v = (c: string) => {
        try {
          return String(d.queryCommandValue(c) ?? "");
        } catch {
          return "";
        }
      };
      const node = w.getSelection()?.anchorNode;
      const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
      const next: ToolState = {
        bold: q("bold"), italic: q("italic"), underline: q("underline"), strike: q("strikeThrough"), sup: q("superscript"), sub: q("subscript"),
        ul: q("insertUnorderedList"), ol: q("insertOrderedList"), left: q("justifyLeft"), center: q("justifyCenter"), right: q("justifyRight"), full: q("justifyFull"),
        block: v("formatBlock").toLowerCase().replace(/[<>]/g, "") || "p",
        font: v("fontName").replace(/["']/g, ""),
        inTable: !!el?.closest("td,th"),
        inLink: !!el?.closest("a"),
      };
      setSt((prev) => (same(prev, next) ? prev : next));
    });
  }, []);

  /** Hooks the editing frame up once it has loaded. */
  const attach = useCallback(() => {
    const d = frameRef.current?.contentDocument;
    const w = frameRef.current?.contentWindow;
    if (!d?.body || !w || attached.current === d) return;
    attached.current = d;
    try {
      d.execCommand("styleWithCSS", false, "true");
      d.execCommand("defaultParagraphSeparator", false, "p");
    } catch {
      /* an old browser: the editor still works, it just writes older html */
    }
    if (pending.current !== null) {
      putBody(d, pending.current);
      pending.current = null;
    } else if (!hasPageContent(d.body.innerHTML)) {
      putBody(d, "");
    }
    d.addEventListener("input", schedule);
    d.addEventListener("selectionchange", refresh);
    d.addEventListener("keyup", refresh);
    d.addEventListener("mouseup", refresh);
    d.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        onSaveRef.current();
      }
      if (ev.key === "Escape") setFullscreen(false);
    });
    d.addEventListener("paste", (ev) => {
      const html = ev.clipboardData?.getData("text/html");
      if (!html) return; // plain text pastes as it is
      ev.preventDefault();
      // Word and browsers wrap what was copied in a whole page; only the copied part is wanted
      const part = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i.exec(html)?.[1] ?? html;
      const cleaned = sanitizeEventHtml(part).html;
      if (cleaned) d.execCommand("insertHTML", false, cleaned);
      else {
        const text = ev.clipboardData?.getData("text/plain");
        if (text) d.execCommand("insertText", false, text);
      }
      schedule();
    });
    w.addEventListener("blur", () => {
      clearTimeout(timer.current);
      onChangeRef.current(read());
    });
    refresh();
  }, [schedule, refresh, read]);

  useEffect(() => {
    if (ready && frameRef.current?.contentDocument?.readyState === "complete") attach();
  }, [ready, attach]);
  useEffect(() => () => {
    clearTimeout(timer.current);
    cancelAnimationFrame(raf.current);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      getHtml: () => read(),
      setHtml: (html: string) => {
        const cleaned = sanitizeEventHtml(html).html;
        const d = frameRef.current?.contentDocument;
        if (d?.body && attached.current === d) putBody(d, cleaned);
        else pending.current = cleaned;
        return hasPageContent(cleaned) ? cleaned : "";
      },
    }),
    [read],
  );

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && setFullscreen(false);
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [fullscreen]);

  /** Runs one editing command on the selection in the page. */
  const exec = useCallback(
    (cmd: string, value?: string) => {
      const d = doc();
      const w = win();
      if (!d || !w) return;
      w.focus();
      d.execCommand(cmd, false, value);
      schedule();
      refresh();
    },
    [schedule, refresh],
  );

  const insertHtml = (html: string) => exec("insertHTML", html);

  const setFontSize = (px: number) => {
    const d = doc();
    const w = win();
    if (!d || !w) return;
    w.focus();
    const sel = w.getSelection();
    if (!sel || sel.isCollapsed) return void toast.info("Select the words first, then choose a size.");
    // The browser only knows sizes 1 to 7. Ask for 7, then turn each of those into an exact pixel size.
    d.execCommand("styleWithCSS", false, "false");
    d.execCommand("fontSize", false, "7");
    d.execCommand("styleWithCSS", false, "true");
    const made: HTMLElement[] = [];
    d.querySelectorAll('font[size="7"]').forEach((f) => {
      const span = d.createElement("span");
      span.style.fontSize = `${px}px`;
      while (f.firstChild) span.appendChild(f.firstChild);
      f.replaceWith(span);
      span.querySelectorAll<HTMLElement>("span").forEach((inner) => inner.style.removeProperty("font-size"));
      made.push(span);
    });
    if (made.length) {
      const r = d.createRange();
      r.setStartBefore(made[0]);
      r.setEndAfter(made[made.length - 1]);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    schedule();
    refresh();
  };

  const setLink = (url: string, newTab: boolean) => {
    const d = doc();
    const w = win();
    let href = url.trim();
    if (!d || !w || !href) return false;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(href)) href = `mailto:${href}`;
    else if (!/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(href)) href = `https://${href}`;
    w.focus();
    const sel = w.getSelection();
    if (!sel || sel.isCollapsed) {
      d.execCommand("insertHTML", false, `<a href="${attr(href)}"${newTab ? ' target="_blank"' : ""}>${attr(href.replace(/^mailto:/, ""))}</a>`);
    } else {
      d.execCommand("createLink", false, href);
      d.querySelectorAll("a").forEach((a) => {
        if (a.getAttribute("href") === href && sel.containsNode(a, true)) {
          if (newTab) a.setAttribute("target", "_blank");
          else a.removeAttribute("target");
        }
      });
    }
    schedule();
    refresh();
    return true;
  };

  const insertImage = (src: string, alt: string) => insertHtml(`<img src="${attr(src)}" alt="${attr(alt)}">`);

  const insertTable = (rows: number, cols: number) => {
    const cell = '<td style="border: 1px solid #cbd5e1; padding: 6px 10px"><br></td>';
    const row = `<tr>${cell.repeat(cols)}</tr>`;
    insertHtml(`<table style="border-collapse: collapse; width: 100%"><tbody>${row.repeat(rows)}</tbody></table><p><br></p>`);
  };

  /** Row and column tools for the table the cursor is in. */
  const tableOp = (op: "row+" | "col+" | "row-" | "col-" | "table-") => {
    const d = doc();
    const w = win();
    if (!d || !w) return;
    const node = w.getSelection()?.anchorNode;
    const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
    const cell = el?.closest("td,th") as HTMLTableCellElement | null;
    const table = cell?.closest("table");
    const row = cell?.parentElement as HTMLTableRowElement | null;
    if (!cell || !table || !row) return;
    const at = cell.cellIndex;
    const blank = (c: Element) => {
      const n = c.cloneNode(false) as HTMLElement;
      n.removeAttribute("colspan");
      n.removeAttribute("rowspan");
      n.innerHTML = "<br>";
      return n;
    };
    if (op === "row+") {
      const nr = row.cloneNode(false) as HTMLElement;
      Array.from(row.cells).forEach((c) => nr.appendChild(blank(c)));
      row.after(nr);
    } else if (op === "col+") {
      Array.from(table.rows).forEach((r) => r.cells[at]?.after(blank(r.cells[at])));
    } else if (op === "row-") {
      row.remove();
      if (!table.rows.length) table.remove();
    } else if (op === "col-") {
      Array.from(table.rows).forEach((r) => r.cells[at]?.remove());
      if (!Array.from(table.rows).some((r) => r.cells.length)) table.remove();
    } else {
      table.remove();
    }
    schedule();
    refresh();
  };

  const selectCls = "h-10 shrink-0 rounded-lg border bg-background px-2 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

  return (
    <div className={cn("flex flex-col overflow-hidden rounded-2xl border bg-card", fullscreen && "fixed inset-0 z-40 rounded-none", className)}>
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b bg-secondary/40 p-1.5"
        onMouseDown={(e) => {
          // keep the cursor in the page when a button is pressed (menus and boxes need the click as it is)
          if (!(e.target as HTMLElement).closest("select,input,textarea,[data-keep-mousedown]")) e.preventDefault();
        }}
      >
        <T label="Undo" on={() => exec("undo")}>
          <Undo2 className="size-[18px]" />
        </T>
        <T label="Redo" on={() => exec("redo")}>
          <Redo2 className="size-[18px]" />
        </T>
        <Sep />
        <select aria-label="Paragraph style" className={cn(selectCls, "w-32")} value={BLOCKS.some((b) => b.value === st.block) ? st.block : "p"} onChange={(e) => exec("formatBlock", `<${e.target.value}>`)}>
          {BLOCKS.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>
        <select aria-label="Font" className={cn(selectCls, "w-32")} value={FONTS.includes(st.font) ? st.font : ""} onChange={(e) => e.target.value && exec("fontName", e.target.value)}>
          <option value="">Font</option>
          {FONTS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
        <select aria-label="Text size" className={cn(selectCls, "w-[4.5rem]")} value="" onChange={(e) => e.target.value && setFontSize(Number(e.target.value))}>
          <option value="">Size</option>
          {SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <Sep />
        <T label="Bold (Ctrl+B)" on={() => exec("bold")} active={st.bold}>
          <Bold className="size-[18px]" />
        </T>
        <T label="Italic (Ctrl+I)" on={() => exec("italic")} active={st.italic}>
          <Italic className="size-[18px]" />
        </T>
        <T label="Underline (Ctrl+U)" on={() => exec("underline")} active={st.underline}>
          <Underline className="size-[18px]" />
        </T>
        <T label="Strikethrough" on={() => exec("strikeThrough")} active={st.strike}>
          <Strikethrough className="size-[18px]" />
        </T>
        <T label="Superscript (like the th in 4th)" on={() => exec("superscript")} active={st.sup}>
          <Superscript className="size-[18px]" />
        </T>
        <T label="Subscript" on={() => exec("subscript")} active={st.sub}>
          <Subscript className="size-[18px]" />
        </T>
        <ColorMenu label="Text colour" colors={TEXT_COLORS} icon={<Baseline className="size-[18px]" />} onPick={(c) => exec("foreColor", c)} resetLabel="Automatic colour" onReset={() => exec("foreColor", "#1f2937")} />
        <ColorMenu label="Highlight" colors={HIGHLIGHTS} icon={<Highlighter className="size-[18px]" />} onPick={(c) => exec("hiliteColor", c)} resetLabel="No highlight" onReset={() => exec("hiliteColor", "transparent")} />
        <Sep />
        <T label="Align left" on={() => exec("justifyLeft")} active={st.left}>
          <AlignLeft className="size-[18px]" />
        </T>
        <T label="Centre" on={() => exec("justifyCenter")} active={st.center}>
          <AlignCenter className="size-[18px]" />
        </T>
        <T label="Align right" on={() => exec("justifyRight")} active={st.right}>
          <AlignRight className="size-[18px]" />
        </T>
        <T label="Justify" on={() => exec("justifyFull")} active={st.full}>
          <AlignJustify className="size-[18px]" />
        </T>
        <Sep />
        <T label="Bulleted list" on={() => exec("insertUnorderedList")} active={st.ul}>
          <List className="size-[18px]" />
        </T>
        <T label="Numbered list" on={() => exec("insertOrderedList")} active={st.ol}>
          <ListOrdered className="size-[18px]" />
        </T>
        <T label="Decrease indent" on={() => exec("outdent")}>
          <IndentDecrease className="size-[18px]" />
        </T>
        <T label="Increase indent" on={() => exec("indent")}>
          <IndentIncrease className="size-[18px]" />
        </T>
        <Sep />
        <LinkMenu onApply={setLink} />
        <T label="Remove link" on={() => exec("unlink")} disabled={!st.inLink}>
          <Link2Off className="size-[18px]" />
        </T>
        <ImageMenu onInsert={insertImage} />
        <TableMenu onInsert={insertTable} />
        <LineMenu onInsert={insertHtml} />
        <Sep />
        <T
          label="Clear formatting"
          on={() => {
            exec("removeFormat");
            exec("unlink");
          }}
        >
          <Eraser className="size-[18px]" />
        </T>
        <T label={fullscreen ? "Leave full screen (Esc)" : "Full screen"} on={() => setFullscreen((f) => !f)} active={fullscreen}>
          {fullscreen ? <Minimize2 className="size-[18px]" /> : <Maximize2 className="size-[18px]" />}
        </T>
      </div>

      {st.inTable ? (
        <div role="toolbar" aria-label="Table" className="flex flex-wrap items-center gap-1 border-b bg-sky-50 px-2 py-1.5 text-sm" onMouseDown={(e) => e.preventDefault()}>
          <span className="mr-1 font-medium text-sky-900">Table:</span>
          <Button type="button" variant="outline" size="xs" onClick={() => tableOp("row+")}>
            <Rows3 aria-hidden /> Add row below
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={() => tableOp("col+")}>
            <Columns3 aria-hidden /> Add column right
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={() => tableOp("row-")}>
            Delete row
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={() => tableOp("col-")}>
            Delete column
          </Button>
          <Button type="button" variant="outline" size="xs" className="text-destructive" onClick={() => tableOp("table-")}>
            <Trash2 aria-hidden /> Delete table
          </Button>
        </div>
      ) : null}

      <div className={cn("min-h-0 bg-white", fullscreen ? "flex-1" : "h-[560px]")}>
        {ready ? (
          <iframe ref={frameRef} title="Event page editor" srcDoc={srcDoc} sandbox={EDITOR_FRAME_SANDBOX} onLoad={attach} className="block size-full border-0 bg-white" />
        ) : (
          <Skeleton className="size-full rounded-none" />
        )}
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Toolbar pieces
// ---------------------------------------------------------------------------------------------

function T({ label, on, active, children, disabled }: { label: string; on: () => void; active?: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onClick={on}
      className={cn("grid size-10 shrink-0 place-items-center rounded-lg text-foreground hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-40", active && "bg-primary/10 text-primary")}
    >
      {children}
    </button>
  );
}

function Sep() {
  return <span className="mx-1 h-6 w-px shrink-0 bg-border" aria-hidden />;
}

// ---------------------------------------------------------------------------------------------
// The little menus
// ---------------------------------------------------------------------------------------------

const triggerCls = "grid size-10 shrink-0 place-items-center rounded-lg text-foreground hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-expanded:bg-muted";

function ColorMenu({ label, colors, icon, onPick, resetLabel, onReset }: { label: string; colors: string[]; icon: React.ReactNode; onPick: (c: string) => void; resetLabel: string; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title={label} aria-label={label} className={triggerCls}>
          {icon}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56" onMouseDown={(e) => !(e.target as HTMLElement).closest("input") && e.preventDefault()}>
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <div className="grid grid-cols-6 gap-1.5">
          {colors.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              aria-label={`${label} ${c}`}
              className="size-7 rounded-md border ring-offset-1 hover:ring-2 hover:ring-ring"
              style={{ backgroundColor: c }}
              onClick={() => {
                onPick(c);
                setOpen(false);
              }}
            />
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          Other colour
          <input
            type="color"
            aria-label={`${label}: other colour`}
            className="h-8 w-12 cursor-pointer rounded border bg-transparent p-0.5"
            onChange={(e) => onPick(e.target.value)}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => {
            onReset();
            setOpen(false);
          }}
        >
          {resetLabel}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function LinkMenu({ onApply }: { onApply: (url: string, newTab: boolean) => boolean }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [newTab, setNewTab] = useState(true);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title="Link" aria-label="Link" className={triggerCls}>
          <Link2 className="size-[18px]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (onApply(url, newTab)) {
              setOpen(false);
              setUrl("");
            }
          }}
        >
          <label className="text-sm font-medium" htmlFor="ve-link-url">
            Web address, or an email
          </label>
          <Input id="ve-link-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… or name@company.com" className="h-10" autoFocus />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={newTab} onChange={(e) => setNewTab(e.target.checked)} className="size-4" /> Open in a new tab
          </label>
          <p className="text-xs text-muted-foreground">Select some words first to turn them into the link. With nothing selected, the address itself is inserted.</p>
          <Button type="submit" size="sm" disabled={!url.trim()}>
            Add link
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function ImageMenu({ onInsert }: { onInsert: (src: string, alt: string) => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [alt, setAlt] = useState("");
  const done = () => {
    setOpen(false);
    setUrl("");
    setAlt("");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title="Picture" aria-label="Picture" className={triggerCls}>
          <ImagePlus className="size-[18px]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <div className="flex flex-col gap-2.5">
          <label className="text-sm font-medium" htmlFor="ve-img-alt">
            What the picture shows (for screen readers)
          </label>
          <Input id="ve-img-alt" value={alt} onChange={(e) => setAlt(e.target.value)} className="h-10" placeholder="e.g. The company logo" />
          <label className="text-sm font-medium" htmlFor="ve-img-url">
            Picture from the web
          </label>
          <div className="flex gap-2">
            <Input id="ve-img-url" value={url} onChange={(e) => setUrl(e.target.value)} className="h-10" placeholder="https://…/picture.png" inputMode="url" />
            <Button
              type="button"
              size="sm"
              disabled={!/^https?:\/\//i.test(url.trim())}
              onClick={() => {
                onInsert(url.trim(), alt.trim());
                done();
              }}
            >
              Add
            </Button>
          </div>
          <p className="text-center text-xs text-muted-foreground">or</p>
          <label className="text-sm font-medium" htmlFor="ve-img-file">
            Picture from this computer (up to 300 KB)
          </label>
          <input
            id="ve-img-file"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="text-sm file:mr-3 file:rounded-lg file:border file:bg-secondary file:px-3 file:py-1.5 file:text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (f.size > MAX_IMAGE_BYTES) return void toast.error("That picture is larger than 300 KB. Make it smaller, or use a picture from the web.");
              const r = new FileReader();
              r.onload = () => {
                onInsert(String(r.result), alt.trim());
                done();
              };
              r.readAsDataURL(f);
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function TableMenu({ onInsert }: { onInsert: (rows: number, cols: number) => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const clamp = (v: string, max: number) => Math.min(max, Math.max(1, Math.trunc(Number(v)) || 1));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title="Table" aria-label="Table" className={triggerCls}>
          <Table2 className="size-[18px]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onInsert(rows, cols);
            setOpen(false);
          }}
        >
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Rows
              <Input type="number" min={1} max={30} value={rows} onChange={(e) => setRows(clamp(e.target.value, 30))} className="h-10" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Columns
              <Input type="number" min={1} max={8} value={cols} onChange={(e) => setCols(clamp(e.target.value, 8))} className="h-10" />
            </label>
          </div>
          <Button type="submit" size="sm">
            Insert table
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function LineMenu({ onInsert }: { onInsert: (html: string) => void }) {
  const [open, setOpen] = useState(false);
  const lines = [
    { label: "Solid line", html: '<hr style="border: 0; border-top: 1px solid #94a3b8; margin: 18px 0">' },
    { label: "Dashed line", html: '<hr style="border: 0; border-top: 1px dashed #555555; margin: 18px 0">' },
    { label: "Thick line", html: '<hr style="border: 0; border-top: 3px solid #0b6cb5; margin: 18px 0">' },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title="Divider line" aria-label="Divider line" className={triggerCls}>
          <Minus className="size-[18px]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-48" onMouseDown={(e) => e.preventDefault()}>
        {lines.map((l) => (
          <button
            key={l.label}
            type="button"
            className="flex h-10 items-center rounded-lg px-2 text-left text-sm hover:bg-muted"
            onClick={() => {
              onInsert(l.html);
              setOpen(false);
            }}
          >
            {l.label}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
