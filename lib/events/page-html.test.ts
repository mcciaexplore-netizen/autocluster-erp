import { describe, expect, it } from "vitest";
import { hasPageContent, MAX_PAGE_HTML, pageText, sanitizeEventHtml } from "./page-html";

const clean = (s: string) => sanitizeEventHtml(s).html;

describe("sanitizeEventHtml: what an event page keeps", () => {
  it("keeps the formatting an editor produces (the look of the MCCIA event page)", () => {
    const src =
      '<p style="text-align: center;"><b>Mahratta Chamber</b><br><i>Present</i></p>' +
      '<h2 style="color: rgb(0, 166, 81); text-align: center;">Toyota Production System (TPS)</h2>' +
      '<p>4<sup>th</sup> Module</p><p><span style="background-color: #ffff00; font-size: 20px;">11.00 am to 5.00 pm</span></p>' +
      '<hr style="border: 0; border-top: 1px dashed #666;"><ul><li>One</li><li>Two</li></ul>';
    const out = sanitizeEventHtml(src);
    expect(out.removed).toEqual([]);
    expect(out.html).toContain('<p style="text-align: center">');
    expect(out.html).toContain('<h2 style="color: rgb(0, 166, 81); text-align: center">');
    expect(out.html).toContain("<sup>th</sup>");
    expect(out.html).toContain('style="background-color: #ffff00; font-size: 20px"');
    expect(out.html).toContain('<hr style="border: 0; border-top: 1px dashed #666">');
    expect(out.html).toContain("<ul><li>One</li><li>Two</li></ul>");
  });

  it("keeps tables, links, pictures and the old <font> tag", () => {
    const out = clean(
      '<table border="1" width="100%"><tr><td colspan="2" style="padding: 6px">A</td></tr></table>' +
        '<a href="https://example.com/x?a=1&b=2" target="_blank">go</a> <a href="mailto:a@b.co">mail</a> <a href="/events">in</a>' +
        '<img src="https://example.com/p.png" alt="Poster" width="300"><font color="#ff0000" face="Arial" size="4">red</font>',
    );
    expect(out).toContain('<table border="1" width="100%"><tr><td colspan="2" style="padding: 6px">A</td></tr></table>');
    expect(out).toContain('<a href="https://example.com/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">go</a>');
    expect(out).toContain('<a href="mailto:a@b.co">mail</a>');
    expect(out).toContain('<a href="/events">in</a>');
    expect(out).toContain('<img src="https://example.com/p.png" alt="Poster" width="300">');
    expect(out).toContain('<font color="#ff0000" face="Arial" size="4">red</font>');
  });

  it("keeps small embedded pictures but not other data: addresses", () => {
    expect(clean('<img src="data:image/png;base64,iVBORw0KGgo=" alt="x">')).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(clean('<img src="data:image/svg+xml;base64,PHN2Zz4=">')).not.toContain("data:");
    expect(clean('<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>')).toBe("<a>x</a>");
  });

  it("keeps words in other languages and special characters, escaped", () => {
    expect(clean("<p>कार्यक्रम &amp; 5 &lt; 6 &copy; AT&T</p>")).toBe("<p>कार्यक्रम &amp; 5 &lt; 6 © AT&amp;T</p>");
    expect(clean("a&nbsp;b")).toBe("a&nbsp;b");
  });
});

