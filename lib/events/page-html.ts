/**
 * The page of an event: the text staff write in the Events editor (visual or HTML code) and what the website is given.
 *
 * Staff may type or paste any HTML, and the result is shown on a public website, so every piece of it goes through
 * `sanitizeEventHtml` before it is stored, before it is previewed and before it is shown. The cleaner never passes
 * the original text through: it reads the HTML into tags and text, keeps only what is on the lists below, and writes
 * it out again with everything escaped. Scripts, event handlers (onclick...), frames, forms, `<style>` blocks, unsafe
 * links and unsafe CSS are simply not on the lists, so they cannot survive. Plain functions, no DOM and no Next.js
 * imports, so the browser (live preview) and the server (saving) use the same code.
 */

/** Longest page we store (characters of HTML, pictures embedded in the page included). */
export const MAX_PAGE_HTML = 500_000;

export interface CleanedHtml {
  html: string;
  /** Plain sentences about what was left out, for the editor to show. Empty when nothing was removed. */
  removed: string[];
}

// ---------------------------------------------------------------------------------------------
// What is allowed
// ---------------------------------------------------------------------------------------------

const ALLOWED_TAGS = new Set([
  "a", "abbr", "address", "article", "aside", "b", "big", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "details", "dfn",
  "div", "dl", "dt", "em", "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i", "img", "ins", "kbd", "li", "main", "mark",
  "nav", "ol", "p", "pre", "q", "s", "samp", "section", "small", "span", "strike", "strong", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead",
  "time", "tr", "tt", "u", "ul", "var", "wbr",
]);
const VOID_TAGS = new Set(["br", "hr", "img", "col", "wbr"]);

/** Tags whose whole content is thrown away, with the reason shown to the author ("quiet": the page wrapper a paste brings along, no warning). */
const DROPPED: Record<string, "script" | "style" | "active" | "quiet"> = {
  script: "script", style: "style",
  iframe: "active", frame: "active", frameset: "active", object: "active", embed: "active", applet: "active", noscript: "active", noembed: "active", noframes: "active",
  template: "active", textarea: "active", select: "active", option: "active", optgroup: "active", svg: "active", math: "active", canvas: "active",
  audio: "active", video: "active", source: "active", track: "active", xmp: "active", plaintext: "active", button: "active", input: "active", dialog: "active", portal: "active",
  head: "quiet", title: "quiet", meta: "quiet", link: "quiet", base: "quiet", param: "quiet", bgsound: "quiet", isindex: "quiet",
};
/** Dropped tags that have no closing tag, so there is nothing to skip over. */
const DROPPED_VOID = new Set(["input", "meta", "link", "base", "source", "track", "param", "bgsound", "isindex", "embed", "frame", "keygen"]);
/** Dropped tags whose content is plain text up to the closing tag (so a "<" inside is not a tag). */
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "noscript", "iframe", "noembed", "noframes", "plaintext"]);

const ALIGN = /^(left|right|center|justify)$/i;
const VALIGN = /^(top|middle|bottom|baseline)$/i;
const DIMENSION = /^\d{1,4}(\.\d+)?%?$/;
const SMALL_INT = /^\d{1,3}$/;

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "target", "title"]),
  img: new Set(["src", "alt", "width", "height", "title"]),
  table: new Set(["border", "cellpadding", "cellspacing", "width", "height"]),
  td: new Set(["colspan", "rowspan", "width", "height", "valign"]),
  th: new Set(["colspan", "rowspan", "width", "height", "valign", "scope"]),
  tr: new Set(["valign"]),
  col: new Set(["span", "width"]),
  colgroup: new Set(["span", "width"]),
  ol: new Set(["start", "type", "reversed"]),
  ul: new Set(["type"]),
  li: new Set(["value", "type"]),
  font: new Set(["color", "face", "size"]),
  hr: new Set(["width", "size"]),
  time: new Set(["datetime"]),
  q: new Set(["cite"]),
  details: new Set(["open"]),
};
const GLOBAL_ATTRS = new Set(["style", "title", "lang", "dir", "align"]);

