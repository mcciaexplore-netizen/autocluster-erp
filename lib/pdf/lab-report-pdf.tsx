import { Document, Image, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type { ComponentProps } from "react";
import { notCoveredLine } from "@/lib/documents/nabl";
import { checklistOf, PHOTOS_PER_PAGE, replacesText, supersededText } from "@/lib/lab/report";
import { annexureHeading, boldParts, coverLabel, dotDate, equipmentRows, PAGES_SUFFIX, signBlocks, testBoxGrid, type BoxCell, type CoverKey, type ReportFormat } from "@/lib/lab/report-format";
import type { ObsTable, ReportTest } from "@/lib/lab/types";
import type { ReportView, SignView } from "@/lib/lab/views";
import { breakLongWords } from "./break-long-words";
import { registerFonts } from "./quotation-pdf";

/**
 * The test report as a PDF, in ACDRI's two forms (Issue #52): the sample-wise report (a cover page and a results page with a boxed table for
 * each test) and the consolidated report (a first page with a checklist of annexures, then the annexures). Which one a department prints,
 * every header line, text, picture and label come from Settings > Lab work through the report's layout; nothing about the institute is
 * written in this file. The footer's "Page x of N" is drawn by the PDF library itself, so it always matches the real page count. Small
 * helpers live OUTSIDE the document component (issue #36).
 */
const LINE = "#404040";
const s = StyleSheet.create({
  // No lineHeight on the page: with one, the PDF library does not draw the footer's "Page x of N" (checked while building this).
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9, color: "#0F172A", paddingTop: 28, paddingBottom: 110, paddingHorizontal: 36 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  logoCol: { width: 86, alignItems: "center" },
  logo: { width: 56, height: 56, borderRadius: 28, objectFit: "contain" },
  iso: { fontSize: 6.5, fontWeight: 600, textAlign: "center", marginTop: 2 },
  orgCol: { flex: 1, alignItems: "center" },
  org: { fontSize: 15, fontWeight: 600, textAlign: "center", lineHeight: 1.2 },
  support: { fontSize: 8, textAlign: "center", marginTop: 2 },
  contact: { fontSize: 8, textAlign: "center", marginTop: 2, textDecoration: "underline" },
  rule: { borderBottomWidth: 1.2, borderBottomColor: LINE, marginTop: 6 },
  docNo: { fontSize: 8, textAlign: "right", marginTop: 2 },
  title: { fontSize: 14, fontWeight: 600, textAlign: "center", marginTop: 8, marginBottom: 8, letterSpacing: 0.6 },
  table: { borderWidth: 0.8, borderColor: LINE },
  trow: { flexDirection: "row", borderBottomWidth: 0.6, borderBottomColor: LINE },
  tlabel: { width: "38%", padding: 3.5, borderRightWidth: 0.6, borderRightColor: LINE, fontWeight: 500 },
  tvalue: { width: "62%", padding: 3.5 },
  between: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
  para: { fontSize: 7.5, marginTop: 6, textAlign: "justify" },
  notice: { borderWidth: 0.8, borderTopWidth: 0, borderColor: LINE, padding: 4 },
  noticeHead: { fontWeight: 600, fontSize: 8.5, textAlign: "center", marginTop: 3 },
  box: { borderWidth: 0.8, borderColor: LINE, marginTop: 10 },
  boxTitle: { fontWeight: 600, fontSize: 10.5, textAlign: "left", padding: 3, borderBottomWidth: 0.6, borderBottomColor: LINE, backgroundColor: "#F1F5F9" },
  brow: { flexDirection: "row", borderBottomWidth: 0.6, borderBottomColor: LINE },
  glabel: { width: "22%", padding: 3, borderRightWidth: 0.6, borderRightColor: LINE, fontWeight: 500 },
  gvalue: { width: "28%", padding: 3, borderRightWidth: 0.6, borderRightColor: LINE },
  th: { fontWeight: 600, padding: 3, fontSize: 7.5, borderRightWidth: 0.6, borderRightColor: LINE, backgroundColor: "#F1F5F9" },
  td: { padding: 3, fontSize: 8, borderRightWidth: 0.6, borderRightColor: LINE, minHeight: 16 },
  signs: { flexDirection: "row", justifyContent: "space-between", marginTop: 14 },
  sign: { width: "44%" },
  sign3: { width: "31%" },
  signImg: { height: 42, justifyContent: "flex-end" },
  end: { textAlign: "center", marginTop: 10 },
  foot: { position: "absolute", bottom: 22, left: 36, right: 36, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", borderTopWidth: 0.8, borderTopColor: LINE, paddingTop: 4 },
  seal: { width: 62, height: 62, objectFit: "contain" },
  footText: { flex: 1, alignItems: "flex-end" },
  footLine: { fontSize: 7, color: "#334155", textAlign: "right" },
  small: { fontSize: 7.5, color: "#475569" },
  h: { fontSize: 10.5, fontWeight: 600, marginTop: 9, marginBottom: 3 },
  photoRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  photo: { width: 250, marginBottom: 8 },
  area: { borderWidth: 0.8, borderColor: LINE, minHeight: 120, padding: 4 },
  note: { borderWidth: 0.6, borderColor: "#B45309", backgroundColor: "#FFFBEB", padding: 4, marginTop: 6, fontSize: 8 },
});

const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);

/** The width of an A4 page between its side paddings, and of a bordered table or box inside it (the border takes a little). */
const PAGE_W = 595.28 - 72;
const BOX_W = PAGE_W - 1.6;
/** The header's middle column: the page less the logo column and the empty column that balances it, and the two gaps between them. */
const ORG_W = PAGE_W - 86 * 2 - 20;
/**
 * A word wider than its cell is cut onto lines that fit it: react-pdf does not break a word with no space, so it would run on into the next
 * column (issue #68, as on the invoice). Every other word, space and line break is left as it was, so ordinary text prints exactly as before.
 */
const fit = (text: string, size: number, width: number) => breakLongWords(text, size, Math.max(12, width - 0.5));

/** "Not issued" across every page of a version that has not been issued: a draft, a report in review, an amendment being prepared (not the issued report). */
function Watermark({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <View fixed style={{ position: "absolute", top: 330, left: 0, right: 0, alignItems: "center", transform: "rotate(-30deg)" }}>
      <Text style={{ fontSize: 80, fontWeight: 600, color: "#DC2626", opacity: 0.15 }}>Not issued</Text>
    </View>
  );
}

// ---- Pieces both forms use ---------------------------------------------------------------------------------------------------

export interface ReportImages {
  logo: string | null;
  seal: string | null;
  nabl?: string | null;
}

function Header({ r, images }: { r: ReportView; images: ReportImages }) {
  const l = r.layout;
  const c = r.control;
  const detail = [c.issueNo ? `Issue No. ${c.issueNo}` : "", c.issueDate ? `Issue Date ${dotDate(c.issueDate)}` : "", c.amendNo ? `Amend No. ${c.amendNo}` : "", c.amendDate ? `Amend Date ${dotDate(c.amendDate)}` : "", r.amendNo > 0 ? `Amendment ${r.amendNo}` : ""].filter(Boolean).join("   ");
  return (
    <View>
      <View style={s.headRow}>
        <View style={s.logoCol}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
          {images.logo ? <Image src={images.logo} style={s.logo} /> : null}
          {l.isoLine ? <Text style={s.iso}>{fit(l.isoLine, 6.5, 84)}</Text> : null}
        </View>
        <View style={s.orgCol}>
          {l.orgName ? <Text style={s.org}>{fit(l.orgName, 15, ORG_W - 6)}</Text> : null}
          {l.supportLine ? <Text style={s.support}>{fit(l.supportLine, 8, ORG_W)}</Text> : null}
          {l.website || l.email ? <Text style={s.contact}>{fit([l.website ? `Web Site: ${l.website}` : "", l.email ? `Email: ${l.email}` : ""].filter(Boolean).join("   "), 8, ORG_W)}</Text> : null}
        </View>
        <View style={s.logoCol}>
          {/* The NABL mark: only on a report whose tests are all on the lab's scope. */}
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
          {r.nabl?.covered && images.nabl ? <Image src={images.nabl} style={{ width: 56, height: 56, objectFit: "contain" }} /> : null}
          {r.nabl?.covered && images.nabl ? <Text style={s.iso}>{fit(r.nabl.certificateNos.join(", "), 6.5, 84)}</Text> : null}
        </View>
      </View>
      <View style={s.rule} />
      {c.formNo || detail ? <Text style={s.docNo}>{fit([c.formNo ? `Document No. ${c.formNo}` : "", detail].filter(Boolean).join("      "), 8, PAGE_W)}</Text> : null}
      {r.nabl && !r.nabl.covered ? <Text style={[s.docNo, { fontWeight: 600 }]}>{fit(notCoveredLine(r.nabl), 8, PAGE_W - 6)}</Text> : null}
      {r.replaces ? <Text style={[s.docNo, { fontWeight: 600 }]}>{fit(replacesText(r.number, r.replaces, dotDate), 8, PAGE_W - 6)}</Text> : null}
      {r.supersededOn ? <Text style={[s.docNo, { fontWeight: 600, color: "#b91c1c" }]}>{fit(`SUPERSEDED. ${supersededText(r.supersededOn, dotDate)}`, 8, PAGE_W - 6)}</Text> : null}
    </View>
  );
}

/** The foot of every page: the seal (when the form has one), "Page x of N", the CIN, the registered office and the phone lines, right-aligned. */
function Foot({ r, images, withSeal }: { r: ReportView; images: ReportImages; withSeal: boolean }) {
  const l = r.layout;
  return (
    <View style={s.foot} fixed>
      <View style={{ width: 70 }}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {withSeal && images.seal ? <Image src={images.seal} style={s.seal} /> : null}
      </View>
      <View style={s.footText}>
        <Text style={[s.footLine, { fontWeight: 600 }]} render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} fixed />
        {l.cin ? <Text style={s.footLine}>CIN. {l.cin}</Text> : null}
        {l.registeredOffice ? (
          <Text style={s.footLine}>
            <Text style={{ fontWeight: 600 }}>Regd. Office: </Text>
            {l.registeredOffice}
          </Text>
        ) : null}
        {lines(l.phoneLines).map((p, i) => (
          <Text key={i} style={s.footLine}>
            {p}
          </Text>
        ))}
      </View>
    </View>
  );
}