describe("sanitizeEventHtml: what it takes out", () => {
  it("removes scripts and says so", () => {
    const r = sanitizeEventHtml('<p>Hi</p><script>alert(1)</script><p>there</p>');
    expect(r.html).toBe("<p>Hi</p><p>there</p>");
    expect(r.removed.join(" ")).toMatch(/Scripts were removed/);
  });

  it("removes event handlers, in any case and quoting", () => {
    expect(clean('<img src="https://e.com/a.png" onerror="alert(1)" alt="">')).toBe('<img src="https://e.com/a.png" alt="">');
    expect(clean("<p onclick=alert(1) ONMOUSEOVER='x'>t</p>")).toBe("<p>t</p>");
    expect(clean('<img src=x onerror=alert(1)//>')).not.toMatch(/onerror/i);
    expect(sanitizeEventHtml("<b onclick=1>t</b>").removed.join(" ")).toMatch(/onclick/);
  });

  it("refuses javascript: and other unsafe addresses, however they are disguised", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "java&#09;script:alert(1)",
      "&#106;avascript:alert(1)",
      "&#x6A;avascript:alert(1)",
      "\u0001javascript:alert(1)",
      "vbscript:msgbox(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///c:/windows/win.ini",
    ]) {
      const out = clean(`<a href="${bad}">x</a>`);
      expect(out, bad).toBe("<a>x</a>");
    }
    expect(clean('<a href="\\\\evil.example/x">x</a>')).toBe("<a>x</a>");
    // harmless look-alikes stay harmless: no scheme, so it is a relative address
    expect(clean('<a href="java&Tab;script:alert(1)">x</a>')).not.toMatch(/href="javascript:/i);
  });

  it("removes frames, forms, buttons, svg and the rest of the active content", () => {
    const src =
      '<iframe src="https://evil.example"></iframe><object data="x"></object><embed src="x"><svg onload="alert(1)"><circle/></svg><math><mtext></mtext></math>' +
      '<form action="https://evil.example"><input name="a"><button>Go</button><textarea>t</textarea><select><option>1</option></select></form><video src="x"></video><p>kept</p>';
    const r = sanitizeEventHtml(src);
    expect(r.html).toBe("<p>kept</p>");
    expect(r.removed.join(" ")).toMatch(/Frames, videos, forms/);
  });

  it("removes <style> blocks and unsafe CSS but keeps safe declarations", () => {
    const r = sanitizeEventHtml('<style>body{display:none}</style><p style="color: red; position: fixed; top: 0; background: url(https://e.com/x.png); width: expression(alert(1)); font-size: 18px">t</p>');
    expect(r.html).toBe('<p style="color: red; font-size: 18px">t</p>');
    expect(r.removed.join(" ")).toMatch(/style> blocks/);
    expect(r.removed.join(" ")).toMatch(/styling that is not allowed/);
  });

  it("does not let CSS escapes, comments or variables through", () => {
    expect(clean('<p style="color: \\72 ed; background: ur\\6c(x)">t</p>')).toBe("<p>t</p>");
    expect(clean('<p style="color: red/**/; width: var(--x)">t</p>')).toBe("<p>t</p>");
    expect(clean('<p style="display: none; float: left">t</p>')).toBe('<p style="float: left">t</p>');
  });

  it("does not warn about the wrapper a paste from Word or a browser brings along", () => {
    const paste =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><title>x</title><style>p.MsoNormal{mso-style-name:x}</style></head>' +
      '<body lang="EN-IN"><!--StartFragment--><p class="MsoNormal" style="mso-margin-top-alt:auto;margin:0cm"><span style="font-family:Calibri;mso-fareast-language:EN-US">Hello<o:p></o:p></span></p><!--EndFragment--></body></html>';
    const r = sanitizeEventHtml(paste);
    expect(r.html).toBe('<p style="margin: 0cm"><span style="font-family: Calibri">Hello</span></p>');
    expect(r.removed).toEqual([]);
  });

  it("drops class, id and data- attributes without a warning", () => {
    const r = sanitizeEventHtml('<div class="x" id="y" data-a="1" contenteditable="true" tabindex="0">t</div>');
    expect(r.html).toBe("<div>t</div>");
    expect(r.removed).toEqual([]);
  });
});

