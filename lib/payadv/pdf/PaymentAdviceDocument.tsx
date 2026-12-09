import { Document, Page, View, Text, Image, StyleSheet } from "@react-pdf/renderer";
import { Stamp } from "./Stamp";
import { formatAmount, formatDateOnly, formatIstDate } from "./format";
import { resolveLogo } from "./logo";
import { letterheadTitleOf, type PdfOrg } from "./types";

/**
 * Payment Advice (NEFT), also used for an online Reimbursement (the submitter is the payee, there is no
 * vendor address, no Basic/GST split and no bank details unless given). Ported from the original's
 * lib/pdf/PaymentAdviceDocument.tsx; the Advance wording and Particulars table are not part of this port.
 */
export type PaymentAdvicePdfData = {
  // Resolved primary document number (the request's serial number).
  displayNo: string;
  formDate: string; // YYYY-MM-DD
  branch: string | null;
  payeeName: string;
  payeeAddress: string;
  payeeEmail: string | null;
  payeeContactPerson: string | null;
  payeeContactPhone: string | null;
  poNumber: string | null;
  poDate: string | null;
  deliveryChallanNo: string | null;
  deliveryChallanDate: string | null;
  billNo: string;
  billDate: string;
  amount: string;
  // Basic/GST split, NEFT only: null for Cash and for rows without a split.
  // Both null or both set, never one without the other.
  basicAmount: string | null;
  gstAmount: string | null;
  billPassedFor: string | null;
  natureOfExpenditure: string;
  enclosures: string | null;
  specialRemarks: string | null;
  paymentMode: "NEFT" | "CASH";
  bankAccountNo: string | null;
  bankIfsc: string | null;
  beneficiaryName: string | null;
  bankName: string | null;
  submittedByName: string;
  recommendingAuthorityName: string;
  // Recorded during the Finance Verification stage: null/blank until that
  // stage happens, same convention as every other signature line on this form.
  verifiedBy: string | null;
  verifiedAt: string | null; // ISO timestamp: drives the Verified stamp's date
  sanctionedBy: string | null;
  submittedAt: string; // ISO timestamp
  // ISO timestamp: drives the Recommended-by stamp; null until
  // the Recommending Authority actually recommends.
  authorityApprovedAt: string | null;
  approvedAt: string | null; // ISO timestamp
  approvedByName: string | null;
};

const BORDER = "1pt solid #000000";
// Printed as two text runs ("label" + " :") exactly like the original, so the kerning matches pixel for pixel.
const BILL_PASSED_FOR_LABEL = "Bill passed for Rs.";