/** CSS properties that may stay in a style="" attribute. Nothing that positions, hides, loads a file or animates. */
const STYLE_PROPS = new Set([
  "color", "background-color", "background", "font", "font-family", "font-size", "font-weight", "font-style", "font-variant", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-decoration", "text-decoration-line", "text-decoration-color", "text-decoration-style", "text-indent", "text-transform", "text-shadow", "vertical-align", "white-space",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-color", "border-style", "border-width", "border-radius", "border-collapse", "border-spacing",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "width", "height", "min-width", "max-width", "min-height", "max-height",
  "display", "float", "clear", "list-style", "list-style-type", "table-layout", "caption-side", "object-fit", "box-sizing", "overflow-wrap", "word-break", "opacity",
]);
const DISPLAY_OK = /^(block|inline|inline-block|list-item|table|table-row|table-cell|table-row-group|table-header-group|table-footer-group|table-caption|flex|inline-flex)$/i;
const FLOAT_OK = /^(left|right|none)$/i;
/** A CSS value is kept only when it is made of ordinary characters and mentions nothing that loads or runs anything. */
const VALUE_CHARS = /^[\p{L}\p{N}\s#%.,()\-+/'"_*]+$/u;
/** Dropped styling worth telling the author about (anything else a paste brings along is left out without a word). */
const CSS_WORTH_A_WARNING = /^(position|top|left|right|bottom|z-index|transform|filter|animation|transition|visibility|pointer-events|content|clip|clip-path|mask|background-image)$/;
const VALUE_BAD = /url\s*\(|expression|javascript|vbscript|@|\\|\/\*|behavior|binding|var\s*\(|env\s*\(|attr\s*\(|image-set|image\s*\(|element\s*\(|-moz-|-webkit-/i;

// ---------------------------------------------------------------------------------------------
// Text and entities
// ---------------------------------------------------------------------------------------------

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  bull: "•", middot: "·", rarr: "→", larr: "←", uarr: "↑", darr: "↓", deg: "°", plusmn: "±", times: "×", divide: "÷", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§", para: "¶",
  laquo: "«", raquo: "»", frac12: "½", frac14: "¼", frac34: "¾", sup2: "²", sup3: "³", micro: "µ", infin: "∞", ne: "≠", le: "≤", ge: "≥", check: "✓", star: "☆", hearts: "♥", ensp: " ", emsp: " ", thinsp: " ", shy: "",
};

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,10});?/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "�";
      if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) return "";
      return String.fromCodePoint(code);
    }
    const hit = NAMED[body.toLowerCase()];
    return hit === undefined ? whole : hit;
  });
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;");
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Used by the templates: text from an event (a title) placed safely inside a page. */
export const escapeHtmlText = escapeText;

// ---------------------------------------------------------------------------------------------
// Reading HTML into tokens
// ---------------------------------------------------------------------------------------------

type Token =
  | { t: "text"; v: string }
  | { t: "open"; name: string; attrs: [string, string][]; selfClosing: boolean }
  | { t: "close"; name: string };

