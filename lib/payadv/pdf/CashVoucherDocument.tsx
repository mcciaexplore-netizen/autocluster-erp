import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { Stamp, type StampColor } from "./Stamp";
import { formatAmount, formatDateOnly, formatIstDate, sumAmounts } from "./format";
import { resolveLogo } from "./logo";
import { letterheadTitleOf, type PdfOrg } from "./types";

/**
 * Cash Payment Voucher. The same layout is used for a Reimbursement paid in cash. Ported from the original's
 * lib/pdf/CashVoucherDocument.tsx; the Advance branches (Particulars table, purpose, pending advance) are not
 * part of this port.
 */
export type CashVoucherPdfData = {
  // Resolved primary document number (the voucher number, or the serial number).
  displayNo: string;
  formDate: string;
  branch: string | null;
  payeeName: string;
  items: { billDate?: string | null; billNo?: string | null; description: string; amount: string }[];
  submittedByName: string;
  submittedAt: string; // ISO timestamp: drives the Submitted stamp's date
  recommendingAuthorityName: string;
  // ISO timestamp: drives the Recommended-by stamp; null until
  // the Recommending Authority actually recommends.
  authorityApprovedAt: string | null;
  sanctionedBy: string | null;
};

const NAVY = "#0B1F3A";
const GREEN = "#2E8B57";
const BORDER = "0.8pt solid #B6C0CC";

const styles = StyleSheet.create({
  page: { paddingTop: 38, paddingBottom: 40, paddingHorizontal: 42, fontFamily: "Helvetica", color: "#152235", fontSize: 12.5 },
  masthead: { flexDirection: "row", alignItems: "center", borderBottom: `2pt solid ${GREEN}`, paddingBottom: 12 },
  logo: { width: 68, height: 18, objectFit: "contain" },
  logoPlaceholder: { width: 68, height: 18 },
  heading: { flex: 1, textAlign: "center", paddingHorizontal: 12 },
  chamber: { fontFamily: "Helvetica-Bold", fontSize: 12, color: NAVY },
  address: { fontSize: 10, color: "#536275", marginTop: 3 },
  title: { marginTop: 18, fontFamily: "Helvetica-Bold", fontSize: 24, color: NAVY, letterSpacing: 0.5, textAlign: "center" },
  titleRule: { width: 82, height: 3, backgroundColor: GREEN, alignSelf: "center", marginTop: 7, marginBottom: 16 },
  metadata: { flexDirection: "row", justifyContent: "flex-end", gap: 22, marginBottom: 18 },
  metadataItem: { alignItems: "flex-end" },
  metadataLabel: { fontSize: 9.5, color: "#607087", textTransform: "uppercase", letterSpacing: 0.5 },
  metadataValue: { fontFamily: "Helvetica-Bold", color: NAVY, marginTop: 2 },
  payee: { borderLeft: `3pt solid ${GREEN}`, backgroundColor: "#F3F7F5", padding: 11, marginBottom: 16 },
  payeeLabel: { fontSize: 10, color: "#607087", textTransform: "uppercase", letterSpacing: 0.7 },
  payeeValue: { fontFamily: "Helvetica-Bold", fontSize: 16.5, color: NAVY, marginTop: 4 },
  table: { borderTop: BORDER, borderLeft: BORDER },
  row: { flexDirection: "row" },
  headerCell: { backgroundColor: NAVY, color: "#FFFFFF", fontFamily: "Helvetica-Bold", fontSize: 11.5, padding: 8, borderRight: BORDER, borderBottom: BORDER },
  billDate: { width: "16%" },
  billNo: { width: "18%" },
  cashDescription: { width: "44%" },
  cashAmount: { width: "22%", textAlign: "right" },
  cashCell: { padding: 5, fontSize: 12, lineHeight: 1.2 },
  cell: { borderRight: BORDER, borderBottom: BORDER, padding: 8, lineHeight: 1.3 },
  totalLabel: { backgroundColor: "#EAF3ED", fontFamily: "Helvetica-Bold", color: NAVY },
  totalAmount: { backgroundColor: "#EAF3ED", fontFamily: "Helvetica-Bold", color: NAVY, textAlign: "right" },
  signatures: { flexDirection: "row", marginTop: 32, borderTop: BORDER, borderLeft: BORDER },
  signature: {
    width: "25%",
    minHeight: 120,
    borderRight: BORDER,
    borderBottom: BORDER,
    padding: 8,
    position: "relative",
  },
  signatureLabel: { fontFamily: "Helvetica-Bold", fontSize: 11.5, color: NAVY },
  signatureName: { fontSize: 12, marginTop: 5, minHeight: 28 },
  date: { fontSize: 10.5, marginTop: 8 },
});