function Signs({ r }: { r: ReportView }) {
  const blocks = signBlocks(r.layout.format, r.signs, r.layout.signLabels);
  const one = (g: SignView | undefined, label: string, key: number) => (
    <View key={key} style={blocks.length > 2 ? s.sign3 : s.sign}>
      <View style={s.signImg}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {g?.signature ? <Image src={g.signature} style={{ maxHeight: 40, objectFit: "contain", objectPosition: "left" }} /> : null}
      </View>
      <Text style={{ fontWeight: 600 }}>{fit(label, 9, (blocks.length > 2 ? 0.31 : 0.44) * PAGE_W)}</Text>
      <Text>{fit(g?.name ?? "", 9, (blocks.length > 2 ? 0.31 : 0.44) * PAGE_W)}</Text>
      {g?.designation ? <Text style={s.small}>{fit(g.designation, 7.5, (blocks.length > 2 ? 0.31 : 0.44) * PAGE_W)}</Text> : null}
    </View>
  );
  return (
    <View style={s.signs} wrap={false}>
      {blocks.map((b, i) => one(b.line, b.label, i))}
    </View>
  );
}

function Photo({ src, caption }: { src: string | undefined; caption: string }) {
  return (
    <View style={s.photo} wrap={false}>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
      {src ? <Image src={src} style={{ width: 250, height: 170, objectFit: "contain" }} /> : <Text style={s.small}>(photo not available)</Text>}
      {caption ? <Text style={[s.small, { marginTop: 2 }]}>{fit(caption, 7.5, 250)}</Text> : null}
    </View>
  );
}

