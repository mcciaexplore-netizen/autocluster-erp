import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { isOrderStatus, ORDER_STATUS_LABEL } from "@/lib/purchase/orders";
import type { OrderSheet } from "@/lib/purchase/views";
import { registerFonts } from "./quotation-pdf";

const LINE = "#404040";
const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9.5, color: "#0F172A", paddingTop: 34, paddingBottom: 50, paddingHorizontal: 40, lineHeight: 1.4 },
  head: { alignItems: "center", borderBottomWidth: 1.5, borderBottomColor: LINE, paddingBottom: 8, marginBottom: 10 },
  org: { fontSize: 13, fontWeight: 600, marginBottom: 3 },
  small: { fontSize: 8, color: "#475569", textAlign: "center" },
  title: { fontSize: 14, fontWeight: 600, textAlign: "center", marginBottom: 8, letterSpacing: 0.6 },
  draft: { textAlign: "center", color: "#B91C1C", fontWeight: 600, marginBottom: 6 },
  two: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8, gap: 16 },
  col: { flex: 1 },
  h: { fontWeight: 600, marginBottom: 2 },
  fld: { flexDirection: "row", marginBottom: 1.5 },
  fl: { width: 78, color: "#475569" },
  fv: { flex: 1 },
  tr: { flexDirection: "row" },
  th: { fontWeight: 600, backgroundColor: "#F1F5F9", borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 4, fontSize: 8.5 },
  td: { borderWidth: 0.6, borderColor: LINE, paddingVertical: 4, paddingHorizontal: 4, minHeight: 20 },
  sign: { flexDirection: "row", justifyContent: "space-between", marginTop: 44, gap: 16 },
  signBox: { flex: 1, borderTopWidth: 0.8, borderTopColor: LINE, paddingTop: 3, fontSize: 8.5, textAlign: "center" },
});

const COL = { sr: 28, item: 170, qty: 48, unit: 38, rate: 62, tax: 38, amt: 70, due: 61 };
const num = (v: string) => String(Number(v));

/** One label and value line. Kept outside OrderPdf: a component made inside another resets itself on every render (issue #36). */
const F = ({ l, v }: { l: string; v: string }) => (
  <View style={s.fld}>
    <Text style={s.fl}>{l}</Text>
    <Text style={s.fv}>{v}</Text>
  </View>
);

/**
 * A purchase order as a PDF, titled PURCHASE ORDER: the letterhead from Settings, the vendor, the lines with rate, tax and delivery date,
 * the totals, the terms and the signature lines. ACDRI has not supplied a sample, so this follows the style of the other ERP documents.
 */