const styles = StyleSheet.create({
  page: {
    padding: "1.5cm",
    fontFamily: "Helvetica",
    fontSize: 9,
    color: "#000000",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  // The original's logo is a wide wordmark (1085x258, ~4.2:1): sized to match so it
  // never stretches, and the height is capped so the centered title still has
  // room to sit on one line.
  logo: { width: 67, height: 16, objectFit: "contain" },
  logoPlaceholder: { width: 67, height: 16 },
  headerCenter: { flex: 1, alignItems: "center", textAlign: "center", paddingHorizontal: 4 },
  headerTitle: { fontFamily: "Helvetica-Bold", fontSize: 9 },
  headerSubtitle: { fontFamily: "Helvetica-Bold", fontSize: 10, marginTop: 2 },
  // The paper form number, top right (the original's headerFormNo style).
  headerFormNo: { fontSize: 7, textAlign: "right", width: 92 },
  // Invisible spacer, same width the form-number text occupies: headerCenter is
  // centered (flex: 1) between two fixed-width flanks, so an organisation with
  // no form number needs a same-size stand-in or the centered title would
  // shift left, off where it is balanced.
  headerRightSpacer: { width: 92 },
  serialRow: { textAlign: "right", marginBottom: 4 },
  serialText: { fontFamily: "Helvetica-Bold", fontSize: 10 },
  dateRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  dateText: { fontSize: 9 },
  table: { borderTop: BORDER, borderLeft: BORDER },
  tableRow: { flexDirection: "row" },
  cell: {
    width: "50%",
    borderRight: BORDER,
    borderBottom: BORDER,
    padding: 5,
  },
  cellLabel: { fontFamily: "Helvetica-Bold", fontSize: 8.5, marginBottom: 2 },
  cellSubRow: { marginBottom: 4 },
  cellValue: { fontSize: 9 },
  footerTable: { flexDirection: "row", borderTop: BORDER, borderLeft: BORDER, marginTop: 14 },
  footerCell: {
    width: "25%",
    borderRight: BORDER,
    borderBottom: BORDER,
    padding: 6,
    minHeight: 80,
    position: "relative",
  },
  footerLabel: { fontFamily: "Helvetica-Bold", fontSize: 8 },
  footerLine: { fontSize: 8, marginTop: 16 },
  footerValue: { fontSize: 8.5, marginTop: 3 },
});

function formatDMY(iso: string | null): string {
  return iso ? formatIstDate(iso) : "";
}

/** Long free-text cells (Nature of Expenditure, Enclosures, Special Remarks)
 * must never overflow their cell or spill off the page: shrink the font
 * for unusually long values instead of letting them wrap indefinitely. */
export function autoFontSize(text: string, base = 9, min = 6, softLimit = 180) {
  if (!text || text.length <= softLimit) return base;
  const scale = Math.max(min / base, softLimit / text.length);
  return Math.max(min, Math.round(base * scale * 10) / 10);
}

export function PaymentAdviceDocument({ data, org }: { data: PaymentAdvicePdfData; org: PdfOrg }) {
  const logo = resolveLogo(org.logo);
  const formNumber = org.formNumber?.trim() || null;

  const modeOfPaymentValue =
    data.paymentMode === "NEFT" ? (
      <>
        <Text>NEFT</Text>
        <Text>A/c No.: {data.bankAccountNo}</Text>
        <Text>IFSC: {data.bankIfsc}</Text>
        <Text>Beneficiary: {data.beneficiaryName}</Text>
        <Text>Bank: {data.bankName}</Text>
      </>
    ) : (
      <Text>Cash</Text>
    );

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.headerRow}>
          {logo ? (
            // eslint-disable-next-line jsx-a11y/alt-text -- @react-pdf/renderer's Image is a PDF primitive, not an HTML <img>; it has no alt prop.
            <Image src={logo} style={styles.logo} />
          ) : (
            <View style={styles.logoPlaceholder} />
          )}
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>{letterheadTitleOf(org).toUpperCase()}</Text>
            <Text style={styles.headerSubtitle}>Payment Advice</Text>
          </View>
          {formNumber ? <Text style={styles.headerFormNo}>{formNumber}</Text> : <View style={styles.headerRightSpacer} />}
        </View>

        <View style={styles.serialRow}>
          <Text style={styles.serialText}>{data.displayNo}</Text>
        </View>

        <View style={styles.dateRow}>
          <Text style={styles.dateText}>Submitted on : {formatDMY(data.submittedAt)}</Text>
          <Text style={styles.dateText}>Branch : {data.branch ?? "-"}</Text>
          <Text style={styles.dateText}>
            Approved on : {data.approvedAt ? formatDMY(data.approvedAt) : ""}
          </Text>
        </View>

        <View style={styles.table}>
          <View style={styles.tableRow}>
            <View style={styles.cell}>
              <Text style={styles.cellLabel}>Name and Address of the Payee :</Text>
              <Text style={styles.cellValue}>{data.payeeName}</Text>
              <Text style={styles.cellValue}>{data.payeeAddress}</Text>
              {data.payeeContactPerson ? (
                <Text style={styles.cellValue}>Contact: {data.payeeContactPerson}</Text>
              ) : null}
              {data.payeeContactPhone ? (
                <Text style={styles.cellValue}>Phone: {data.payeeContactPhone}</Text>
              ) : null}
            </View>
            <View style={styles.cell}>
              <View style={styles.cellSubRow}>
                <Text style={styles.cellLabel}>P. O. No. / Date :</Text>
                <Text style={styles.cellValue}>
                  {data.poNumber ?? "-"} {data.poDate ? `/ ${formatDateOnly(data.poDate)}` : ""}
                </Text>
              </View>
              <View>
                <Text style={styles.cellLabel}>Del. Challan No. / Date :</Text>
                <Text style={styles.cellValue}>
                  {data.deliveryChallanNo ?? "-"}{" "}
                  {data.deliveryChallanDate ? `/ ${formatDateOnly(data.deliveryChallanDate)}` : ""}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.tableRow}>
            <View style={styles.cell}>
              <Text style={styles.cellLabel}>E-mail ID :</Text>
              <Text style={styles.cellValue}>{data.payeeEmail ?? "-"}</Text>
            </View>
            <View style={styles.cell}>
              <View style={styles.cellSubRow}>
                <Text style={styles.cellLabel}>Bill No. / Date :</Text>
                <Text style={styles.cellValue}>
                  {data.billNo} / {formatDateOnly(data.billDate)}
                </Text>
              </View>
              {data.basicAmount !== null && data.gstAmount !== null ? (
                <View>
                  <Text style={styles.cellLabel}>Basic Amount Rs. (*Subject to TDS) :</Text>
                  <Text style={styles.cellValue}>{formatAmount(data.basicAmount)}</Text>
                  <Text style={[styles.cellLabel, { marginTop: 4 }]}>GST Amount Rs. :</Text>
                  <Text style={styles.cellValue}>{formatAmount(data.gstAmount)}</Text>
                  <Text style={[styles.cellLabel, { marginTop: 4 }]}>Total Rs. :</Text>
                  <Text style={styles.cellValue}>{formatAmount(data.amount)}</Text>
                </View>
              ) : (
                <View>
                  <Text style={styles.cellLabel}>Amount Rs. :</Text>
                  <Text style={styles.cellValue}>{formatAmount(data.amount)}</Text>
                </View>
              )}
            </View>
          </View>

          <View style={styles.tableRow}>
            <View style={styles.cell}>
              <Text style={styles.cellLabel}>Nature of Expenditure :</Text>
              <Text style={{ fontSize: autoFontSize(data.natureOfExpenditure) }}>
                {data.natureOfExpenditure}
              </Text>
            </View>
            <View style={styles.cell}>
              <View style={styles.cellSubRow}>
                <Text style={styles.cellLabel}>{BILL_PASSED_FOR_LABEL} :</Text>
                <Text style={styles.cellValue}>
                  {data.billPassedFor ? formatAmount(data.billPassedFor) : ""}
                </Text>
              </View>
              <View>
                <Text style={styles.cellLabel}>Mode of Payment : Cheque / DD payable at -</Text>
                <View style={styles.cellValue}>{modeOfPaymentValue}</View>
              </View>
            </View>
          </View>

          <View style={styles.tableRow}>
            <View style={styles.cell}>
              <Text style={styles.cellLabel}>Enclosures :</Text>
              <Text style={{ fontSize: autoFontSize(data.enclosures ?? "") }}>
                {data.enclosures ?? ""}
              </Text>
            </View>
            <View style={styles.cell}>
              <Text style={styles.cellLabel}>Special Remarks :</Text>
              <Text style={{ fontSize: autoFontSize(data.specialRemarks ?? "") }}>
                {data.specialRemarks ?? ""}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.footerTable}>
          <View style={styles.footerCell}>
            <Text style={styles.footerLabel}>Submitted by :</Text>
            <Text style={styles.footerValue}>{data.submittedByName}</Text>
            <Stamp
              label="SUBMITTED"
              name={data.submittedByName}
              date={formatDMY(data.submittedAt)}
              color="navy"
            />
          </View>
          <View style={styles.footerCell}>
            <Text style={styles.footerLabel}>Recommended by :</Text>
            <Text style={styles.footerValue}>{data.recommendingAuthorityName}</Text>
            {data.authorityApprovedAt ? (
              <Stamp
                label="RECOMMENDED"
                name={data.recommendingAuthorityName}
                date={formatDMY(data.authorityApprovedAt)}
                color="green"
              />
            ) : null}
          </View>
          <View style={styles.footerCell}>
            <Text style={styles.footerLabel}>Verified by :</Text>
            <Text style={styles.footerValue}>{data.verifiedBy ?? ""}</Text>
            {data.verifiedAt && data.verifiedBy ? (
              <Stamp
                label="VERIFIED"
                name={data.verifiedBy}
                date={formatDMY(data.verifiedAt)}
                color="amber"
              />
            ) : null}
          </View>
          {/* Sanctioned by: never stamped, per spec: stays a physical
              wet-ink box, untouched by the stamp feature. */}
          <View style={[styles.footerCell, { borderRight: BORDER }]}>
            <Text style={styles.footerLabel}>Sanctioned by :</Text>
            <Text style={styles.footerValue}>{data.sanctionedBy ?? ""}</Text>
            <Text style={styles.footerLine}>Date :</Text>
            <Text style={styles.footerLine}>Signature :</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}
