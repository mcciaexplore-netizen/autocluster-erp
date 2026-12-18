/**
 * The script the Auto Cluster website (or any website) adds to show the ERP's events as the same grid of cards, with the month
 * tabs and filters, on its own Events page:
 *
 *   <div data-acdri-events></div>
 *   <script src="https://<the ERP>/api/public/events-widget" defer></script>
 *
 * It reads the public feed (/api/public/events) from the address it was loaded from, and draws inside a shadow box, so the
 * website's own styles cannot change it and it cannot change the website's. Everything from the feed is put on the page as
 * plain text (never as HTML). Served by app/api/public/events-widget/route.ts.
 * (Written without backticks or "${" so it can sit in this template string as it is.)
 */
export const WIDGET_JS = String.raw`/* Auto Cluster events grid. Reads <this server>/api/public/events. */
(function () {
  "use strict";
  var script = document.currentScript;
  var origin = "";
  try { origin = new URL(script && script.src ? script.src : location.href).origin; } catch (e) { return; }
  var host = document.querySelector("[data-acdri-events]") || document.getElementById("acdri-events");
  if (!host) { host = document.createElement("div"); if (script && script.parentNode) script.parentNode.insertBefore(host, script.nextSibling); else document.body.appendChild(host); }
  var feedBase = host.getAttribute("data-feed") || origin + "/api/public/events";
  var detailBase = host.getAttribute("data-detail-base") || origin + "/website/events/";
  var sameTab = host.getAttribute("data-same-tab") === "true";
  var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;

  var CSS = [
    ":host{display:block;font-family:inherit;color:#3a3b42}",
    "*{box-sizing:border-box}",
    ".w{max-width:1280px;margin:0 auto;padding:8px 0}",
    ".months{display:flex;gap:28px;overflow-x:auto;white-space:nowrap;background:#F1F8FC;border-radius:16px;padding:16px 24px;margin-bottom:24px;font-weight:600;font-size:16px}",
    ".months button{all:unset;cursor:pointer;color:#00567A;border-bottom:2px solid transparent;padding-bottom:4px}",
    ".months button:hover{color:#393185}.months button[aria-pressed=true]{color:#393185;border-bottom-color:#393185}",
    ".cols{display:grid;gap:32px;grid-template-columns:17rem minmax(0,1fr)}",
    "@media(max-width:900px){.cols{grid-template-columns:1fr}}",
    ".side{display:flex;flex-direction:column;gap:20px}",
    ".box{background:#F1F8FC;border-radius:16px;padding:20px}",
    ".box h3{margin:0 0 14px;font-size:18px;letter-spacing:.04em;text-transform:uppercase;color:#00567A;font-weight:700}",
    ".box ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}",
    ".box button{all:unset;cursor:pointer;display:flex;align-items:center;gap:12px;color:#00567A;font-size:16px}",
    ".box button:hover span.t{text-decoration:underline}",
    ".chk{width:16px;height:16px;border:1px solid #94a3b8;border-radius:3px;background:#fff;display:grid;place-items:center;flex:none;font-size:11px;line-height:1;color:#fff}",
    "button[aria-pressed=true] .chk{background:#393185;border-color:#393185}",
    "button[aria-pressed=true] span.t{font-weight:700}",
    ".head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px}",
    "h2.title{margin:0;font-size:36px;letter-spacing:.04em;text-transform:uppercase;font-weight:700;padding-bottom:8px;border-bottom:4px solid #393185;background:linear-gradient(#393185,#0090CC);-webkit-background-clip:text;background-clip:text;color:transparent}",
    ".when{display:flex;gap:8px;padding-bottom:8px}",
    ".when button{all:unset;cursor:pointer;border:1px solid #cbd5e1;border-radius:999px;padding:6px 16px;font-size:14px;font-weight:500;color:#00567A;background:#fff}",
    ".when button[aria-pressed=true]{background:#393185;border-color:#393185;color:#fff}",
    ".grid{list-style:none;margin:32px 0 0;padding:0;display:grid;gap:24px;grid-template-columns:repeat(3,minmax(0,1fr))}",
    "@media(max-width:1100px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}",
    "@media(max-width:640px){.grid{grid-template-columns:1fr}}",
    "a.card{display:flex;flex-direction:column;height:100%;overflow:hidden;border-radius:12px;border:1px solid #e5e7eb;background:#fff;box-shadow:0 4px 18px rgba(0,86,122,.14);text-decoration:none;color:inherit;transition:box-shadow .15s}",
    "a.card:hover{box-shadow:0 6px 24px rgba(0,86,122,.24)}",
    ".pic{position:relative;aspect-ratio:16/9;background:linear-gradient(135deg,#F1F8FC,#fff,#d6ecf7);overflow:hidden}",
    ".pic img{width:100%;height:100%;object-fit:cover;display:block}",
    ".pic .ph{height:100%;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 24px;color:rgba(0,86,122,.7);font-weight:600}",
    ".pic .badge{position:absolute;top:12px;left:12px;border-radius:999px;color:#fff;font-size:12px;font-weight:700;padding:4px 12px}",
    ".cancelled img{opacity:.6;filter:grayscale(1)}.cancelled h3.name{text-decoration:line-through}",
    ".body{display:flex;flex-direction:column;gap:12px;padding:16px;flex:1}",
    "h3.name{margin:0;font-size:20px;line-height:1.3;font-weight:600;color:#00567A;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}",
    ".tag{align-self:flex-start;max-width:100%;background:#393185;color:#fff;border-radius:999px;padding:8px 16px;font-size:14px;font-weight:600;box-shadow:0 4px 10px rgba(0,0,0,.18);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".when1{margin-top:auto;padding-top:8px;color:#475569}.when1 .d{font-size:16px;font-weight:600}.when1 .tm{font-size:14px;font-weight:600;color:#64748b;min-height:20px}",
    ".foot{display:flex;align-items:center;justify-content:space-between;gap:12px;color:#334155}",
    ".place{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:600;min-width:0}.place span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".pin{width:12px;height:12px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#00A0E3;flex:none}",
    ".price{font-size:16px;font-weight:700;flex:none}.price.free{color:#0077b6}",
    ".empty{margin-top:32px;border:1px dashed #cbd5e1;border-radius:16px;padding:56px 24px;text-align:center;color:#64748b}"
  ].join("\n");

  var state = { when: "upcoming", month: "", tag: "", place: "", free: false, loaded: {}, error: false };
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var monthKey = function (e) { return String(e.startDate || "").slice(0, 7); };
  var monthName = function (k) { return /^\d{4}-\d{2}$/.test(k) ? MONTHS[+k.slice(5, 7) - 1] + " " + k.slice(0, 4) : ""; };

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function pressed(btn, on) { btn.setAttribute("aria-pressed", on ? "true" : "false"); return btn; }
  function pick(btn, fn) { btn.type = "button"; btn.addEventListener("click", function () { fn(); render(); }); return btn; }
  function safeUrl(u) { return typeof u === "string" && /^https?:\/\//i.test(u) ? u : ""; }

  function load(which) {
    if (state.loaded[which]) return Promise.resolve();
    return fetch(feedBase + (feedBase.indexOf("?") < 0 ? "?" : "&") + "when=" + which + "&limit=300")
      .then(function (r) { if (!r.ok) throw new Error("feed " + r.status); return r.json(); })
      .then(function (j) { state.loaded[which] = j.events || []; });
  }

  function card(e) {
    var cancelled = e.status === "cancelled";
    var a = el("a", "card" + (cancelled ? " cancelled" : ""));
    a.href = detailBase + encodeURIComponent(e.slug);
    if (!sameTab) { a.target = "_blank"; a.rel = "noopener"; }
    var pic = el("div", "pic");
    var src = safeUrl(e.posterUrl);
    if (src) { var img = el("img"); img.src = src; img.alt = ""; img.loading = "lazy"; pic.appendChild(img); }
    else pic.appendChild(el("div", "ph", e.category || "Event"));
    if (cancelled) { var b = el("span", "badge", "Cancelled"); b.style.background = "#dc2626"; pic.appendChild(b); }
    else if (e.timing === "today") { var b2 = el("span", "badge", "Happening now"); b2.style.background = "#059669"; pic.appendChild(b2); }
    a.appendChild(pic);
    var body = el("div", "body");
    body.appendChild(el("h3", "name", e.title));
    if (e.category) body.appendChild(el("span", "tag", "★ " + e.category));
    var w = el("div", "when1"); w.appendChild(el("div", "d", e.cardDate || "")); w.appendChild(el("div", "tm", e.cardTime || "")); body.appendChild(w);
    var foot = el("div", "foot"); var place = el("div", "place");
    if (e.cardPlace) { place.appendChild(el("i", "pin")); place.appendChild(el("span", "", e.cardPlace)); }
    foot.appendChild(place);
    if (e.priceLabel) foot.appendChild(el("div", "price" + (e.price === 0 ? " free" : ""), e.priceLabel));
    body.appendChild(foot); a.appendChild(body);
    return a;
  }

  function checkItem(label, on, fn) {
    var li = el("li"); var b = pick(pressed(el("button"), on), fn);
    b.appendChild(el("span", "chk", on ? "✓" : "")); b.appendChild(el("span", "t", label)); li.appendChild(b); return li;
  }

  function render() {
    var all = state.loaded[state.when] || [];
    var months = []; all.forEach(function (e) { var k = monthKey(e); if (k && months.indexOf(k) < 0) months.push(k); });
    months.sort(); if (state.when === "past") months.reverse();
    var tags = []; all.forEach(function (e) { if (e.category && tags.indexOf(e.category) < 0) tags.push(e.category); }); tags.sort();
    var places = []; all.forEach(function (e) { if (e.venue && places.indexOf(e.venue) < 0) places.push(e.venue); }); places.sort();
    var shown = all.filter(function (e) {
      return (!state.month || monthKey(e) === state.month) && (!state.tag || (e.category || "").toLowerCase() === state.tag.toLowerCase()) &&
        (!state.place || (e.venue || "").toLowerCase() === state.place.toLowerCase()) && (!state.free || e.price === 0);
    });
    var wrap = el("div", "w");
    var mb = el("nav", "months"); mb.setAttribute("aria-label", "Months");
    mb.appendChild(pick(pressed(el("button", "", "All months"), !state.month), function () { state.month = ""; }));
    months.forEach(function (k) { mb.appendChild(pick(pressed(el("button", "", monthName(k)), state.month === k), function () { state.month = k; })); });
    wrap.appendChild(mb);
    var cols = el("div", "cols"); var side = el("aside", "side");
    var b1 = el("section", "box"); b1.appendChild(el("h3", "", "Filter by"));
    var ul1 = el("ul"); ul1.appendChild(checkItem("All halls", !state.place, function () { state.place = ""; }));
    places.forEach(function (p) { ul1.appendChild(checkItem(p, state.place.toLowerCase() === p.toLowerCase(), function () { state.place = p; })); });
    var hl = el("p", "", "Hall location"); hl.style.cssText = "margin:0 0 10px;font-weight:600;color:#00567A;font-size:14px"; b1.appendChild(hl); b1.appendChild(ul1); side.appendChild(b1);
    var b2 = el("section", "box"); b2.appendChild(el("h3", "", "Program tags"));
    var ul2 = el("ul"); ul2.appendChild(checkItem("All Programs", !state.tag && !state.free, function () { state.tag = ""; state.free = false; }));
    ul2.appendChild(checkItem("Free", state.free, function () { state.free = !state.free; }));
    tags.forEach(function (t) { ul2.appendChild(checkItem(t, state.tag.toLowerCase() === t.toLowerCase(), function () { state.tag = t; })); });
    b2.appendChild(ul2); side.appendChild(b2); cols.appendChild(side);
    var main = el("section"); var head = el("div", "head"); head.appendChild(el("h2", "title", "Events"));
    var wh = el("div", "when");
    wh.appendChild(pick(pressed(el("button", "", "Upcoming"), state.when === "upcoming"), function () { state.when = "upcoming"; state.month = ""; }));
    wh.appendChild(pick(pressed(el("button", "", "Past events"), state.when === "past"), function () { state.when = "past"; state.month = ""; }));
    head.appendChild(wh); main.appendChild(head);
    if (shown.length) { var grid = el("ul", "grid"); shown.forEach(function (e) { var li = el("li"); li.appendChild(card(e)); grid.appendChild(li); }); main.appendChild(grid); }
    else main.appendChild(el("p", "empty", all.length ? "No events match these filters." : state.when === "upcoming" ? "No upcoming events right now. Please check back soon." : "No past events to show."));
    cols.appendChild(main); wrap.appendChild(cols);
    draw(wrap);
  }

  function draw(node) {
    while (root.firstChild) root.removeChild(root.firstChild);
    var st = document.createElement("style"); st.textContent = CSS; root.appendChild(st); root.appendChild(node);
  }

  // The move between "Upcoming" and "Past events" needs the other list first.
  var origRender = render;
  render = function () {
    if (state.loaded[state.when]) return origRender();
    load(state.when).then(origRender, function () { state.error = true; draw(el("p", "empty", "The events could not be loaded right now. Please try again in a moment.")); });
  };
  draw(el("p", "empty", "Loading events…"));
  render();
})();
`;