export function CashVoucherDocument({ data, org }: { data: CashVoucherPdfData; org: PdfOrg }) {
  const logo = resolveLogo(org.logo);
  const total = sumAmounts(data.items.map((item) => item.amount));
  const address = org.address?.trim();

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.masthead}>
          {logo ? (
            // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no HTML alt prop.
            <Image src={logo} style={styles.logo} />
          ) : <View style={styles.logoPlaceholder} />}
          <View style={styles.heading}>
            <Text style={styles.chamber}>{letterheadTitleOf(org).toUpperCase()}</Text>
            {address ? <Text style={styles.address}>{address}</Text> : null}
          </View>
        </View>
        <Text style={styles.title}>CASH PAYMENT VOUCHER</Text>
        <View style={styles.titleRule} />

        <View style={styles.metadata}>
          <View style={styles.metadataItem}><Text style={styles.metadataLabel}>Branch</Text><Text style={styles.metadataValue}>{data.branch ?? "-"}</Text></View>
          <View style={styles.metadataItem}><Text style={styles.metadataLabel}>No.</Text><Text style={styles.metadataValue}>{data.displayNo}</Text></View>
          <View style={styles.metadataItem}><Text style={styles.metadataLabel}>Date</Text><Text style={styles.metadataValue}>{formatDateOnly(data.formDate)}</Text></View>
        </View>

        <View style={styles.payee}>
          <Text style={styles.payeeLabel}>Name of the Payee</Text>
          <Text style={styles.payeeValue}>{data.payeeName}</Text>
        </View>

        <View style={styles.table}>
          <View style={styles.row}>
            <Text style={[styles.headerCell, styles.cashCell, styles.billDate]}>BILL DATE</Text>
            <Text style={[styles.headerCell, styles.cashCell, styles.billNo]}>BILL NO.</Text>
            <Text style={[styles.headerCell, styles.cashDescription]}>NATURE OF EXPENDITURE</Text>
            <Text style={[styles.headerCell, styles.cashAmount]}>AMOUNT (RS.)</Text>
          </View>
          {data.items.map((item, index) => (
            <View style={styles.row} key={`${index}-${item.description}`} wrap={false}>
              <Text style={[styles.cell, styles.cashCell, styles.billDate]}>{item.billDate ? formatDateOnly(item.billDate) : "-"}</Text>
              <Text style={[styles.cell, styles.cashCell, styles.billNo]}>{item.billNo || "-"}</Text>
              <Text style={[styles.cell, styles.cashCell, styles.cashDescription]}>{item.description}</Text>
              <Text style={[styles.cell, styles.cashCell, styles.cashAmount]}>{formatAmount(item.amount)}</Text>
            </View>
          ))}
          <View style={styles.row} wrap={false}>
            <Text style={[styles.cell, styles.cashCell, { width: "78%" }, styles.totalLabel]}>TOTAL</Text>
            <Text style={[styles.cell, styles.cashCell, styles.cashAmount, styles.totalAmount]}>{formatAmount(total)}</Text>
          </View>
        </View>

        <View style={styles.signatures} wrap={false}>
          <Signature
            label="Submitted by"
            name={data.submittedByName}
            showSigningFields={false}
            stamp={{ label: "SUBMITTED", name: data.submittedByName, date: formatIstDate(data.submittedAt), color: "navy" }}
          />
          <Signature
            label="Recommended by"
            name={data.recommendingAuthorityName}
            showSigningFields={false}
            stamp={
              data.authorityApprovedAt
                ? {
                    label: "RECOMMENDED",
                    name: data.recommendingAuthorityName,
                    date: formatIstDate(data.authorityApprovedAt),
                    color: "green",
                  }
                : undefined
            }
          />
          {/* Sanctioned by: never stamped, per spec: stays a physical
              wet-ink box, untouched by the stamp feature. */}
          <Signature label="Sanctioned by" name={data.sanctionedBy ?? ""} />
          <Signature label="Payee's Signature" name="" />
        </View>
      </Page>
    </Document>
  );
}

function Signature({
  label,
  name,
  stamp,
  showSigningFields = true,
}: {
  label: string;
  name: string;
  stamp?: { label: string; name: string; date: string; color: StampColor };
  showSigningFields?: boolean;
}) {
  return (
    <View style={styles.signature}>
      <Text style={styles.signatureLabel}>{label}</Text>
      <Text style={styles.signatureName}>{name}</Text>
      {showSigningFields ? <Text style={styles.date}>Date: __________________</Text> : null}
      {stamp ? <Stamp label={stamp.label} name={stamp.name} date={stamp.date} color={stamp.color} /> : null}
    </View>
  );
}