export function OrderPdf({ o }: { o: OrderSheet }) {
  registerFonts();
  const approved = o.status === "APPROVED" || o.status === "CLOSED";
  const status = isOrderStatus(o.status) ? ORDER_STATUS_LABEL[o.status] : o.status;
  return (
    <Document title={`Purchase order ${o.poNo}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {o.org.isoLine ? <Text style={s.small}>{o.org.isoLine}</Text> : null}
          {o.org.orgName ? <Text style={s.org}>{o.org.orgName}</Text> : null}
          {o.org.letterhead ? <Text style={s.small}>{o.org.letterhead}</Text> : null}
          {o.org.registeredOffice ? <Text style={s.small}>{o.org.registeredOffice}</Text> : null}
          {o.org.website ? <Text style={s.small}>{o.org.website}</Text> : null}
        </View>
        <Text style={s.title}>PURCHASE ORDER</Text>
        {approved ? null : <Text style={s.draft}>{status.toUpperCase()}: NOT APPROVED, NOT TO BE SENT TO THE VENDOR</Text>}
        <View style={s.two}>
          <View style={s.col}>
            <Text style={s.h}>To</Text>
            <Text style={{ fontWeight: 600 }}>{o.vendor.name}</Text>
            {o.vendor.address ? <Text>{o.vendor.address}</Text> : null}
            {o.vendor.contactPerson ? <Text>Attention: {o.vendor.contactPerson}</Text> : null}
            {o.vendor.phone ? <Text>Phone: {o.vendor.phone}</Text> : null}
            {o.vendor.email ? <Text>Email: {o.vendor.email}</Text> : null}
            {o.vendor.gstin ? <Text>GSTIN: {o.vendor.gstin}</Text> : null}
          </View>
          <View style={s.col}>
            <F l="PO number" v={o.poNo} />
            {o.version > 1 ? <F l="Version" v={String(o.version)} /> : null}
            <F l="Date" v={formatDate(o.createdAt)} />
            <F l="Department" v={o.deptName} />
            {o.requestNo ? <F l="Request" v={o.requestNo} /> : null}
            {o.pcsNo ? <F l="PCS" v={o.pcsNo} /> : null}
            {o.deliveryDate ? <F l="Delivery by" v={formatDate(o.deliveryDate)} /> : null}
          </View>
        </View>

        <View>
          <View style={s.tr}>
            {(
              [
                ["Sr no", COL.sr],
                ["Item", COL.item],
                ["Quantity", COL.qty],
                ["Unit", COL.unit],
                ["Rate (Rs)", COL.rate],
                ["Tax %", COL.tax],
                ["Amount (Rs)", COL.amt],
                ["Delivery", COL.due],
              ] as const
            ).map(([h, w]) => (
              <Text key={h} style={[s.th, { width: w }]}>
                {h}
              </Text>
            ))}
          </View>
          {o.lines.map((l) => (
            <View key={l.lineNo} style={s.tr} wrap={false}>
              <Text style={[s.td, { width: COL.sr }]}>{l.lineNo}</Text>
              <Text style={[s.td, { width: COL.item }]}>{l.description}</Text>
              <Text style={[s.td, { width: COL.qty }]}>{num(l.quantity)}</Text>
              <Text style={[s.td, { width: COL.unit }]}>{l.unit}</Text>
              <Text style={[s.td, { width: COL.rate }]}>{num(l.rate)}</Text>
              <Text style={[s.td, { width: COL.tax }]}>{num(l.taxPct)}</Text>
              <Text style={[s.td, { width: COL.amt }]}>{formatINR(l.netPaise)}</Text>
              <Text style={[s.td, { width: COL.due }]}>{l.deliveryDate ? formatDate(l.deliveryDate) : "-"}</Text>
            </View>
          ))}
        </View>
        <View style={{ alignItems: "flex-end", marginTop: 6 }} wrap={false}>
          <F l="Subtotal" v={formatINR(o.totals.netPaise)} />
          <F l="Tax" v={formatINR(o.totals.taxPaise)} />
          <View style={s.fld}>
            <Text style={[s.fl, { fontWeight: 600, color: "#0F172A" }]}>Total</Text>
            <Text style={[s.fv, { fontWeight: 600 }]}>{formatINR(o.totals.totalPaise)}</Text>
          </View>
        </View>

        {o.paymentTerms || o.deliveryTerms || o.notes ? (
          <View style={{ marginTop: 10 }} wrap={false}>
            {o.paymentTerms ? <Text>Payment terms: {o.paymentTerms}</Text> : null}
            {o.deliveryTerms ? <Text>Delivery terms: {o.deliveryTerms}</Text> : null}
            {o.notes ? <Text>Notes: {o.notes}</Text> : null}
          </View>
        ) : null}

        <View style={s.sign} wrap={false}>
          <Text style={s.signBox}>{o.preparedBy ? `Prepared by ${o.preparedBy}` : "Prepared by"}</Text>
          <Text style={s.signBox}>
            {o.firstApproval ? `Approved by ${o.firstApproval.name} (${formatDate(o.firstApproval.at)})` : "Approved by"}
          </Text>
          <Text style={s.signBox}>
            {o.finalApproval ? `Authorised by ${o.finalApproval.name} (${formatDate(o.finalApproval.at)})` : "Authorised by"}
          </Text>
        </View>
      </Page>
    </Document>
  );
}
