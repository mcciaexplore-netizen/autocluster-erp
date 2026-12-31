import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import type { DeliverySheet } from "@/lib/projects-data";
import { registerFonts } from "./quotation-pdf";

const LINE = "#404040";
const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9.5, color: "#0F172A", paddingTop: 34, paddingBottom: 50, paddingHorizontal: 40, lineHeight: 1.4 },
  head: { alignItems: "center", borderBottomWidth: 1.5, borderBottomColor: LINE, paddingBottom: 8, marginBottom: 10 },
  org: { fontSize: 13, fontWeight: 600, marginBottom: 3 },
  small: { fontSize: 8, color: "#475569", textAlign: "center" },
  title: { fontSize: 14, fontWeight: 600, textAlign: "center", marginBottom: 10, letterSpacing: 0.6 },
  fld: { flexDirection: "row", marginBottom: 2 },
  fl: { width: 110, color: "#475569" },
  fv: { flex: 1 },
  tr: { flexDirection: "row" },
  th: { fontWeight: 600, backgroundColor: "#F1F5F9", borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 4, fontSize: 8.5 },
  td: { borderWidth: 0.6, borderColor: LINE, paddingVertical: 4, paddingHorizontal: 4, minHeight: 20 },
  h: { fontWeight: 600, marginTop: 10, marginBottom: 3 },
  sign: { flexDirection: "row", justifyContent: "space-between", marginTop: 48 },
  signBox: { width: 170, borderTopWidth: 0.8, borderTopColor: LINE, paddingTop: 3, fontSize: 8.5, textAlign: "center" },
});
const COL = { sr: "8%", item: "52%", inward: "20%", qty: "20%" };

/** One label and value line. Kept outside DeliveryPdf: a component made inside another resets itself on every render (issue #36). */
function F({ l, v }: { l: string; v: string }) {
  return (
    <View style={s.fld}>
      <Text style={s.fl}>{l}</Text>
      <Text style={s.fv}>{v}</Text>
    </View>
  );
}

/** The delivery challan that goes to the customer with the material, the invoice and the test report. No price and no vendor is ever on it. */
export function DeliveryPdf({ d }: { d: DeliverySheet }) {
  registerFonts();
  const list = (kind: "INVOICE" | "REPORT") => d.sentWith.filter((x) => x.kind === kind).map((x) => x.number).join(", ");
  return (
    <Document title={`Delivery challan ${d.number}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {d.org.isoLine ? <Text style={s.small}>{d.org.isoLine}</Text> : null}
          {d.org.orgName ? <Text style={s.org}>{d.org.orgName}</Text> : null}
          {d.org.letterhead ? <Text style={s.small}>{d.org.letterhead}</Text> : null}
          {d.org.registeredOffice ? <Text style={s.small}>{d.org.registeredOffice}</Text> : null}
          {d.org.website ? <Text style={s.small}>{d.org.website}</Text> : null}
        </View>
        <Text style={s.title}>DELIVERY CHALLAN</Text>
        <F l="Challan number" v={d.number} />
        <F l="Date" v={formatDate(d.deliveredOn)} />
        <F l="Delivered to" v={d.customer.name} />
        {d.customer.address ? <F l="Address" v={d.customer.address} /> : null}
        <F l="Project" v={d.ref} />
        {d.poNumber ? <F l="Your PO" v={d.poNumber} /> : null}
        {list("INVOICE") ? <F l="Invoice" v={list("INVOICE")} /> : null}
        {list("REPORT") ? <F l="Test report" v={list("REPORT")} /> : null}
        {d.itemsNote ? (
          <View>
            <Text style={s.h}>What is delivered</Text>
            <Text>{d.itemsNote}</Text>
          </View>
        ) : null}
        {d.returned.length ? (
          <View>
            <Text style={s.h}>Your material returned with this delivery</Text>
            <View style={s.tr}>
              {(
                [
                  ["Sr no", COL.sr],
                  ["Item", COL.item],
                  ["Inward number", COL.inward],
                  ["Quantity", COL.qty],
                ] as const
              ).map(([h, w]) => (
                <Text key={h} style={[s.th, { width: w }]}>
                  {h}
                </Text>
              ))}
            </View>
            {d.returned.map((i, k) => (
              <View key={k} style={s.tr} wrap={false}>
                <Text style={[s.td, { width: COL.sr }]}>{k + 1}</Text>
                <Text style={[s.td, { width: COL.item }]}>{i.description}</Text>
                <Text style={[s.td, { width: COL.inward }]}>{i.inwardNo}</Text>
                <Text style={[s.td, { width: COL.qty }]}>{`${Number(i.quantity)} ${i.unit ?? ""}`.trim()}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {d.note ? <Text style={{ marginTop: 8 }}>Note: {d.note}</Text> : null}
        <View style={s.sign}>
          <Text style={s.signBox}>{`Sent by ${d.sentByName}`}</Text>
          <Text style={s.signBox}>Received by the customer</Text>
        </View>
      </Page>
    </Document>
  );
}
