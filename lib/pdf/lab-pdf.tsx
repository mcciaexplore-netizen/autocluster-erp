import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { decisionLabel, describeReason, feasibilityAnswer } from "@/lib/lab/feasibility-reason";
import { controlCells, type ControlDetails } from "@/lib/lab/forms";
import { amendLabel, reworkLabel } from "@/lib/lab/jobcard";
import { calcValues, equipmentIds, rangeState, rangeText } from "@/lib/lab/sheet";
import type { FeasibilityView, JobCardView, OrgHeader, SheetView, SignView } from "@/lib/lab/views";
import { formatDate } from "@/lib/format";
import { registerFonts } from "./quotation-pdf";

/**
 * The Lab work forms as PDFs (A4, the letterhead lines from Settings, the document-control footer, page numbers added afterwards by the
 * route): the feasibility form, the job card and the raw data sheet; the test report is drawn by lib/pdf/lab-report-pdf.tsx. Every piece shown here is drawn from the same data the
 * screens show; nothing about the institute is written in this file. Small helpers live OUTSIDE the document components (issue #36).
 */
const LINE = "#404040";
const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9, color: "#0F172A", paddingTop: 30, paddingBottom: 86, paddingHorizontal: 36, lineHeight: 1.35 },
  head: { alignItems: "center", borderBottomWidth: 1.2, borderBottomColor: LINE, paddingBottom: 6, marginBottom: 8 },
  org: { fontSize: 13, fontWeight: 600, marginBottom: 2 },
  small: { fontSize: 7.5, color: "#475569", textAlign: "center" },
  title: { fontSize: 13, fontWeight: 600, textAlign: "center", marginBottom: 8, letterSpacing: 0.6 },
  h: { fontSize: 10.5, fontWeight: 600, marginTop: 9, marginBottom: 3 },
  fld: { flexDirection: "row", marginBottom: 2.5 },
  fn: { width: 24, color: "#475569" },
  fl: { width: 150, color: "#475569" },
  fv: { flex: 1 },
  tr: { flexDirection: "row" },
  th: { fontWeight: 600, backgroundColor: "#F1F5F9", borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 3, fontSize: 7.5 },
  td: { borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 3, minHeight: 16, fontSize: 8 },
  bad: { color: "#B91C1C", fontWeight: 600 },
  signs: { flexDirection: "row", justifyContent: "space-between", marginTop: 14 },
  sign: { width: 150 },
  signImg: { height: 38, borderBottomWidth: 0.8, borderBottomColor: LINE, justifyContent: "flex-end" },
  foot: { position: "absolute", bottom: 40, left: 36, right: 36, borderTopWidth: 0.8, borderTopColor: LINE, paddingTop: 3 },
  cells: { flexDirection: "row", justifyContent: "space-between" },
  cell: { fontSize: 7.5, color: "#334155" },
  office: { fontSize: 6.8, color: "#64748B", textAlign: "center", marginBottom: 2 },
  photoRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  photo: { width: 250, marginBottom: 8 },
  note: { borderWidth: 0.6, borderColor: "#B45309", backgroundColor: "#FFFBEB", padding: 4, marginTop: 4, fontSize: 8 },
});

const date = (d: string | null | undefined) => (d ? formatDate(d) : "");

function Head({ org, title, sub }: { org: OrgHeader; title: string; sub?: string }) {
  return (
    <>
      <View style={s.head}>
        {org.isoLine ? <Text style={s.small}>{org.isoLine}</Text> : null}
        {org.orgName ? <Text style={s.org}>{org.orgName}</Text> : null}
        {org.letterhead ? <Text style={s.small}>{org.letterhead}</Text> : null}
        {org.website ? <Text style={s.small}>{org.website}</Text> : null}
      </View>
      <Text style={s.title}>{title.toUpperCase()}</Text>
      {sub ? <Text style={[s.small, { marginTop: -5, marginBottom: 6 }]}>{sub}</Text> : null}
    </>
  );
}

/** The foot of every page: CIN and registered office (when asked), and the document-control cells. */
function Foot({ control, org, office }: { control: ControlDetails; org: OrgHeader; office?: boolean }) {
  return (
    <View style={s.foot} fixed>
      {office && (org.cin || org.registeredOffice) ? <Text style={s.office}>{[org.cin ? `CIN: ${org.cin}` : "", org.registeredOffice ? `Registered office: ${org.registeredOffice}` : ""].filter(Boolean).join(". ")}</Text> : null}
      <View style={s.cells}>
        {controlCells(control, formatDate).map((c) => (
          <Text key={c.label} style={s.cell}>
            {c.label}: {c.value}
          </Text>
        ))}
      </View>
    </View>
  );
}

function F({ n, l, v, w }: { n?: string; l: string; v: string; w?: number }) {
  return (
    <View style={s.fld}>
      {n !== undefined ? <Text style={s.fn}>{n}</Text> : null}
      <Text style={[s.fl, w ? { width: w } : {}]}>{l}</Text>
      <Text style={s.fv}>{v}</Text>
    </View>
  );
}