const NAME = /[a-zA-Z][a-zA-Z0-9:_-]*/y;
const MAX_ATTRS = 40;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const n = src.length;
  let i = 0;
  let text = "";
  const flush = () => {
    if (text) out.push({ t: "text", v: text });
    text = "";
  };
  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      text += src.slice(i);
      break;
    }
    text += src.slice(i, lt);
    i = lt;
    const next = src[i + 1];
    if (next === "!") {
      // <!-- comment -->, <!DOCTYPE ...>, <![CDATA[ ... ]]>: none of it is kept
      if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        i = end === -1 ? n : end + 3;
      } else {
        const end = src.indexOf(">", i + 2);
        i = end === -1 ? n : end + 1;
      }
      continue;
    }
    if (next === "?") {
      const end = src.indexOf(">", i + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const closing = next === "/";
    const nameStart = i + (closing ? 2 : 1);
    NAME.lastIndex = nameStart;
    const m = NAME.exec(src);
    if (!m) {
      if (closing) {
        // "</" not followed by a letter is a bogus comment up to ">"
        const end = src.indexOf(">", i + 2);
        i = end === -1 ? n : end + 1;
      } else {
        text += "<"; // a lone "<" is just text
        i += 1;
      }
      continue;
    }
    const name = m[0].toLowerCase();
    let j = nameStart + m[0].length;
    const attrs: [string, string][] = [];
    let selfClosing = false;
    let ended = false;
    while (j < n) {
      const c = src[j];
      if (c === ">") {
        j++;
        ended = true;
        break;
      }
      if (c === "/" || c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f") {
        if (c === "/" && src[j + 1] === ">") selfClosing = true;
        j++;
        continue;
      }
      // attribute name
      const aStart = j;
      while (j < n && !/[\s"'>/=]/.test(src[j])) j++;
      if (j === aStart) {
        j++; // a stray quote or "="
        continue;
      }
      const aName = src.slice(aStart, j).toLowerCase();
      while (j < n && /\s/.test(src[j])) j++;
      let value = "";
      if (src[j] === "=") {
        j++;
        while (j < n && /\s/.test(src[j])) j++;
        const q = src[j];
        if (q === '"' || q === "'") {
          const end = src.indexOf(q, j + 1);
          if (end === -1) {
            j = n; // never closed: the tag runs off the end of the text
            break;
          }
          value = src.slice(j + 1, end);
          j = end + 1;
        } else {
          const vStart = j;
          while (j < n && !/[\s>]/.test(src[j])) j++;
          value = src.slice(vStart, j);
        }
      }
      if (attrs.length < MAX_ATTRS) attrs.push([aName, value]);
    }
    if (!ended) {
      i = n; // an unfinished tag at the very end is dropped, as a browser does
      break;
    }
    i = j;
    flush();
    if (closing) {
      out.push({ t: "close", name });
      continue;
    }
    out.push({ t: "open", name, attrs, selfClosing });
    if (RAW_TEXT.has(name) && !selfClosing) {
      // everything up to the matching closing tag is plain text and is not read as tags
      if (name === "plaintext") {
        i = n;
      } else {
        const re = new RegExp(`</${name}[\\s/>]`, "ig");
        re.lastIndex = i;
        const found = re.exec(src);
        i = found ? found.index : n;
      }
    }
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// Checking one attribute or style value
// ---------------------------------------------------------------------------------------------

type Why = "script" | "style" | "active" | "handler" | "link" | "css";

/** A link or picture address. Returns "" when it is not safe. `data:` pictures only for images. */
function safeUrl(raw: string, kind: "link" | "image"): string {
  const v = decodeEntities(raw).trim();
  if (!v || v.length > MAX_PAGE_HTML) return "";
  const probe = v.replace(/[\u0000- \u007f-\u009f]/g, "").toLowerCase();
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(probe)?.[1];
  if (!scheme) {
    // no scheme: a path on the same site, "#section" or "?query". A backslash is read as "/" by browsers, so "\\evil.com" is refused.
    return probe.includes("\\") ? "" : v;
  }
  if (scheme === "http" || scheme === "https") return v;
  if (kind === "link" && (scheme === "mailto" || scheme === "tel")) return v;
  if (kind === "image" && scheme === "data") return /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(v.replace(/\s+/g, "")) ? v.replace(/\s+/g, "") : "";
  return "";
}

const isColor = (v: string) => /^#[0-9a-f]{3,8}$/i.test(v) || /^(rgb|rgba|hsl|hsla)\(\s*[\d.\s,%/-]+\)$/i.test(v) || /^[a-z]{3,24}$/i.test(v);

/** The style="" text with only the allowed declarations. Sets `lost` when something was left out. */
function cleanStyle(raw: string, lost: { css: boolean }): string {
  const kept: string[] = [];
  for (const decl of decodeEntities(raw).split(";")) {
    if (!decl.trim()) continue;
    const idx = decl.indexOf(":");
    if (idx < 1) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).replace(/\s*!important\s*$/i, "").replace(/\s+/g, " ").trim();
    if (!STYLE_PROPS.has(prop) || !value || value.length > 200 || !VALUE_CHARS.test(value) || VALUE_BAD.test(value)) {
      if (CSS_WORTH_A_WARNING.test(prop) || /url\s*\(/i.test(value)) lost.css = true;
      continue;
    }
    if (prop === "display" && !DISPLAY_OK.test(value)) {
      lost.css = true;
      continue;
    }
    if (prop === "float" && !FLOAT_OK.test(value)) {
      lost.css = true;
      continue;
    }
    if (prop === "opacity" && !/^(0|1|0?\.\d{1,3})$/.test(value)) {
      lost.css = true;
      continue;
    }
    kept.push(`${prop}: ${value}`);
  }
  return kept.join("; ");
}

/** The attributes of one allowed tag, written out as ` name="value"` text. */
function cleanAttrs(tag: string, attrs: [string, string][], why: Set<Why>): string {
  const own = TAG_ATTRS[tag];
  const seen = new Set<string>();
  let out = "";
  let blankTarget = false;
  const lost = { css: false };
  for (const [name, rawValue] of attrs) {
    if (seen.has(name)) continue;
    seen.add(name);
    if (name.startsWith("on")) {
      why.add("handler");
      continue;
    }
    if (!GLOBAL_ATTRS.has(name) && !own?.has(name)) continue; // class, id, data-*... are not kept, and not worth a warning
    let value = decodeEntities(rawValue).trim();
    if (name === "style") {
      value = cleanStyle(rawValue, lost);
      if (!value) continue;
    } else if (name === "href") {
      value = safeUrl(rawValue, "link");
      if (!value) {
        why.add("link");
        continue;
      }
    } else if (name === "src") {
      value = safeUrl(rawValue, "image");
      if (!value) {
        why.add("link");
        continue;
      }
    } else if (name === "target") {
      if (value.toLowerCase() !== "_blank") continue;
      value = "_blank";
      blankTarget = true;
    } else if (name === "align") {
      if (!ALIGN.test(value)) continue;
      value = value.toLowerCase();
    } else if (name === "valign") {
      if (!VALIGN.test(value)) continue;
      value = value.toLowerCase();
    } else if (name === "dir") {
      if (!/^(ltr|rtl|auto)$/i.test(value)) continue;
      value = value.toLowerCase();
    } else if (name === "lang") {
      if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/.test(value)) continue;
    } else if (name === "color") {
      if (!isColor(value)) continue;
    } else if (name === "face") {
      if (!/^[\p{L}\p{N} ,'"-]{1,80}$/u.test(value)) continue;
    } else if (name === "size" && tag === "font") {
      if (!/^([1-7]|[+-][1-6])$/.test(value)) continue;
    } else if (name === "width" || name === "height" || name === "size" || name === "border" || name === "cellpadding" || name === "cellspacing") {
      if (!DIMENSION.test(value)) continue;
    } else if (name === "colspan" || name === "rowspan" || name === "span" || name === "start" || name === "value") {
      if (!SMALL_INT.test(value) && !(name === "start" && /^-?\d{1,4}$/.test(value)) && !(name === "value" && /^-?\d{1,4}$/.test(value))) continue;
    } else if (name === "type") {
      if (!/^(1|a|A|i|I|disc|circle|square)$/.test(value)) continue;
    } else if (name === "reversed" || name === "open") {
      value = name;
    } else if (name === "scope") {
      if (!/^(row|col|rowgroup|colgroup)$/.test(value)) continue;
    } else if (name === "datetime") {
      if (!/^[\d\-T:.+Z ]{4,40}$/.test(value)) continue;
    } else if (name === "cite") {
      value = safeUrl(rawValue, "link");
      if (!value) continue;
    } else if (name === "title" || name === "alt") {
      value = value.slice(0, 300);
    }
    out += ` ${name}="${escapeAttr(value)}"`;
  }
  if (tag === "img" && !seen.has("alt")) out += ' alt=""';
  if (tag === "a" && blankTarget) out += ' rel="noopener noreferrer"';
  if (lost.css) why.add("css");
  return out;
}

const MESSAGES: Record<Why, string> = {
  script: "Scripts were removed. The website does not run code from event pages.",
  style: "<style> blocks were removed. Style the text with the editor's buttons (or a style=\"…\" attribute) instead.",
  active: "Frames, videos, forms, buttons and other embedded content were removed.",
  handler: "Event attributes such as onclick were removed.",
  link: "A link or picture with an address that is not allowed was removed (only http, https, mailto, tel and small embedded pictures are).",
  css: "Some styling that is not allowed was left out (for example position, background pictures or hidden text).",
};
const ORDER: Why[] = ["script", "style", "active", "handler", "link", "css"];

// ---------------------------------------------------------------------------------------------
// The cleaner
// ---------------------------------------------------------------------------------------------

const MAX_DEPTH = 80;

/**
 * Cleans the HTML of an event page. Cleaning cleaned text again changes nothing, so it is safe to run it at every step
 * (typing, saving, reading, showing).
 */
export function sanitizeEventHtml(input: string): CleanedHtml {
  if (!input) return { html: "", removed: [] };
  const tokens = tokenize(input.replace(/\u0000/g, ""));
  const why = new Set<Why>();
  const out: string[] = [];
  const stack: string[] = [];
  let skip: { name: string; depth: number } | null = null;

  for (const tok of tokens) {
    if (skip) {
      if (tok.t === "open" && tok.name === skip.name && !tok.selfClosing && !VOID_TAGS.has(tok.name)) skip.depth++;
      else if (tok.t === "close" && tok.name === skip.name && --skip.depth === 0) skip = null;
      continue;
    }
    if (tok.t === "text") {
      out.push(escapeText(decodeEntities(tok.v)));
      continue;
    }
    if (tok.t === "open") {
      const { name } = tok;
      const reason = DROPPED[name];
      if (reason) {
        if (reason !== "quiet") why.add(reason);
        // <svg/> and <math/> close themselves; every other tag in the list waits for its closing tag
        const closesItself = tok.selfClosing && (name === "svg" || name === "math");
        if (!DROPPED_VOID.has(name) && !closesItself) skip = { name, depth: 1 };
        continue;
      }
      if (!ALLOWED_TAGS.has(name)) {
        if (name === "form" || name === "fieldset" || name === "label") why.add("active");
        continue; // unknown or structural tag: the tag goes, its text stays
      }
      if (name === "br" || name === "hr" || name === "img" || name === "col" || name === "wbr") {
        out.push(`<${name}${cleanAttrs(name, tok.attrs, why)}>`);
        continue;
      }
      if (stack.length >= MAX_DEPTH) continue;
      out.push(`<${name}${cleanAttrs(name, tok.attrs, why)}>`);
      stack.push(name);
      continue;
    }
    // closing tag
    const { name } = tok;
    if (name === "br") {
      out.push("<br>");
      continue;
    }
    if (!ALLOWED_TAGS.has(name) || VOID_TAGS.has(name)) continue;
    const at = stack.lastIndexOf(name);
    if (at === -1) continue;
    while (stack.length > at) out.push(`</${stack.pop()}>`);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);

  const html = out.join("");
  return { html, removed: ORDER.filter((w) => why.has(w)).map((w) => MESSAGES[w]) };
}

/** True when the page has something to show: some text, a picture, a table or a line. */
export function hasPageContent(html: string): boolean {
  if (!html) return false;
  if (/<(img|hr|table)\b/i.test(html)) return true;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;| /g, " ").trim().length > 0;
}

/** The text of a page without its tags (for a short excerpt or a length check). */
export function pageText(html: string): string {
  return decodeEntities(html.replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr)\b[^>]*>/gi, " ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}
