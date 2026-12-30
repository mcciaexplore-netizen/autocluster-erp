import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { VenuePriceLine } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { orgInitials } from "@/lib/org";
import { Money, registerFonts } from "./quotation-pdf";

const NAVY = "#0B1F3A";
const MUTED = "#64748B";
const LINE = "#E2E8F0";

const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 9.5, color: "#0F172A", paddingTop: 36, paddingBottom: 54, paddingHorizontal: 40, lineHeight: 1.4 },
  header: { flexDirection: "row", justifyContent: "space-between", borderBottomWidth: 2, borderBottomColor: NAVY, paddingBottom: 10 },
  logo: { width: 40, height: 40, borderRadius: 6, backgroundColor: NAVY, color: "#fff", fontFamily: "DM Serif Display", fontSize: 16, textAlign: "center", paddingTop: 10 },
  orgName: { fontSize: 12, fontWeight: 600, color: NAVY },
  small: { fontSize: 8, color: MUTED },
  title: { fontFamily: "DM Serif Display", fontSize: 20, color: NAVY, textAlign: "right", letterSpacing: 1, lineHeight: 1.1, marginBottom: 4 },
  label: { fontSize: 7.5, fontWeight: 600, color: NAVY, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 2, marginTop: 12 },
  row: { flexDirection: "row", justifyContent: "space-between", borderBottomWidth: 0.6, borderBottomColor: LINE, paddingVertical: 3 },
  kv: { flexDirection: "row", marginBottom: 1 },
  k: { width: 110, color: MUTED },
});

const range = (a: string, b: string) => (a === b ? formatDate(a) : `${formatDate(a)} to ${formatDate(b)}`);

export interface VenuePdfData {
  doc: "confirmation" | "receipt";
  org: { name: string; address: string; gstin: string; phone: string; email: string };
  today: string;
  terms: string;
  b: {
    bookingNo: string;
    status: string;
    hallName: string;
    eventStart: string;
    eventEnd: string;
    blockedStart: string;
    blockedEnd: string;
    startTime: string | null;
    endTime: string | null;
    eventName: string;
    /** Optional, from the visitor or staff. */
    guests: number | null;
    layout: string | null;
    needs: string | null;
    companyName: string;
    gstin: string | null;
    address: string | null;
    contactName: string;
    phone: string;
    email: string;
    priceLines: VenuePriceLine[];
    subtotalPaise: number;
    gstPct: number;
    gstPaise: number;
    securityDepositPaise: number;
    totalPaise: number;
    paidPaise: number;
  };
  payments: { date: string; how: string; reference: string | null; amountPaise: number }[];
}

