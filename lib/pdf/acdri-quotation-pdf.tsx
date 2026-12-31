import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import type { SheetModel } from "@/lib/quotes/sheet";
import { Money as Rupees, registerFonts } from "./quotation-pdf";

const LINE = "#404040";
const s = StyleSheet.create({
  // fontFeatureSettings: Outfit joins "tt" into one glyph with a single crossbar, which reads as "atention" ("Kind attention"); drawn as two letters it reads right (Issue #112).
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9, color: "#0F172A", paddingTop: 34, paddingBottom: 50, paddingHorizontal: 40, lineHeight: 1.35 },
  head: { alignItems: "center", borderBottomWidth: 1.5, borderBottomColor: LINE, paddingBottom: 8, marginBottom: 8 },
  org: { fontSize: 13, fontWeight: 600, marginBottom: 3 },
  small: { fontSize: 8, color: "#475569", textAlign: "center" },
  unitNote: { fontSize: 6.5, color: "#475569", textAlign: "right" },
  title: { fontSize: 14, fontWeight: 600, textAlign: "center", marginBottom: 8, letterSpacing: 0.6 },
  fld: { flexDirection: "row", marginBottom: 2 },
  fl: { width: 105, color: "#475569" },
  fv: { flex: 1 },
  tr: { flexDirection: "row" },
  th: { fontWeight: 600, backgroundColor: "#F1F5F9", borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 4, fontSize: 8 },
  td: { borderWidth: 0.6, borderColor: LINE, paddingVertical: 4, paddingHorizontal: 4, minHeight: 20, fontSize: 8.5 },
  foot: { position: "absolute", bottom: 24, left: 40, right: 190, textAlign: "left", fontSize: 7.5, color: "#475569" },
});
const COL = { sr: "7%", test: "34%", fac: "21%", rate: "13%", hrs: "11%", val: "14%" };

/** One label and value on the sheet. Declared here, not inside the page function: a component made while rendering is made again every time. */
const F = ({ l, v }: { l: string; v: string }) => (
  <View style={s.fld}>
    <Text style={s.fl}>{l}</Text>
    <Text style={s.fv}>{v}</Text>
  </View>
);

const Money = ({ paise }: { paise: number | null }) => (paise == null ? <Text> </Text> : <Rupees paise={paise} />);

