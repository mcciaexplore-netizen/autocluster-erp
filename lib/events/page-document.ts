/**
 * The look of an event page, as one small web document. The editor (visual), the preview and the public page all
 * show the page inside it, so what staff see while writing is what visitors get. The page is shown in a frame that
 * allows no scripts, so even a mistake in the cleaner could not touch the ERP around it.
 */
import { sanitizeEventHtml } from "./page-html";

export const PAGE_CSS = `
*{box-sizing:border-box}
html{background:#fff}
body{margin:0;padding:24px;font:16px/1.65 "Open Sans","Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1f2937;overflow-wrap:anywhere;display:flow-root}
body>:first-child{margin-top:0}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.1em 0 .5em;font-weight:700}
h1{font-size:2em}h2{font-size:1.6em}h3{font-size:1.3em}h4{font-size:1.1em}h5,h6{font-size:1em}
p{margin:0 0 .9em}
a{color:#0b63b6}
img{max-width:100%;height:auto}
table{border-collapse:collapse;max-width:100%}
td,th{border:1px solid #cbd5e1;padding:6px 10px;vertical-align:top}
th{background:#f1f5f9;text-align:left}
ul,ol{margin:0 0 .9em;padding-left:1.6em}
blockquote{margin:0 0 .9em;padding:.2em 1em;border-left:4px solid #cbd5e1;color:#475569}
hr{border:0;border-top:1px solid #cbd5e1;margin:1.2em 0}
pre{background:#f1f5f9;padding:12px;border-radius:8px;white-space:pre-wrap}
code,pre,kbd,samp{font-family:ui-monospace,Consolas,monospace;font-size:.95em}
mark{background:#fef08a}
figure{margin:0 0 .9em}
figcaption{color:#64748b;font-size:.9em}
`;

const EDIT_CSS = `
html{min-height:100%;cursor:text}
body{min-height:100vh;outline:none;caret-color:#0b63b6}
td,th{min-width:28px}
`;

/**
 * The web document for a page. The html is cleaned again here, whatever the caller did, because this is the one door
 * every page passes through on its way to a screen. `editable` makes the body a text box (the visual editor).
 */
export function buildPageDocument(html: string, opts: { editable?: boolean } = {}): string {
  const body = sanitizeEventHtml(html).html;
  const editable = opts.editable ? ' contenteditable="true" spellcheck="true"' : "";
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<base target="_blank"><style>' +
    PAGE_CSS +
    (opts.editable ? EDIT_CSS : "") +
    `</style></head><body${editable}>${body}</body></html>`
  );
}

/** The frame settings every viewer of a page uses: no scripts, no forms; links open in a new tab. */
export const PAGE_FRAME_SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
/** The editor's frame needs no popups at all. */
export const EDITOR_FRAME_SANDBOX = "allow-same-origin";