/** A venue booking's confirmation (dates, price, terms) or payment receipt (payments so far). */
export function VenueBookingPdf({ data }: { data: VenuePdfData }) {
  registerFonts();
  const { org, b, doc } = data;
  const title = doc === "receipt" ? "PAYMENT RECEIPT" : "BOOKING CONFIRMATION";
  const due = Math.max(b.totalPaise - b.paidPaise, 0);
  return (
    <Document title={`${doc === "receipt" ? "Receipt" : "Confirmation"} ${b.bookingNo}`} author={org.name} creator={org.name}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View style={{ flexDirection: "row", gap: 8, width: "58%" }}>
            <Text style={s.logo}>{orgInitials(org.name)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.orgName}>{org.name}</Text>
              <Text style={s.small}>{org.address}</Text>
              <Text style={s.small}>{[org.gstin ? `GSTIN ${org.gstin}` : null, org.phone, org.email].filter(Boolean).join(" · ")}</Text>
            </View>
          </View>
          <View style={{ width: "40%" }}>
            <Text style={s.title}>{title}</Text>
            <Text style={{ textAlign: "right" }}>{b.bookingNo}</Text>
            <Text style={{ textAlign: "right", color: MUTED }}>{formatDate(data.today)}</Text>
          </View>
        </View>

        <Text style={s.label}>Booked by</Text>
        <Text style={{ fontWeight: 600, fontSize: 10.5 }}>{b.companyName}</Text>
        {b.gstin ? <Text>GSTIN {b.gstin}</Text> : null}
        {b.address ? <Text>{b.address}</Text> : null}
        <Text>
          {b.contactName} · {b.phone} · {b.email}
        </Text>

        <Text style={s.label}>Booking</Text>
        <View style={s.kv}>
          <Text style={s.k}>Hall</Text>
          <Text>{b.hallName}</Text>
        </View>
        <View style={s.kv}>
          <Text style={s.k}>Event</Text>
          <Text>{b.eventName}</Text>
        </View>
        {b.guests ? (
          <View style={s.kv}>
            <Text style={s.k}>Guests</Text>
            <Text>{b.guests}</Text>
          </View>
        ) : null}
        {b.layout ? (
          <View style={s.kv}>
            <Text style={s.k}>Layout</Text>
            <Text>{b.layout}</Text>
          </View>
        ) : null}
        {b.needs ? (
          <View style={s.kv}>
            <Text style={s.k}>Special needs</Text>
            <Text>{b.needs}</Text>
          </View>
        ) : null}
        <View style={s.kv}>
          <Text style={s.k}>Event dates</Text>
          <Text>{range(b.eventStart, b.eventEnd)}</Text>
        </View>
        {b.blockedStart !== b.eventStart || b.blockedEnd !== b.eventEnd ? (
          <View style={s.kv}>
            <Text style={s.k}>Hall held</Text>
            <Text>{range(b.blockedStart, b.blockedEnd)} (with set-up and dismantling days)</Text>
          </View>
        ) : null}
        {b.startTime ? (
          <View style={s.kv}>
            <Text style={s.k}>Time</Text>
            <Text>
              {b.startTime} to {b.endTime}
            </Text>
          </View>
        ) : null}

        {doc === "confirmation" ? (
          <>
            <Text style={s.label}>Charges</Text>
            {b.priceLines.map((l) => (
              <View key={`${l.date}-${l.label}`} style={s.row}>
                <Text>{l.label}</Text>
                <Money paise={l.paise} />
              </View>
            ))}
            <View style={s.row}>
              <Text>Subtotal</Text>
              <Money paise={b.subtotalPaise} />
            </View>
            <View style={s.row}>
              <Text>GST {b.gstPct}%</Text>
              <Money paise={b.gstPaise} />
            </View>
            {b.securityDepositPaise > 0 ? (
              <View style={s.row}>
                <Text>Security deposit (refundable)</Text>
                <Money paise={b.securityDepositPaise} />
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Text style={s.label}>Payments received</Text>
            {data.payments.map((p, i) => (
              <View key={i} style={s.row}>
                <Text>
                  {formatDate(p.date)} · {p.how}
                  {p.reference ? ` · ${p.reference}` : ""}
                </Text>
                <Money paise={p.amountPaise} />
              </View>
            ))}
          </>
        )}
        <View style={[s.row, { borderBottomWidth: 0 }]}>
          <Text style={{ fontWeight: 600 }}>Total</Text>
          <Money paise={b.totalPaise} bold />
        </View>
        <View style={[s.row, { borderBottomWidth: 0 }]}>
          <Text>Paid</Text>
          <Money paise={b.paidPaise} />
        </View>
        <View style={[s.row, { borderBottomWidth: 0 }]}>
          <Text style={{ fontWeight: 600 }}>Balance due</Text>
          <Money paise={due} bold />
        </View>

        {doc === "confirmation" && data.terms.trim() ? (
          <>
            <Text style={s.label}>Terms</Text>
            <Text style={{ fontSize: 8.5 }}>{data.terms.trim()}</Text>
          </>
        ) : null}
        <Text style={[s.small, { marginTop: 18 }]}>This is a computer-generated document; no signature is needed.</Text>
      </Page>
    </Document>
  );
}
