import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import type { EnquirySheet } from "@/lib/purchase/enquiry-views";
import { registerFonts } from "./quotation-pdf";

const LINE = "#404040";
const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 10, color: "#0F172A", paddingTop: 34, paddingBottom: 50, paddingHorizontal: 40, lineHeight: 1.45 },
  head: { alignItems: "center", borderBottomWidth: 1.5, borderBottomColor: LINE, paddingBottom: 6, marginBottom: 12 },
  org: { fontSize: 14, fontWeight: 600, marginBottom: 2 },
  small: { fontSize: 8.5, color: "#475569", textAlign: "center" },
  title: { fontSize: 13, fontWeight: 600, textAlign: "center", marginBottom: 10, letterSpacing: 0.4 },
  meta: { flexDirection: "row", justifyContent: "space-between", marginBottom: 12 },
  label: { fontWeight: 600, marginTop: 10, marginBottom: 3 },
  box: { borderWidth: 0.6, borderColor: LINE, padding: 8, minHeight: 90 },
  line: { borderBottomWidth: 0.6, borderBottomColor: LINE, height: 22 },
});

/**
 * One question to one vendor, to print and send while email is not connected: the letterhead, the reference, the question, the date an
 * answer is wanted by, and a few lines for the vendor to fill. It carries no customer's name and no price. Every value comes from the enquiry.
 */
export function VendorEnquiryPdf({ s: d }: { s: EnquirySheet }) {
  registerFonts();
  return (
    <Document title={`Enquiry ${d.ref}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {d.org.isoLine ? <Text style={s.small}>{d.org.isoLine}</Text> : null}
          {d.org.orgName ? <Text style={s.org}>{d.org.orgName}</Text> : null}
          {d.org.letterhead ? <Text style={s.small}>{d.org.letterhead}</Text> : null}
          {d.org.registeredOffice ? <Text style={s.small}>{d.org.registeredOffice}</Text> : null}
        </View>
        <Text style={s.title}>ENQUIRY TO VENDOR</Text>
        <View style={s.meta}>
          <View>
            <Text style={{ fontWeight: 600 }}>To: {d.vendorName}</Text>
            {d.vendorAddress ? <Text>{d.vendorAddress}</Text> : null}
            {d.vendorEmail ? <Text>{d.vendorEmail}</Text> : null}
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text>Our reference: {d.ref}</Text>
            <Text>Date: {formatDate(d.createdAt)}</Text>
            {d.replyBy ? <Text>Please answer by: {formatDate(d.replyBy)}</Text> : null}
          </View>
        </View>
        <Text style={s.label}>Our question</Text>
        <View style={s.box}>
          <Text>{d.question}</Text>
        </View>
        {d.fileCount ? <Text style={{ marginTop: 6 }}>Design files sent with this enquiry: {d.fileCount}</Text> : null}
        <Text style={s.label}>Your answer</Text>
        <Text>Can you do the work (fully / in part / no)?</Text>
        <View style={s.line} />
        <Text style={{ marginTop: 6 }}>Your price, and the days you need:</Text>
        <View style={s.line} />
        <Text style={{ marginTop: 6 }}>Until when does your price hold? Any remark:</Text>
        <View style={s.line} />
        <View style={s.line} />
        <Text style={{ marginTop: 14, fontSize: 8.5, color: "#475569" }}>
          This is an enquiry only. It is not an order. Please quote our reference {d.ref} in your reply.
        </Text>
      </Page>
    </Document>
  );
}