/** Photos four to a page, as the page count on the report assumes. */
const chunk = <T,>(a: T[], n: number): T[][] => (a.length ? Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n)) : [[]]);

/** One value of a row of the cover table, in the words the form prints. */
function coverValue(key: CoverKey, r: ReportView, pages: number): string {
  const c = r.content;
  const l = r.layout;
  switch (key) {
    case "reportNo":
      return r.number;
    case "reportDate":
      return dotDate(c.reportDate);
    case "ulrNo":
      return c.ulrNo;
    case "inwardNo":
      return r.inwardNo;
    case "invoiceNo":
      return r.invoiceNos || "-";
    case "customerName":
      return c.customerName;
    case "customerAddress":
      return c.customerAddress;
    case "requestRef": {
      const day = dotDate(c.requestDate);
      return l.format === "SAMPLE_WISE" ? [c.requestRef, day ? `${l.trfDateLabel} ${day}`.trim() : ""].filter(Boolean).join("\n") : [c.requestRef, day].filter(Boolean).join(", ");
    }
    case "kindAttention":
      return c.kindAttention;
    case "sampleReceived":
      return dotDate(r.materialIn);
    case "sampleDescription":
      return c.sampleDescription;
    case "testRequested":
      return c.testRequested;
    case "testName":
      return c.testName;
    case "testStandard":
      return c.testStandard;
    case "preConditioning":
      return c.preConditioning;
    case "envCondition":
      return c.envCondition;
    case "sampleCount":
      return c.sampleCount;
    case "pageCount":
      return `${pages}${PAGES_SUFFIX[l.format]}`;
    case "conclusion":
      return c.conclusion;
  }
}

