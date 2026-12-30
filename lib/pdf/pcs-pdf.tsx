import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { isPcsStatus, MARGIN_FORMULA, marginOf, PCS_STATUS_LABEL } from "@/lib/purchase/pcs";
import type { PcsSheet } from "@/lib/purchase/views";
import { registerFonts } from "./quotation-pdf";

const LINE = "#404040";
const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9, color: "#0F172A", paddingTop: 30, paddingBottom: 46, paddingHorizontal: 34, lineHeight: 1.35 },
  head: { alignItems: "center", borderBottomWidth: 1.5, borderBottomColor: LINE, paddingBottom: 6, marginBottom: 8 },
  org: { fontSize: 13, fontWeight: 600, marginBottom: 2 },
  small: { fontSize: 8, color: "#475569", textAlign: "center" },
  title: { fontSize: 12.5, fontWeight: 600, textAlign: "center", marginBottom: 6, letterSpacing: 0.4 },
  meta: { flexDirection: "row", justifyContent: "space-between", marginBottom: 6 },
  tr: { flexDirection: "row" },
  th: { fontWeight: 600, backgroundColor: "#F1F5F9", borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 4, fontSize: 8.5 },
  td: { borderWidth: 0.6, borderColor: LINE, paddingVertical: 4, paddingHorizontal: 4, minHeight: 20 },
  box: { flex: 1, borderWidth: 0.6, borderColor: LINE },
  boxHead: { backgroundColor: "#F1F5F9", borderBottomWidth: 0.6, borderBottomColor: LINE, paddingVertical: 3, paddingHorizontal: 4, fontWeight: 600, fontSize: 8, textAlign: "center" },
  boxBody: { height: 46, paddingHorizontal: 4, paddingTop: 4, fontSize: 8 },
});

const COL = { sr: 30, param: 130, sup: 90 };

/** One header or value cell of the comparison. Kept outside PcsPdf: a component made inside another resets itself on every render (issue #36). */
const Cell = ({ w, children, head, bold }: { w: number | string; children: React.ReactNode; head?: boolean; bold?: boolean }) => (
  <View style={[head ? s.th : s.td, { width: w }]}>
    <Text style={bold ? { fontWeight: 600 } : undefined}>{children}</Text>
  </View>
);

const dash = (v: number | string | null) => (v == null || v === "" ? "-" : String(v));
const rs = (p: number | null) => (p == null ? "-" : formatINR(p));

/**
 * The price comparison statement as a PDF, in the layout of ACDRI's printed form: the letterhead, the number and date, the suppliers side
 * by side (base price, payment terms, warranty, other commercial, price before and with GST, lead time), the outsourced-work details with the margin, and
 * the approval boxes. Only the layout of the form is followed; every value comes from the statement.
 */