/** ACDRI's quotation as a PDF, drawn from the same sheet model as the screen (lib/quotes/sheet.ts). */
export function AcdriQuotationPdf({ sheet }: { sheet: SheetModel }) {
  registerFonts();
  const { org, totals } = sheet;
  return (
    <Document title={`Quotation ${sheet.refNo}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {org.isoLine ? <Text style={s.small}>{org.isoLine}</Text> : null}
          {org.orgName ? <Text style={s.org}>{org.orgName}</Text> : null}
          {org.letterhead ? <Text style={s.small}>{org.letterhead}</Text> : null}
          {org.website ? <Text style={s.small}>{org.website}</Text> : null}
        </View>
        <Text style={s.title}>Quotation</Text>
        <F l="Quotation reference no" v={sheet.refNo} />
        <F l="Date" v={formatDate(sheet.date)} />
        <F l="HSN/SAC code" v={sheet.sacCode} />
        <F l="Quotation to" v={sheet.to.name} />
        <F l="Address" v={sheet.to.addressLines.join(", ")} />
        <F l="GST number" v={sheet.to.gstin} />
        <F l="Reference email" v={sheet.refEmail} />
        <F l="Kind attention" v={sheet.kindAttention} />
        <F l="Contact details" v={sheet.contactDetails} />
        <F l="Email" v={sheet.contactEmail} />
        {sheet.subject ? <F l="Subject" v={sheet.subject} /> : null}
        <View style={{ marginTop: 8 }}>
          <View style={s.tr}>
            {(
              [
                ["Sr no", COL.sr],
                ["Test details", COL.test],
                ["Facility used", COL.fac],
                [sheet.heads.rate, COL.rate],
                [sheet.heads.qty, COL.hrs],
                ["Value in Rs", COL.val],
              ] as const
            ).map(([h, w]) => (
              <Text key={h} style={[s.th, { width: w }]}>
                {h}
              </Text>
            ))}
          </View>
          {sheet.lines.map((l) => (
            <View key={l.sr} style={s.tr} wrap={false}>
              <Text style={[s.td, { width: COL.sr }]}>{l.sr}</Text>
              <Text style={[s.td, { width: COL.test }]}>{l.testDetails}</Text>
              <Text style={[s.td, { width: COL.fac }]}>{l.facility}</Text>
              <View style={[s.td, { width: COL.rate, alignItems: "flex-end" }]}>
                <Money paise={l.ratePaise} />
                {l.ratePaise != null && sheet.heads.mixed ? <Text style={s.unitNote}>{l.rateUnit}</Text> : null}
                {l.ratePaise != null && l.rateTag ? <Text style={s.unitNote}>({l.rateTag})</Text> : null}
              </View>
              <View style={[s.td, { width: COL.hrs, alignItems: "flex-end" }]}>
                <Text>{l.hours ?? ""}</Text>
                {l.hours != null && sheet.heads.mixed ? <Text style={s.unitNote}>{l.qtyUnit}</Text> : null}
              </View>
              <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
                <Money paise={l.valuePaise} />
              </View>
            </View>
          ))}
          {totals.discountPaise > 0 || sheet.witness ? (
            <View style={s.tr}>
              <Text style={[s.td, { width: "86%", textAlign: "right" }]}>Sub total</Text>
              <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
                <Money paise={totals.subtotalPaise} />
              </View>
            </View>
          ) : null}
          {totals.discountPaise > 0 ? (
            <View style={s.tr}>
              <Text style={[s.td, { width: "86%", textAlign: "right" }]}>
                Less discount ({[...sheet.discounts.map((d) => d.label), sheet.specialPct != null ? "special discount" : ""].filter(Boolean).join(", ")}) {totals.tickedPct + totals.specialPct}%
              </Text>
              <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
                <Money paise={totals.discountPaise} />
              </View>
            </View>
          ) : null}
          {sheet.witness ? (
            <>
              <View style={s.tr}>
                <Text style={[s.td, { width: "86%", textAlign: "right" }]}>{sheet.witness.label}</Text>
                <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
                  <Money paise={sheet.witness.paise} />
                </View>
              </View>
              <View style={s.tr}>
                <Text style={[s.td, { width: "86%", textAlign: "right" }]}>Taxable value</Text>
                <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
                  <Money paise={totals.taxablePaise} />
                </View>
              </View>
            </>
          ) : null}
          {sheet.taxLines.map((t) => (
            <View key={t.label} style={s.tr}>
              <Text style={[s.td, { width: "86%", textAlign: "right" }]}>{t.label}</Text>
              <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
                <Money paise={t.paise} />
              </View>
            </View>
          ))}
          <View style={s.tr}>
            <Text style={[s.td, { width: "86%", textAlign: "right", fontWeight: 600 }]}>Total amount in Rs</Text>
            <View style={[s.td, { width: COL.val, alignItems: "flex-end" }]}>
              <Money paise={totals.totalPaise} />
            </View>
          </View>
        </View>
        {sheet.rateNote ? <Text style={{ fontSize: 8, color: "#475569", marginTop: 3 }}>{sheet.rateNote}</Text> : null}
        <View style={{ marginTop: 10 }} wrap={false}>
          <Text style={{ fontWeight: 600, marginBottom: 2 }}>Terms and conditions</Text>
          {sheet.terms.map((t, i) => (
            <Text key={i} style={{ fontSize: 8.5 }}>
              {t}
            </Text>
          ))}
          <Text style={{ fontSize: 8, color: "#475569", marginTop: 2 }}>Valid until {formatDate(sheet.validUntil)}.</Text>
        </View>
        <View style={{ flexDirection: "row", marginTop: 28 }} wrap={false}>
          {sheet.signs.map((g) => (
            <View key={g.label} style={{ width: "33.3%", alignItems: "center", paddingHorizontal: 6 }}>
              <View style={{ height: 34, justifyContent: "flex-end" }}>{g.signature ? <Image src={g.signature} style={{ maxHeight: 34, maxWidth: 110 }} /> : null}</View>
              <Text style={{ borderTopWidth: 0.6, borderTopColor: LINE, paddingTop: 2, width: "100%", textAlign: "center", fontWeight: 600 }}>{g.name || " "}</Text>
              <Text style={{ fontSize: 8, color: "#475569" }}>{g.label}</Text>
            </View>
          ))}
        </View>
        {org.cin || org.registeredOffice ? (
          <Text style={s.foot} fixed>
            {[org.cin ? `CIN: ${org.cin}` : "", org.registeredOffice ? `Registered office: ${org.registeredOffice}` : ""].filter(Boolean).join("   |   ")}
          </Text>
        ) : null}
      </Page>
    </Document>
  );
}