function Signs({ signs, preparedBy }: { signs: SignView[]; preparedBy?: string }) {
  return (
    <View style={s.signs} wrap={false}>
      {preparedBy ? (
        <View style={s.sign}>
          <View style={s.signImg} />
          <Text style={{ fontWeight: 600 }}>Prepared by</Text>
          <Text>{preparedBy}</Text>
        </View>
      ) : null}
      {signs.map((g, i) => (
        <View key={i} style={s.sign}>
          <View style={s.signImg}>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
            {g.signature ? <Image src={g.signature} style={{ maxHeight: 34, objectFit: "contain" }} /> : null}
          </View>
          <Text style={{ fontWeight: 600 }}>{g.label}</Text>
          <Text>{g.name}</Text>
          {g.at ? <Text style={s.small}>{date(g.at)}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function Table({ cols, rows, bad }: { cols: { h: string; w: string }[]; rows: string[][]; bad?: (r: number, c: number) => boolean }) {
  return (
    <View>
      {/* The heading row is kept with the first rows of the table (never alone at the foot of a page). */}
      <View style={s.tr} wrap={false} minPresenceAhead={50}>
        {cols.map((c) => (
          <Text key={c.h} style={[s.th, { width: c.w }]}>
            {c.h}
          </Text>
        ))}
      </View>
      {rows.map((r, i) => (
        <View key={i} style={s.tr} wrap={false}>
          {r.map((v, j) => (
            <Text key={j} style={[s.td, { width: cols[j].w }, bad?.(i, j) ? s.bad : {}]}>
              {v}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

// ---- Feasibility form ------------------------------------------------------------------------------------------------------------------------

export function FeasibilityPdf({ d }: { d: FeasibilityView }) {
  registerFonts();
  const vendor = feasibilityAnswer(d.decision) === "VENDOR";
  const cols = [
    { h: "Scope of work", w: "17%" },
    { h: "Technical requirement", w: "17%" },
    { h: "Capability available", w: "10%" },
    { h: "Capability details", w: "17%" },
    { h: "Capability specification", w: "16%" },
    { h: "Special requirements", w: "13%" },
    { h: vendor ? "Done by" : "Drawing", w: "10%" },
  ];
  return (
    <Document title={`Feasibility ${d.leadNo}`}>
      <Page size="A4" orientation="landscape" style={s.page}>
        <Head org={d.org} title="Feasibility Check" sub={d.amendNo ? `Amendment ${amendLabel(d.amendNo)}` : undefined} />
        <F n="" l="Date" v={date(d.formDate)} w={120} />
        <F n="1" l="Quotation number" v={d.quotationNo} w={120} />
        <F n="2" l="Department" v={d.deptName} w={120} />
        <F n="3" l="Customer name" v={d.customerName} w={120} />
        <F n="4" l="Customer address" v={d.customerAddress} w={120} />
        <F n="5" l="Contact person" v={d.contactPerson} w={120} />
        <F n="6" l="Contact number" v={d.contactNumber} w={120} />
        <F n="7" l="Email" v={d.email} w={120} />
        <F n="8" l="Technical requirement" v={d.technicalRequirement} w={120} />
        <Text style={s.h}>Feasibility</Text>
        <Table cols={cols} rows={d.rows.map((r) => [r.scopeOfWork, r.technicalRequirement, r.capabilityAvailable, r.capabilityDetails, r.capabilitySpecification, r.specialRequirements, vendor ? [r.withVendor ? "Vendor" : "In-house", r.drawing ? `Drawing: ${r.drawing.name}` : ""].filter(Boolean).join("\n") : r.drawing?.name ?? ""])} />
        <F n="" l="Overall feasibility decision" v={d.decision ? decisionLabel(d.decision) : "Not decided yet"} w={120} />
        {d.reason ? <F n="" l={vendor ? "Why a vendor is needed" : "Why it is not feasible"} v={describeReason(d.reason, d.reasonNote)} w={120} /> : null}
        <Signs signs={d.signs} preparedBy={d.preparedByName} />
        <Foot control={d.control} org={d.org} office />
      </Page>
    </Document>
  );
}

// ---- Job card ------------------------------------------------------------------------------------------------------------------------------------

export function JobCardPdf({ d }: { d: JobCardView }) {
  registerFonts();
  const cols = [
    { h: "Row", w: "34%" },
    { h: "Yes / No", w: "10%" },
    { h: "Remark", w: "36%" },
    { h: "Date", w: "20%" },
  ];
  const rowsOf = (stage: "PRE" | "POST") => d.rows.filter((r) => r.stage === stage).map((r) => [r.label, r.yes ? "Yes" : "No", r.remark, r.placeholder ? "Comes with Invoices" : date(r.date)]);
  return (
    <Document title={`Job card ${d.projectRef}`}>
      <Page size="A4" style={s.page}>
        <Head org={d.org} title="Contract Review / Job Card" sub={[d.amendNo ? `Amendment ${amendLabel(d.amendNo)}` : "", d.reworkNo ? `Rework ${reworkLabel(d.reworkNo)}` : ""].filter(Boolean).join(" · ") || undefined} />
        <F l="Date" v={date(d.cardDate)} w={120} />
        <F l="Quotation number" v={d.quotationNo} w={120} />
        <F l="Inward number" v={d.inwardNo} w={120} />
        <F l="Customer name" v={d.customerName} w={120} />
        <F l="Test name" v={d.testName} w={120} />
        <F l="Report number" v={d.reportNo} w={120} />
        <Text style={s.h}>Pre-contract review</Text>
        <Table cols={cols} rows={rowsOf("PRE")} />
        <Text style={s.h}>Post-contract review</Text>
        <Table cols={cols} rows={rowsOf("POST")} />
        {d.materialSpec.length ? (
          <>
            <Text style={s.h}>Material specification</Text>
            {d.materialSpec.map((m, i) => (
              <F key={i} l={m.label} v={m.value} w={150} />
            ))}
          </>
        ) : null}
        {d.files.length ? <F l="Uploaded files" v={d.files.map((f) => f.label || f.name).join(", ")} w={150} /> : null}
        {d.reworkNo && d.reworkRemarks ? <Text style={s.note}>Rework {reworkLabel(d.reworkNo)}: {d.reworkRemarks}</Text> : null}
        <Signs signs={d.signs} preparedBy={d.preparedByName} />
        <Foot control={d.control} org={d.org} />
      </Page>
    </Document>
  );
}

// ---- Raw data sheet ------------------------------------------------------------------------------------------------------------------------------

export function SheetPdf({ d }: { d: SheetView }) {
  registerFonts();
  const def = d.definition;
  const signer: Record<string, string> = { tested_by: d.testedByName, checked_by: d.checkedByName ?? "", approved_by: d.approvedByName ?? "" };
  const eqName = (id: string) => {
    const o = d.equipmentChoices.find((c) => c.id === id) ?? d.equipment.find((c) => c.id === id);
    return o ? `${o.name}${o.machineCode ? ` (${o.machineCode})` : ""}, calibration due ${o.calibrationDueOn ? formatDate(o.calibrationDueOn) : "not set"}` : "";
  };
  const show = (f: SheetView["definition"]["headerFields"][number], v: Record<string, string>) => {
    if (f.type === "signer") return signer[f.key] ?? "";
    if (f.type === "equipment") return equipmentIds(v[f.key]).map(eqName).filter(Boolean).join("; ");
    if (f.type === "date") return date(v[f.key]);
    return v[f.key] ?? "";
  };
  return (
    <Document title={`${d.templateName} data sheet`}>
      <Page size="A4" orientation="landscape" style={s.page}>
        <Head org={d.org} title={`Raw data sheet: ${d.templateName}`} sub={[d.control.formNo ?? "", d.amendNo ? `Amendment ${amendLabel(d.amendNo)}` : ""].filter(Boolean).join(" · ") || undefined} />
        {def.headerFields.map((f) => (
          <F key={f.key} l={f.label} v={show(f, d.headerValues)} w={150} />
        ))}
        {def.testFields.length ? <Text style={s.h}>Test details</Text> : null}
        {def.testFields.map((f) => (
          <F key={f.key} l={f.label} v={show(f, d.testValues)} w={150} />
        ))}
        {def.tables.map((t) => {
          const rows = d.rows[t.key] ?? [];
          const calc = calcValues(t, rows);
          const w = `${Math.floor(94 / t.columns.length)}%`;
          const cols = [{ h: "#", w: "6%" }, ...t.columns.map((c) => ({ h: `${c.label}${c.unit ? ` (${c.unit})` : ""}${c.min != null || c.max != null ? `\n${rangeText(c.min, c.max, c.unit)}` : ""}`, w }))];
          const body = rows.map((r, i) => [String(i + 1), ...t.columns.map((c) => (c.calc ? calc[i]?.[c.key] ?? "" : c.type === "date" ? date(r[c.key]) : r[c.key] ?? ""))]);
          const isBad = (ri: number, ci: number) => {
            const c = t.columns[ci - 1];
            if (!c || c.calc) return false;
            const st = rangeState(rows[ri]?.[c.key], c.min, c.max);
            return st === "low" || st === "high" || st === "notNumber";
          };
          return (
            <View key={t.key}>
              <Text style={s.h}>{t.title}</Text>
              <Table cols={cols} rows={body} bad={isBad} />
              {t.columns.some((c) => c.min != null || c.max != null) ? <Text style={[s.small, { textAlign: "left", marginTop: 2 }]}>Readings outside the acceptable range are marked in red.</Text> : null}
            </View>
          );
        })}
        <Signs signs={d.signs} />
        <Foot control={d.control} org={d.org} office />
      </Page>
    </Document>
  );
}
