import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import type { TrainingPaper } from "@/lib/training-data";
import { registerFonts } from "./quotation-pdf";

const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, color: "#0F172A", lineHeight: 1.4 },
  head: { alignItems: "center", marginBottom: 14 },
  org: { fontSize: 17, fontWeight: 600, textAlign: "center" },
  small: { fontSize: 8.5, color: "#475569", textAlign: "center" },
  frame: { flex: 1, borderWidth: 2, borderColor: "#1E3A5F", padding: 34, alignItems: "center", justifyContent: "space-between" },
  row: { flexDirection: "row", marginBottom: 5, fontSize: 10.5 },
  label: { width: 130, color: "#475569" },
});

function Head({ org }: { org: TrainingPaper["org"] }) {
  return (
    <View style={s.head}>
      {org.isoLine ? <Text style={s.small}>{org.isoLine}</Text> : null}
      {org.orgName ? <Text style={s.org}>{org.orgName}</Text> : null}
      {org.letterhead ? <Text style={s.small}>{org.letterhead}</Text> : null}
      {org.registeredOffice ? <Text style={s.small}>{org.registeredOffice}</Text> : null}
      {org.website ? <Text style={s.small}>{org.website}</Text> : null}
    </View>
  );
}

function Row({ l, v }: { l: string; v: string }) {
  return (
    <View style={s.row}>
      <Text style={s.label}>{l}</Text>
      <Text style={{ flex: 1 }}>{v}</Text>
    </View>
  );
}

/** A training certificate (A4 across), or the receipt of a "receipt only" programme (A4). The words come from Settings > Skill Development. */
export function TrainingPdf({ d }: { d: TrainingPaper }) {
  registerFonts();
  if (d.kind === "certificate")
    return (
      <Document title={`${d.title} ${d.number}`}>
        <Page size="A4" orientation="landscape" style={[s.page, { padding: 28 }]}>
          <View style={s.frame}>
            <Head org={d.org} />
            <Text style={{ fontSize: 27, fontWeight: 600, color: "#1E3A5F", textAlign: "center" }}>{d.title}</Text>
            <Text style={{ fontSize: 15, textAlign: "center", lineHeight: 1.7, paddingHorizontal: 40 }}>{d.text}</Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between", width: "100%", marginTop: 40, fontSize: 10 }}>
              <View>
                <Text>Certificate no: {d.number}</Text>
                <Text>Date: {formatDate(d.on)}</Text>
              </View>
              <View style={{ width: 200, borderTopWidth: 0.8, borderTopColor: "#404040", paddingTop: 4, alignItems: "center" }}>
                <Text style={{ fontWeight: 600 }}>{d.signatoryName || "Authorised signatory"}</Text>
                {d.signatoryTitle ? <Text>{d.signatoryTitle}</Text> : null}
              </View>
            </View>
          </View>
        </Page>
      </Document>
    );
  return (
    <Document title={`Receipt ${d.number}`}>
      <Page size="A4" style={[s.page, { padding: 40 }]}>
        <Head org={d.org} />
        <Text style={{ fontSize: 14, fontWeight: 600, textAlign: "center", marginBottom: 14 }}>RECEIPT</Text>
        <Row l="Receipt number" v={d.number} />
        <Row l="Date" v={formatDate(d.on)} />
        <Row l="Received from" v={[d.name, d.organisation].filter(Boolean).join(", ")} />
        <Row l="Amount" v={`Rs ${Number(d.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`} />
        <Row l="Received by" v={[d.mode, d.reference].filter(Boolean).join(", ")} />
        <Row l="For" v={d.programme} />
        <Row l="Programme number" v={d.programmeNo} />
        {d.cancelled ? <Row l="Note" v="This registration was cancelled later." /> : null}
        <Text style={{ width: 170, borderTopWidth: 0.8, borderTopColor: "#404040", paddingTop: 3, fontSize: 9, textAlign: "center", marginTop: 60, alignSelf: "flex-end" }}>Authorised signatory</Text>
      </Page>
    </Document>
  );
}