describe("sanitizeEventHtml: broken and hostile markup", () => {
  it("closes what was left open and ignores stray closing tags", () => {
    expect(clean("<div><p>one<b>two")).toBe("<div><p>one<b>two</b></p></div>");
    expect(clean("</div></p>text</b>")).toBe("text");
    expect(clean("<b><i>x</b>y</i>")).toBe("<b><i>x</i></b>y");
  });

  it("treats an unfinished tag or comment at the end as nothing", () => {
    expect(clean('<p>ok</p><a href="https://e.com')).toBe("<p>ok</p>");
    expect(clean("<p>ok</p><!-- never closed <script>alert(1)</script>")).toBe("<p>ok</p>");
    expect(clean("<p>ok</p><script>alert(1)")).toBe("<p>ok</p>");
  });

  it("handles a lone < and entities that look like tags", () => {
    expect(clean("1 < 2 and 3 > 2")).toBe("1 &lt; 2 and 3 &gt; 2");
    expect(clean("&lt;script&gt;alert(1)&lt;/script&gt;")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("is not fooled by tricks that depend on how a browser reads raw text", () => {
    // the markup inside <noscript>/<title>/<textarea>/<xmp> is plain text to the browser, so it must not come out as tags
    for (const wrap of ["noscript", "title", "textarea", "xmp", "style", "iframe", "noembed"]) {
      const out = clean(`<${wrap}><p title="</${wrap}><img src=x onerror=alert(1)>">hidden</p></${wrap}><p>shown</p>`);
      // whichever way the text is split, nothing that can run survives, and the page after it is intact
      expect(out, wrap).not.toMatch(/onerror|<script|javascript:/i);
      expect(out, wrap).toContain("<p>shown</p>");
    }
    expect(clean('<svg><style><img src=x onerror=alert(1)></style></svg><p>ok</p>')).toBe("<p>ok</p>");
    expect(clean('<math><mi><style><img src=x onerror=alert(1)></style></mi></math><p>ok</p>')).toBe("<p>ok</p>");
  });

  it("skips nested dropped tags of the same name as a whole", () => {
    expect(clean("<svg><svg></svg><script>x</script></svg><p>after</p>")).toBe("<p>after</p>");
    expect(clean("<select><option>a</option><select></select></select>kept")).toBe("kept");
  });

  it("copes with a very long, deeply nested page", () => {
    const deep = "<div>".repeat(5000) + "x";
    const out = clean(deep);
    expect(out.startsWith("<div>")).toBe(true);
    expect((out.match(/<div>/g) ?? []).length).toBe((out.match(/<\/div>/g) ?? []).length);
    expect(clean("<p>a</p>".repeat(20_000)).length).toBe(8 * 20_000);
  });

  it("gives nothing for nothing", () => {
    expect(sanitizeEventHtml("")).toEqual({ html: "", removed: [] });
    expect(clean("\u0000<p>a\u0000</p>")).toBe("<p>a</p>");
  });
});

describe("sanitizeEventHtml: cleaning twice changes nothing", () => {
  const samples = [
    '<p style="text-align:center">A &amp; B &nbsp; <b>bold</b></p>',
    '<a href="https://e.com/?a=1&b=2" target="_blank">x</a><img src="https://e.com/a.png">',
    '<table><tr><td>1<td>2</table>',
    "<div><p>unclosed<ul><li>a<li>b</ul>",
    '<p style="color:red;position:fixed" onclick="x">t</p><script>1</script>',
    "&lt;b&gt; &#65; &#x42; &unknown; &amp;amp;",
    '<font color=red face="Times New Roman" size=5>t</font>',
    '<ol start="3" type="a"><li value="7">x</li></ol>',
  ];
  for (const s of samples) {
    it(s.slice(0, 50), () => {
      const once = clean(s);
      expect(clean(once)).toBe(once);
    });
  }
});

describe("page helpers", () => {
  it("knows when a page has something to show", () => {
    expect(hasPageContent("")).toBe(false);
    expect(hasPageContent("<p><br></p>")).toBe(false);
    expect(hasPageContent("<p>&nbsp;</p>")).toBe(false);
    expect(hasPageContent("<p>Hi</p>")).toBe(true);
    expect(hasPageContent('<p><img src="https://e.com/a.png" alt=""></p>')).toBe(true);
    expect(hasPageContent("<hr>")).toBe(true);
  });

  it("reads the plain text of a page", () => {
    expect(pageText("<h1>Title</h1><p>One<br>two &amp; three</p>")).toBe("Title One two & three");
  });

  it("has a sensible size limit", () => {
    expect(MAX_PAGE_HTML).toBeGreaterThanOrEqual(300_000);
  });
});