function CoverTable({ r, pages, skip }: { r: ReportView; pages: number; skip?: CoverKey[] }) {
  const keys = r.layout.fields.filter((k) => !skip?.includes(k));
  return (
    <View style={s.table}>
      {keys.map((k, i) => {
        const v = coverValue(k, r, pages);
        return (
          <View key={k} style={s.trow} wrap={false}>
            <Text style={s.tlabel}>
              {i + 1}. {coverLabel(k, r.layout.format)}
            </Text>
            <View style={s.tvalue}>
              <Text>{fit(v, 9, BOX_W * 0.62 - 7)}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function PlaceAndDate({ r, bold, flush }: { r: ReportView; bold?: boolean; flush?: boolean }) {
  const look = bold ? { fontWeight: 600 as const, fontSize: 8 } : {};
  return (
    <View style={[s.between, flush ? { marginTop: 0 } : {}]}>
      <Text style={look}>Place of Issue: {fit(r.content.placeOfIssue, bold ? 8 : 9, PAGE_W * 0.55)}</Text>
      <Text style={look}>Date of Issue: {dotDate(r.issuedOn)}</Text>
    </View>
  );
}

/** A paragraph of the settings, with the words the admin put between two stars printed bold. */
function Rich({ text, style }: { text: string; style: ComponentProps<typeof View>["style"] }) {
  return (
    <Text style={style}>
      {boldParts(text).map((p, i) => (p.bold ? (
        <Text key={i} style={{ fontWeight: 600 }}>
          {p.text}
        </Text>
      ) : (
        p.text
      )))}
    </Text>
  );
}

/** Under the cover table of the sample-wise report, in one box: the place and date of issue, the DISCLAIMER and the sample-keeping paragraph. */
function Notice({ r }: { r: ReportView }) {
  const l = r.layout;
  return (
    <View style={s.notice}>
      <PlaceAndDate r={r} bold flush />
      {l.disclaimer ? (
        <>
          <Text style={s.noticeHead}>DISCLAIMER</Text>
          <Rich text={l.disclaimer} style={s.para} />
        </>
      ) : null}
      {l.keepingText ? <Rich text={l.keepingText} style={[s.para, { marginTop: 8 }]} /> : null}
    </View>
  );
}

function Tick({ on }: { on: boolean }) {
  return (
    <View style={{ width: 10, height: 10, borderWidth: 0.8, borderColor: LINE, marginRight: 6, marginTop: 1 }}>
      {on ? (
        <Svg viewBox="0 0 10 10" style={{ width: 8, height: 8, position: "absolute", top: 0.5, left: 0.5 }}>
          <Path d="M1.2 5.4 L3.8 8 L8.8 1.8" stroke="#0F172A" strokeWidth={1.4} fill="none" />
        </Svg>
      ) : null}
    </View>
  );
}

// ---- The observation table ---------------------------------------------------------------------------------------------------

/** Sr. No, the measured columns, and (when a method is given) a Test Method column that repeats the method on every row. */
function Obs({ t, method, minRows }: { t: ObsTable; method?: string; minRows?: number }) {
  const n = t.columns.length;
  // A column is as wide as its longest word or value (so no heading is cut off), and the type gets smaller when there are many columns.
  const longest = (text: string) => Math.max(0, ...text.split(/\s+/).map((x) => x.length));
  const weight = (c: ObsTable["columns"][number]) => Math.min(14, Math.max(5, longest(c.label), longest(c.unit ?? ""), ...t.rows.map((r) => Math.min(12, longest(r[c.key] ?? "")))));
  const dense = n > 7;
  const cell = (flexGrow: number) => ({ flexGrow, flexBasis: 0, ...(dense ? { fontSize: 6.5, padding: 2 } : {}) });
  // What a cell's text may be as wide as: its share of the table (the cells share it in proportion to their flexGrow), less its padding and edge.
  const total = 5 + t.columns.reduce((a, c) => a + weight(c), 0) + (method !== undefined ? 12 : 0);
  const room = (grow: number, last = false) => (BOX_W * grow) / total - 2 * (dense ? 2 : 3) - (last ? 0 : 0.6);
  const headSize = dense ? 6.5 : 7.5;
  const bodySize = dense ? 6.5 : 8;
  const rows = t.rows.length < (minRows ?? 0) ? [...t.rows, ...Array.from({ length: (minRows ?? 0) - t.rows.length }, () => ({} as Record<string, string>))] : t.rows;
  return (
    <View style={{ borderTopWidth: 0.6, borderTopColor: LINE }}>
      <View style={{ flexDirection: "row", borderBottomWidth: 0.6, borderBottomColor: LINE }} wrap={false}>
        <Text style={[s.th, cell(5)]}>Sr. No</Text>
        {t.columns.map((c) => (
          <Text key={c.key} style={[s.th, cell(weight(c))]}>
            {fit(c.label, headSize, room(weight(c)))}
            {c.unit ? `\n(${fit(c.unit, headSize, room(weight(c)))})` : ""}
          </Text>
        ))}
        {method !== undefined ? <Text style={[s.th, cell(12), { borderRightWidth: 0 }]}>Test Method</Text> : null}
      </View>
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: "row", borderBottomWidth: 0.6, borderBottomColor: LINE }} wrap={false}>
          <Text style={[s.td, cell(5)]}>{t.rows.length ? i + 1 : ""}</Text>
          {t.columns.map((c) => (
            <Text key={c.key} style={[s.td, cell(weight(c))]}>
              {fit(row[c.key] ?? "", bodySize, room(weight(c)))}
            </Text>
          ))}
          {method !== undefined ? <Text style={[s.td, cell(12), { borderRightWidth: 0 }]}>{t.rows.length ? fit(method, bodySize, room(12, true)) : ""}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** A pair of cells (label, value) of the test box grid; the last value has no right edge. */
function Pair({ cell, last }: { cell: BoxCell | null; last?: boolean }) {
  return (
    <>
      <Text style={s.glabel}>{fit(cell?.label ?? "", 9, BOX_W * 0.22 - 6.6)}</Text>
      <Text style={[s.gvalue, last ? { borderRightWidth: 0 } : {}]}>{fit(cell?.value ?? "", 9, BOX_W * 0.28 - (last ? 6 : 6.6))}</Text>
    </>
  );
}

function TestBox({ t }: { t: ReportTest }) {
  const grid = testBoxGrid(t);
  return (
    <View style={s.box} wrap={false}>
      <Text style={s.boxTitle}>{fit(t.name, 10.5, BOX_W - 6)}</Text>
      {grid.rows.map(([left, right], i) => (
        <View key={i} style={s.brow}>
          <Pair cell={left} />
          <Pair cell={right} last />
        </View>
      ))}
      <View style={s.brow}>
        <Text style={{ width: grid.atObservation ? "50%" : "100%", fontWeight: 600, padding: 3, borderRightWidth: grid.atObservation ? 0.6 : 0, borderRightColor: LINE }}>Observation</Text>
        {grid.atObservation ? <Pair cell={grid.atObservation} last /> : null}
      </View>
      <Obs t={t.table} method={t.method} />
    </View>
  );
}

// ---- The documents -------------------------------------------------------------------------------------------------------------

function SampleWise({ r, images, pages }: { r: ReportView; images: ReportImages; pages: number }) {
  const c = r.content;
  return (
    <>
      <Page size="A4" style={s.page}>
        <Watermark on={r.notIssued} />
        <Header r={r} images={images} />
        <Text style={s.title}>TEST REPORT</Text>
        <CoverTable r={r} pages={pages} />
        <Notice r={r} />
        <Foot r={r} images={images} withSeal />
      </Page>
      <Page size="A4" style={s.page}>
        <Watermark on={r.notIssued} />
        <View fixed>
          <Header r={r} images={images} />
          <View style={{ marginTop: 6 }}>
            <Text>Test Report No.: {r.number}</Text>
            <Text>Date of Report: {dotDate(c.reportDate)}</Text>
            <Text>Sample Condition: {fit(c.sampleCondition, 9, PAGE_W - 90)}</Text>
          </View>
        </View>
        {c.tests.map((t, i) => (
          <TestBox key={i} t={t} />
        ))}
        {r.calibrationNote ? <Text style={s.note}>{fit(`Note: ${r.calibrationNote}`, 8, PAGE_W - 9.2)}</Text> : null}
        <View wrap={false}>
          <Signs r={r} />
          <Text style={s.end}>****************End of Report****************</Text>
        </View>
        <Foot r={r} images={images} withSeal />
      </Page>
    </>
  );
}

function Consolidated({ r, images, photos, pages }: { r: ReportView; images: ReportImages; photos: Record<string, string>; pages: number }) {
  const c = r.content;
  const list = checklistOf(c);
  const eqRows = equipmentRows(c.annex1.equipment);
  const eqWidth = `${65 / eqRows[0].cells.length}%`;
  const spec = c.annex1.spec.length >= 8 ? c.annex1.spec : [...c.annex1.spec, ...Array.from({ length: 8 - c.annex1.spec.length }, () => ({ parameter: "", value: "" }))];
  return (
    <>
      <Page size="A4" style={s.page}>
        <Watermark on={r.notIssued} />
        <Header r={r} images={images} />
        <View style={{ marginTop: 8, marginBottom: 8, flexDirection: "row", alignItems: "center" }}>
          <View style={{ width: 110 }} />
          <Text style={[s.title, { flex: 1, marginTop: 0, marginBottom: 0 }]}>Test Report</Text>
          <Text style={{ width: 110, textAlign: "right" }}>Date: {dotDate(c.reportDate)}</Text>
        </View>
        <CoverTable r={r} pages={pages} skip={["reportDate"]} />
        <Text style={s.h}>Annexures</Text>
        {list.map((a) => (
          <View key={a.no} style={{ flexDirection: "row", marginBottom: 2 }} wrap={false}>
            <Tick on={a.included} />
            <Text style={{ flex: 1 }}>
              Annexure {a.no}
              {a.no > 1 && a.title && a.title !== `Annexure ${a.no}` ? `: ${fit(a.title, 9, PAGE_W - 90)}` : ""}
            </Text>
          </View>
        ))}
        <Signs r={r} />
        <PlaceAndDate r={r} />
        <Foot r={r} images={images} withSeal={false} />
      </Page>

      {c.annex1Included
        ? chunk(c.annex1.setupPhotos, PHOTOS_PER_PAGE).map((group, gi) => (
            <Page key={`a1-${gi}`} size="A4" style={s.page}>
              <Watermark on={r.notIssued} />
              <Header r={r} images={images} />
              <Text style={s.title}>Annexure 1{gi ? " (continued)" : ""}</Text>
              {gi === 0 ? (
                <>
                  <View style={s.table}>
                    <View style={s.trow}>
                      <Text style={s.tlabel}>Test Name</Text>
                      <Text style={s.tvalue}>{fit(c.annex1.testName, 9, BOX_W * 0.62 - 7)}</Text>
                    </View>
                  </View>
                  <Text style={s.h}>Equipment Used</Text>
                  <View style={s.table}>
                    {eqRows.map((row, i) => (
                      <View key={i} style={s.trow} wrap={false}>
                        <Text style={[s.tlabel, { width: "5%" }]}>{i + 1}</Text>
                        <Text style={[s.tlabel, { width: "30%" }]}>{fit(row.label, 9, BOX_W * 0.3 - 7.6)}</Text>
                        {row.cells.map((cell, j) => (
                          <Text key={j} style={[s.tvalue, { width: eqWidth, borderRightWidth: j < row.cells.length - 1 ? 0.6 : 0, borderRightColor: LINE }]}>
                            {cell ? fit(cell, 9, (BOX_W * 0.65) / row.cells.length - 7.6) : " "}
                          </Text>
                        ))}
                      </View>
                    ))}
                  </View>
                  {r.calibrationNote ? <Text style={s.note}>{fit(`Note: ${r.calibrationNote}`, 8, PAGE_W - 9.2)}</Text> : null}
                  <Text style={s.h}>Test Specification</Text>
                  <View style={s.table}>
                    {spec.map((p, i) => (
                      <View key={i} style={s.trow} wrap={false}>
                        <Text style={[s.tlabel, { width: "5%" }]}>{i + 1}</Text>
                        <Text style={[s.tlabel, { width: "40%" }]}>{p.parameter ? fit(p.parameter, 9, BOX_W * 0.4 - 7.6) : " "}</Text>
                        <Text style={[s.tvalue, { width: "55%" }]}>{p.value ? fit(p.value, 9, BOX_W * 0.55 - 7) : " "}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={s.h}>Test Setup Photo</Text>
                </>
              ) : null}
              <View style={[s.photoRow, group.length ? {} : s.area]}>
                {group.map((p) => (
                  <Photo key={p.fileId} src={photos[p.fileId]} caption={p.caption} />
                ))}
              </View>
              {gi === 0 ? (
                <>
                  <Text style={s.h}>Test Observation</Text>
                  {c.annex1.table.columns.length ? <View style={s.table}><Obs t={c.annex1.table} minRows={3} /></View> : null}
                  {c.annex1.observation || !c.annex1.table.columns.length ? (
                    <View style={[s.area, { minHeight: c.annex1.table.columns.length ? 30 : 100, marginTop: c.annex1.table.columns.length ? 4 : 0 }]}>
                      <Text>{fit(c.annex1.observation, 9, PAGE_W - 9.6)}</Text>
                    </View>
                  ) : null}
                </>
              ) : null}
              <Foot r={r} images={images} withSeal={false} />
            </Page>
          ))
        : null}

      {c.annexures
        .map((a, i) => ({ a, no: i + 2 }))
        .filter(({ a }) => a.included)
        .flatMap(({ a, no }) =>
          chunk(a.kind === "TEXT" ? [] : a.photos, PHOTOS_PER_PAGE).map((group, gi) => (
            <Page key={`an-${no}-${gi}`} size="A4" style={s.page}>
              <Watermark on={r.notIssued} />
              <Header r={r} images={images} />
              <Text style={s.title}>
                {annexureHeading(no, a.title).title}
                {gi ? " (continued)" : ""}
              </Text>
              {gi === 0 && annexureHeading(no, a.title).heading ? <Text style={[s.h, { marginTop: 0 }]}>{annexureHeading(no, a.title).heading}</Text> : null}
              {gi === 0 && a.text ? <Text style={{ marginBottom: 8 }}>{fit(a.text, 9, PAGE_W)}</Text> : null}
              {a.kind !== "TEXT" ? (
                <View style={[s.photoRow, group.length ? {} : s.area]}>
                  {group.map((p) => (
                    <Photo key={p.fileId} src={photos[p.fileId]} caption={p.caption} />
                  ))}
                </View>
              ) : null}
              <Foot r={r} images={images} withSeal={false} />
            </Page>
          )),
        )}
    </>
  );
}

export function ReportPdf({ r, photos, images, pages }: { r: ReportView; photos: Record<string, string>; images: ReportImages; pages: number }) {
  registerFonts();
  const format: ReportFormat = r.layout.format;
  return <Document title={`Test report ${r.number}`}>{format === "SAMPLE_WISE" ? <SampleWise r={r} images={images} pages={pages} /> : <Consolidated r={r} images={images} photos={photos} pages={pages} />}</Document>;
}