export function PcsPdf({ s: d }: { s: PcsSheet }) {
  registerFonts();
  const sup = [0, 1, 2].map((i) => d.quotes[i] ?? null);
  const margin = d.outsourced ? marginOf(d.outsourced.projectCostPaise, d.outsourced.vendorCostPaise) : null;
  const rows: { label: string; cell: (q: NonNullable<(typeof sup)[number]>) => string; bold?: boolean }[] = [
    { label: "Base price (in Rs)", cell: (q) => rs(q.basePaise) },
    { label: "Payment terms (in days)", cell: (q) => dash(q.paymentDays) },
    { label: "Warranty (in months)", cell: (q) => dash(q.warrantyMonths) },
    { label: "Other commercial (freight / tax / packing)", cell: (q) => rs(q.otherPaise) },
    { label: "Price before GST (in Rs)", cell: (q) => rs(q.beforeGstPaise), bold: true },
    { label: "Vendor's GST (in Rs, for reference only)", cell: (q) => rs(q.gstPaise) },
    { label: "Price with GST (in Rs, for reference only)", cell: (q) => rs(q.landedPaise) },
    { label: "Lead time (in weeks)", cell: (q) => dash(q.leadWeeks) },
  ];
  const status = isPcsStatus(d.status) ? PCS_STATUS_LABEL[d.status] : d.status;
  const boxes: { title: string; who: string | null; at: string | null }[] = [
    { title: "Purchase", who: d.preparedBy || null, at: null },
    { title: "Head of department", who: d.headApproval?.name ?? null, at: d.headApproval?.at ?? null },
    { title: "Accounts", who: null, at: null },
    { title: "AGM", who: d.agmApproval?.name ?? null, at: d.agmApproval?.at ?? null },
    { title: "Managing Director", who: null, at: null },
  ];
  return (
    <Document title={`PCS ${d.pcsNo}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {d.org.isoLine ? <Text style={s.small}>{d.org.isoLine}</Text> : null}
          {d.org.orgName ? <Text style={s.org}>{d.org.orgName}</Text> : null}
          {d.org.letterhead ? <Text style={s.small}>{d.org.letterhead}</Text> : null}
          {d.org.registeredOffice ? <Text style={s.small}>{d.org.registeredOffice}</Text> : null}
        </View>
        <Text style={s.title}>PRICE COMPARISON STATEMENT (PCS)</Text>
        <View style={s.meta}>
          <View>
            <Text>PCS No: {d.pcsNo}</Text>
            <Text>Request: {d.requestNo}</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text>Date: {formatDate(d.createdAt)}</Text>
            <Text>Total parts: {d.totalParts}</Text>
            <Text>Status: {status}</Text>
          </View>
        </View>
        <Text style={{ marginBottom: 6 }}>For: {d.title}</Text>

        <View style={s.tr}>
          <View>
            <View style={s.tr}>
              <Cell w={COL.sr} head>
                Sr no
              </Cell>
              <Cell w={COL.param} head>
                Parameters
              </Cell>
              {sup.map((q, i) => (
                <Cell key={i} w={COL.sup} head>
                  {q ? `${q.vendorName}${q.chosen ? " (chosen)" : ""}${q.lowest ? " (lowest)" : ""}` : `Supplier ${i + 1}`}
                </Cell>
              ))}
            </View>
            {rows.map((r, k) => (
              <View key={r.label} style={s.tr} wrap={false}>
                <Cell w={COL.sr}>{k + 1}</Cell>
                <Cell w={COL.param} bold={r.bold}>
                  {r.label}
                </Cell>
                {sup.map((q, i) => (
                  <Cell key={i} w={COL.sup} bold={r.bold}>
                    {q ? r.cell(q) : "-"}
                  </Cell>
                ))}
              </View>
            ))}
          </View>
          <View style={{ flexGrow: 1 }}>
            <View style={s.th}>
              <Text>Remark</Text>
            </View>
            <View style={[s.td, { flexGrow: 1 }]}>
              <Text>{d.remark}</Text>
            </View>
          </View>
        </View>

        {d.fewerReason || d.notLowestReason ? (
          <View style={{ marginTop: 6 }}>
            {d.fewerReason ? <Text>Why fewer suppliers were compared: {d.fewerReason}</Text> : null}
            {d.notLowestReason ? <Text>Why the chosen supplier is not the lowest price before GST: {d.notLowestReason}</Text> : null}
          </View>
        ) : null}

        {d.outsourced ? (
          <View style={{ marginTop: 10 }} wrap={false}>
            <Text style={{ fontWeight: 600, marginBottom: 3 }}>Details (outsourced work)</Text>
            {(
              [
                ["Customer name", d.outsourced.customerName || "-"],
                ["Total project cost (in Rs, plus GST)", rs(d.outsourced.projectCostPaise)],
                ["Vendor cost (in Rs, plus GST)", rs(d.outsourced.vendorCostPaise)],
                ["ACDRI cost (in Rs, plus GST)", rs(d.outsourced.acdriCostPaise)],
                ["Margin (%)", margin ? margin.percent : "-"],
              ] as const
            ).map(([l, v]) => (
              <View key={l} style={s.tr}>
                <Text style={[s.td, { width: 200 }]}>{l}</Text>
                <Text style={[s.td, { width: 200 }]}>{v}</Text>
              </View>
            ))}
            <Text style={{ fontSize: 7.5, color: "#475569", marginTop: 2 }}>{MARGIN_FORMULA}</Text>
          </View>
        ) : null}

        <View style={{ marginTop: 14 }} wrap={false}>
          <Text style={{ fontWeight: 600, marginBottom: 3 }}>Approvals (recorded in the ERP)</Text>
          <View style={s.tr}>
            {boxes.map((b) => (
              <View key={b.title} style={s.box}>
                <Text style={s.boxHead}>{b.title}</Text>
                <View style={s.boxBody}>
                  {b.who ? <Text>{b.who}</Text> : null}
                  {b.at ? <Text style={{ color: "#475569" }}>{formatDate(b.at)}</Text> : null}
                </View>
              </View>
            ))}
          </View>
        </View>
      </Page>
    </Document>
  );
}
