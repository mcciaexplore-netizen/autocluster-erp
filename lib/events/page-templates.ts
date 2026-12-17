/**
 * Starting points for an event page ("templates"). Each one is built from the event's own details (name, dates, venue)
 * and plain styling, so the author only has to fill in the [bracketed] parts. They are ordinary HTML: choosing one puts
 * the code in the editor, where it can be changed like anything else. Everything the event supplies is escaped.
 */
import { escapeHtmlText as e } from "./page-html";

export interface TemplateEvent {
  title: string;
  /** e.g. "18 Dec 2026" */
  dateLabel: string;
  /** e.g. "11:00 am – 5:00 pm" ("" when no time was given) */
  timeLabel: string;
  /** e.g. "MCCIA Trade Tower, S.B. Road, Pune" ("" when none) */
  placeLabel: string;
  /** The organisation's name from Settings ("" when not set). */
  org: string;
}

export interface PageTemplate {
  id: string;
  name: string;
  description: string;
  build: (ev: TemplateEvent) => string;
}

const GREEN = "#00a651";
const BLUE = "#0b6cb5";
const PURPLE = "#7030a0";
const DASH = '<hr style="border: 0; border-top: 1px dashed #555555; margin: 18px 0">';

const orBracket = (v: string, hint: string) => (v ? e(v) : `[${hint}]`);

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: "programme",
    name: "Program page (like the MCCIA course pages)",
    description: "Centred heading, event name in colour, date, venue and a highlighted time, then who it is for and the background.",
    build: (ev) =>
      [
        `<p style="text-align: center; font-size: 20px; margin-bottom: 2px"><b>${orBracket(ev.org, "Organisation name")}</b></p>`,
        '<p style="text-align: center; margin-bottom: 2px"><i>Present</i></p>',
        '<p style="text-align: center; font-size: 18px"><b><i>[Module or program line, e.g. 4<sup>th</sup> Module of Certificate Course on Lean Management]</i></b></p>',
        `<h2 style="text-align: center; color: ${GREEN}; font-size: 30px; margin: 22px 0">${e(ev.title)}</h2>`,
        `<p style="text-align: center; font-size: 18px"><b>${orBracket(ev.dateLabel, "Date")}</b></p>`,
        `<p style="text-align: center; font-size: 18px; color: ${BLUE}"><b>${ev.placeLabel ? "at " + e(ev.placeLabel) : "[Venue]"}</b></p>`,
        `<p style="text-align: center; font-size: 18px"><span style="background-color: #ffff00; color: ${BLUE}"><b>${orBracket(ev.timeLabel, "Time, e.g. 11.00 am to 5.00 pm")}</b></span></p>`,
        DASH,
        '<p style="text-align: center; font-size: 18px"><b>Program is best suited for</b></p>',
        '<p style="text-align: center">[Managers, executives and engineers working in functions such as manufacturing, operations, quality, design and supply chain.]</p>',
        DASH,
        `<p style="font-size: 18px; color: ${PURPLE}"><b>Program background :</b></p>`,
        "<p>[Why this program is held and what it covers.]</p>",
        `<p style="font-size: 18px; color: ${PURPLE}"><b>What you will learn :</b></p>`,
        "<ul><li>[First takeaway]</li><li>[Second takeaway]</li><li>[Third takeaway]</li></ul>",
        `<p style="font-size: 18px; color: ${PURPLE}"><b>Fees and registration :</b></p>`,
        "<p>[Fees, last date to register and how to register.]</p>",
      ].join("\n"),
  },
  {
    id: "announcement",
    name: "Simple announcement",
    description: "A heading, a short introduction, a small table of when and where, and what to expect.",
    build: (ev) =>
      [
        `<h1>${e(ev.title)}</h1>`,
        "<p>[One or two sentences that tell visitors why this event is worth their time.]</p>",
        '<table style="width: 100%">',
        `<tr><th style="width: 30%">When</th><td>${orBracket(ev.dateLabel + (ev.timeLabel ? ", " + ev.timeLabel : ""), "Date and time")}</td></tr>`,
        `<tr><th>Where</th><td>${orBracket(ev.placeLabel, "Venue")}</td></tr>`,
        "<tr><th>Who should attend</th><td>[Who this is for]</td></tr>",
        "<tr><th>Fees</th><td>[Free, or the amount]</td></tr>",
        "</table>",
        "<h3>What to expect</h3>",
        "<ul><li>[Highlight one]</li><li>[Highlight two]</li><li>[Highlight three]</li></ul>",
        "<p><b>How to register:</b> [Use the Register button on this page, or write to an address or phone number.]</p>",
      ].join("\n"),
  },
  {
    id: "agenda",
    name: "Workshop with agenda",
    description: "An introduction, a timetable of sessions with speakers, and practical details.",
    build: (ev) =>
      [
        `<h1>${e(ev.title)}</h1>`,
        `<p><b>${orBracket(ev.dateLabel, "Date")}</b>${ev.timeLabel ? " · " + e(ev.timeLabel) : ""}${ev.placeLabel ? " · " + e(ev.placeLabel) : ""}</p>`,
        "<p>[A short introduction to the workshop and what people will take away.]</p>",
        "<h3>Agenda</h3>",
        '<table style="width: 100%">',
        "<tr><th style=\"width: 22%\">Time</th><th>Session</th><th style=\"width: 28%\">Speaker</th></tr>",
        "<tr><td>[10:00]</td><td>[Welcome and introductions]</td><td>[Name]</td></tr>",
        "<tr><td>[10:30]</td><td>[Session one]</td><td>[Name]</td></tr>",
        "<tr><td>[12:30]</td><td>[Lunch]</td><td></td></tr>",
        "<tr><td>[13:30]</td><td>[Session two]</td><td>[Name]</td></tr>",
        "<tr><td>[16:30]</td><td>[Questions and close]</td><td></td></tr>",
        "</table>",
        "<h3>Good to know</h3>",
        "<ul><li>[What to bring]</li><li>[Parking and travel]</li><li>[Contact for questions]</li></ul>",
      ].join("\n"),
  },
];

export const BLANK_TEMPLATE_ID = "blank";
