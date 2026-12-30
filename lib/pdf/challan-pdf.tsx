import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import type { ChallanSheet } from "@/lib/projects-data";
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
  sign: { flexDirection: "row", justifyContent: "space-between", marginTop: 48 },
  signBox: { width: 170, borderTopWidth: 0.8, borderTopColor: LINE, paddingTop: 3, fontSize: 8.5, textAlign: "center" },
});

const COL = { sr: "8%", item: "62%", qty: "15%", unit: "15%" };

/** One label and value line. Kept outside ChallanPdf: a component made inside another resets itself on every render (issue #36). */
function F({ l, v }: { l: string; v: string }) {
  return (
    <View style={s.fld}>
      <Text style={s.fl}>{l}</Text>
      <Text style={s.fv}>{v}</Text>
    </View>
  );
}

/** A returnable challan (out or in) as a PDF: the letterhead from Settings, the vendor, the items and the signature lines. */
export function ChallanPdf({ c }: { c: ChallanSheet }) {
  registerFonts();
  const out = c.direction === "OUT";
  return (
    <Document title={`Challan ${c.number}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {c.org.isoLine ? <Text style={s.small}>{c.org.isoLine}</Text> : null}
          {c.org.orgName ? <Text style={s.org}>{c.org.orgName}</Text> : null}
          {c.org.letterhead ? <Text style={s.small}>{c.org.letterhead}</Text> : null}
          {c.org.registeredOffice ? <Text style={s.small}>{c.org.registeredOffice}</Text> : null}
          {c.org.website ? <Text style={s.small}>{c.org.website}</Text> : null}
        </View>
        <Text style={s.title}>{out ? "RETURNABLE CHALLAN (OUT)" : "CHALLAN (IN): MATERIAL RECEIVED BACK"}</Text>
        <F l="Challan number" v={c.number} />
        <F l="Date" v={formatDate(c.challanDate)} />
        <F l="Status" v={c.state.label} />
        <F l={out ? "Sent to" : "Received from"} v={c.vendor.name} />
        {c.vendor.address ? <F l="Address" v={c.vendor.address} /> : null}
        {c.vendor.phone ? <F l="Phone" v={c.vendor.phone} /> : null}
        {c.vendor.email ? <F l="Email" v={c.vendor.email} /> : null}
        <F l="Project" v={c.ref} />
        {c.poNo ? <F l="Purchase order" v={c.poNo} /> : null}
        {c.pcsNo ? <F l="PCS" v={c.pcsNo} /> : null}
        {c.purpose ? <F l="Purpose" v={c.purpose} /> : null}
        {out && c.expectedReturnOn ? <F l="Expected back by" v={formatDate(c.expectedReturnOn)} /> : null}
        {c.outNumber ? <F l="Against challan out" v={c.outNumber} /> : null}
        <View style={{ marginTop: 10 }}>
          <View style={s.tr}>
            {(
              [
                ["Sr no", COL.sr],
                ["Item", COL.item],
                ["Quantity", COL.qty],
                ["Unit", COL.unit],
              ] as const
            ).map(([h, w]) => (
              <Text key={h} style={[s.th, { width: w }]}>
                {h}
              </Text>
            ))}
          </View>
          {c.items.map((i, k) => (
            <View key={k} style={s.tr} wrap={false}>
              <Text style={[s.td, { width: COL.sr }]}>{k + 1}</Text>
              <Text style={[s.td, { width: COL.item }]}>{i.description}</Text>
              <Text style={[s.td, { width: COL.qty }]}>{String(Number(i.quantity))}</Text>
              <Text style={[s.td, { width: COL.unit }]}>{i.unit ?? ""}</Text>
            </View>
          ))}
        </View>
        {c.note ? <Text style={{ marginTop: 8 }}>Note: {c.note}</Text> : null}
        {c.cancelReason ? <Text style={{ marginTop: 8 }}>Cancelled: {c.cancelReason}</Text> : null}
        <View style={s.sign}>
          <Text style={s.signBox}>{c.by ? `Prepared by ${c.by}` : "Prepared by"}</Text>
          <Text style={s.signBox}>{out ? "Received by the vendor" : "Received by us"}</Text>
        </View>
      </Page>
    </Document>
  );
}
