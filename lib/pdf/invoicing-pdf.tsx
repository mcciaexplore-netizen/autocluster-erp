import { Document, Image, Page, Rect, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import { code128Bars } from "@/lib/invoicing/code128";
import type { EinvoiceBlock, InvoicePdfModel, PdfLine, PdfOrg, PdfPictures, PdfTotals, SalesOrderPdfModel } from "@/lib/invoicing/pdf-model";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { Money, registerFonts } from "./quotation-pdf";

const LINE = "#404040";
const MUTED = "#475569";

const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontSize: 8.5, color: "#0F172A", paddingTop: 30, paddingBottom: 56, paddingHorizontal: 34, lineHeight: 1.3 },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 7 },
  title: { fontSize: 15, fontWeight: 600, letterSpacing: 0.6 },
  copy: { fontSize: 8, fontWeight: 600, borderWidth: 0.8, borderColor: LINE, paddingVertical: 2, paddingHorizontal: 6 },
  orgBox: { borderWidth: 0.8, borderColor: LINE, padding: 6, marginBottom: 0 },
  orgName: { fontSize: 12, fontWeight: 600, marginBottom: 1 },
  small: { fontSize: 7.5, color: MUTED },
  grid2: { flexDirection: "row" },
  cell: { borderWidth: 0.6, borderColor: LINE, padding: 4 },
  lab: { fontSize: 7, fontWeight: 600, color: MUTED, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 1 },
  tr: { flexDirection: "row" },
  th: { fontWeight: 600, backgroundColor: "#F1F5F9", borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 3, fontSize: 7.5 },
  td: { borderWidth: 0.6, borderColor: LINE, paddingVertical: 3, paddingHorizontal: 3, fontSize: 8 },
  right: { textAlign: "right" },
  mark: { position: "absolute", top: 330, left: 60, fontSize: 80, fontWeight: 600, color: "#E2E8F0", transform: "rotate(-30deg)" },
  footer: { position: "absolute", bottom: 24, left: 34, right: 200, fontSize: 7, color: MUTED },
});

const plain = (paise: number) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);

/** One bordered cell with a small caps label. Declared at module level: a component made while rendering is made again every time. */
function Box({ label, children, w, grow }: { label?: string; children: React.ReactNode; w?: string; grow?: boolean }) {
  return (
    <View style={[s.cell, w ? { width: w } : {}, grow ? { flexGrow: 1 } : {}]}>
      {label ? <Text style={s.lab}>{label}</Text> : null}
      {children}
    </View>
  );
}

function Fact({ l, v }: { l: string; v: string | null | undefined }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: "row", marginBottom: 1 }}>
      <Text style={{ width: 78, color: MUTED }}>{l}</Text>
      <Text style={{ flex: 1 }}>{v}</Text>
    </View>
  );
}

function Party({ title, p }: { title: string; p: InvoiceParty }) {
  const address = [...p.addressLines, [p.city, p.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return (
    <Box label={title} w="50%">
      <Text style={{ fontWeight: 600 }}>{p.name}</Text>
      {address ? <Text>{address}</Text> : null}
      {p.stateName ? <Text>{`State: ${p.stateName}${p.stateCode ? ` (${p.stateCode})` : ""}`}</Text> : null}
      {p.gstin ? <Text>{`GSTIN: ${p.gstin}`}</Text> : null}
      {p.pan ? <Text>{`PAN: ${p.pan}`}</Text> : null}
    </Box>
  );
}

/**
 * The institute's name and details. Without a logo the lines go straight into the box. (They must NOT sit in a `flex: 1` view then: in a
 * plain column that has no height of its own, a flexible child collapses to nothing and its lines print over the boxes below it.)
 */
export function OrgHead({ org, logo }: { org: PdfOrg; logo: string | null }) {
  const lines = (
    <>
      {org.isoLine ? <Text style={s.small}>{org.isoLine}</Text> : null}
      <Text style={s.orgName}>{org.name}</Text>
      {org.address ? <Text>{org.address}</Text> : null}
      {org.letterhead ? <Text style={s.small}>{org.letterhead}</Text> : null}
      <Text style={s.small}>
        {[org.gstin ? `GSTIN: ${org.gstin}` : "", org.pan ? `PAN: ${org.pan}` : "", org.cin ? `CIN: ${org.cin}` : "", org.homeStateName ? `State: ${org.homeStateName}` : ""].filter(Boolean).join("   ")}
      </Text>
      <Text style={s.small}>{[org.phone, org.email, org.website].filter(Boolean).join("   ")}</Text>
    </>
  );
  if (!logo) return <View style={s.orgBox}>{lines}</View>;
  return (
    <View style={[s.orgBox, { flexDirection: "row", alignItems: "center" }]}>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
      <Image src={logo} style={{ width: 54, height: 54, objectFit: "contain", marginRight: 8 }} />
      <View style={{ flex: 1 }}>{lines}</View>
    </View>
  );
}

// ---- Lines ------------------------------------------------------------------------------------------------------------------------

const INV_COL = { no: "5%", desc: "37%", hsn: "10%", qty: "10%", rate: "11%", disc: "7%", gst: "6%", taxable: "14%" };
const SO_COL = { no: "5%", desc: "28%", hsn: "9%", due: "11%", qty: "9%", rate: "11%", disc: "6%", gst: "6%", taxable: "15%" };

function InvoiceLines({ lines }: { lines: PdfLine[] }) {
  const h = [
    ["Sl", INV_COL.no],
    ["Description of goods / services", INV_COL.desc],
    ["HSN / SAC", INV_COL.hsn],
    ["Quantity", INV_COL.qty],
    ["Rate", INV_COL.rate],
    ["Disc %", INV_COL.disc],
    ["GST %", INV_COL.gst],
    ["Taxable value", INV_COL.taxable],
  ] as const;
  return (
    <View style={{ marginTop: 6 }}>
      <View style={s.tr} fixed>
        {h.map(([t, w]) => (
          <Text key={t} style={[s.th, { width: w }, t === "Sl" || t === "Description of goods / services" || t === "HSN / SAC" ? {} : s.right]}>
            {t}
          </Text>
        ))}
      </View>
      {lines.map((l) => (
        <View key={l.no} style={s.tr} wrap={false}>
          <Text style={[s.td, { width: INV_COL.no }]}>{l.no}</Text>
          <Text style={[s.td, { width: INV_COL.desc }]}>{l.description}</Text>
          <Text style={[s.td, { width: INV_COL.hsn }]}>{l.hsnSac}</Text>
          <Text style={[s.td, s.right, { width: INV_COL.qty }]}>{`${l.qty} ${l.uom}`.trim()}</Text>
          <Text style={[s.td, s.right, { width: INV_COL.rate }]}>{plain(l.ratePaise)}</Text>
          <Text style={[s.td, s.right, { width: INV_COL.disc }]}>{l.discountPct}</Text>
          <Text style={[s.td, s.right, { width: INV_COL.gst }]}>{l.gstPct}</Text>
          <Text style={[s.td, s.right, { width: INV_COL.taxable }]}>{plain(l.taxablePaise)}</Text>
        </View>
      ))}
    </View>
  );
}

function SalesOrderLines({ lines }: { lines: PdfLine[] }) {
  const h = [
    ["Sl", SO_COL.no],
    ["Description", SO_COL.desc],
    ["HSN / SAC", SO_COL.hsn],
    ["Due on", SO_COL.due],
    ["Quantity", SO_COL.qty],
    ["Rate", SO_COL.rate],
    ["Disc %", SO_COL.disc],
    ["GST %", SO_COL.gst],
    ["Taxable value", SO_COL.taxable],
  ] as const;
  return (
    <View style={{ marginTop: 6 }}>
      <View style={s.tr} fixed>
        {h.map(([t, w]) => (
          <Text key={t} style={[s.th, { width: w }, ["Quantity", "Rate", "Disc %", "GST %", "Taxable value"].includes(t) ? s.right : {}]}>
            {t}
          </Text>
        ))}
      </View>
      {lines.map((l) => (
        <View key={l.no} style={s.tr} wrap={false}>
          <Text style={[s.td, { width: SO_COL.no }]}>{l.no}</Text>
          <Text style={[s.td, { width: SO_COL.desc }]}>{l.description}</Text>
          <Text style={[s.td, { width: SO_COL.hsn }]}>{l.hsnSac}</Text>
          <Text style={[s.td, { width: SO_COL.due }]}>{l.dueOn ? formatDate(l.dueOn) : ""}</Text>
          <Text style={[s.td, s.right, { width: SO_COL.qty }]}>{`${l.qty} ${l.uom}`.trim()}</Text>
          <Text style={[s.td, s.right, { width: SO_COL.rate }]}>{plain(l.ratePaise)}</Text>
          <Text style={[s.td, s.right, { width: SO_COL.disc }]}>{l.discountPct}</Text>
          <Text style={[s.td, s.right, { width: SO_COL.gst }]}>{l.gstPct}</Text>
          <Text style={[s.td, s.right, { width: SO_COL.taxable }]}>{plain(l.taxablePaise)}</Text>
        </View>
      ))}
    </View>
  );
}

function TotalRow({ label, paise, bold }: { label: string; paise: number; bold?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 1.5 }}>
      <Text style={bold ? { fontWeight: 600 } : undefined}>{label}</Text>
      <Money paise={paise} bold={bold} />
    </View>
  );
}

function TotalsBox({ t, mode }: { t: PdfTotals; mode: "CGST_SGST" | "IGST" }) {
  return (
    <View style={{ width: "46%", marginLeft: "auto", marginTop: 4 }} wrap={false}>
      <TotalRow label="Total before discount" paise={t.subtotalPaise} />
      {t.discountPaise ? <TotalRow label="Less: discount" paise={-t.discountPaise} /> : null}
      <TotalRow label="Taxable value" paise={t.taxablePaise} />
      {mode === "IGST" ? (
        <TotalRow label="IGST" paise={t.igstPaise} />
      ) : (
        <>
          <TotalRow label="CGST" paise={t.cgstPaise} />
          <TotalRow label="SGST" paise={t.sgstPaise} />
        </>
      )}
      {t.roundOffPaise ? <TotalRow label="Round off" paise={t.roundOffPaise} /> : null}
      <View style={{ borderTopWidth: 0.8, borderTopColor: LINE, marginTop: 2, paddingTop: 2 }}>
        <TotalRow label="Grand total" paise={t.grandPaise} bold />
      </View>
    </View>
  );
}

function TaxTable({ m }: { m: InvoicePdfModel }) {
  const igst = m.taxMode === "IGST";
  const cols = igst ? ["HSN / SAC", "Taxable value", "IGST %", "IGST", "Total tax"] : ["HSN / SAC", "Taxable value", "CGST %", "CGST", "SGST %", "SGST", "Total tax"];
  const w = `${100 / cols.length}%`;
  return (
    <View style={{ marginTop: 8 }} wrap={false}>
      <Text style={s.lab}>Tax summary</Text>
      <View style={s.tr}>
        {cols.map((c) => (
          <Text key={c} style={[s.th, { width: w }, c === "HSN / SAC" ? {} : s.right]}>
            {c}
          </Text>
        ))}
      </View>
      {m.summary.map((r) => {
        const rate = String(r.gstPct);
        const half = String(r.gstPct / 2);
        const cells = igst ? [r.hsnSac, plain(r.taxablePaise), rate, plain(r.igstPaise), plain(r.igstPaise)] : [r.hsnSac, plain(r.taxablePaise), half, plain(r.cgstPaise), half, plain(r.sgstPaise), plain(r.cgstPaise + r.sgstPaise)];
        return (
          <View key={`${r.hsnSac}|${r.gstPct}`} style={s.tr}>
            {cells.map((c, i) => (
              <Text key={i} style={[s.td, { width: w }, i === 0 ? {} : s.right]}>
                {c}
              </Text>
            ))}
          </View>
        );
      })}
    </View>
  );
}

/** Code 128 drawn as bars (lib/invoicing/code128.ts): no image and no font, so it prints crisp at any size. */
function Barcode({ text, maxWidth }: { text: string; maxWidth: number }) {
  const { bars, modules } = code128Bars(text);
  const unit = Math.min(0.6, maxWidth / modules);
  const width = modules * unit;
  return (
    <Svg width={width} height={28} viewBox={`0 0 ${modules} 1`} preserveAspectRatio="none">
      {bars.map(([x, w]) => (
        <Rect key={x} x={x} y={0} width={w} height={1} fill="#000000" />
      ))}
    </Svg>
  );
}

function Einvoice({ e }: { e: EinvoiceBlock }) {
  // Nothing at all while the details are empty: a proforma, or a registered buyer whose IRN has not been typed in yet.
  if (e.state === "NOT_APPLICABLE" || e.state === "NOT_ENTERED") return null;
  if (e.state !== "ENTERED") {
    return (
      <View style={[s.cell, { marginTop: 6 }]} wrap={false}>
        <Text style={{ fontWeight: 600 }}>{e.text}</Text>
      </View>
    );
  }
  return (
    <View style={[s.cell, { marginTop: 6, flexDirection: "row", justifyContent: "space-between" }]} wrap={false}>
      <View style={{ flex: 1, paddingRight: 8 }}>
        <Text style={s.lab}>E-invoice</Text>
        <Fact l="IRN" v={e.irn} />
        <Fact l="Ack no" v={e.ackNo} />
        <Fact l="Ack date" v={e.ackAt} />
        {e.barcodeText ? (
          <View style={{ marginTop: 3 }}>
            <Barcode text={e.barcodeText} maxWidth={330} />
          </View>
        ) : null}
      </View>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
      {e.qr ? <Image src={e.qr} style={{ width: 86, height: 86 }} /> : null}
    </View>
  );
}

function Pictures({ p, label, org }: { p: PdfPictures; label: string; org: string }) {
  return (
    <View style={{ width: "50%", alignItems: "flex-end" }} wrap={false}>
      <Text style={{ fontWeight: 600 }}>{`For ${org}`}</Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end", minHeight: 46, marginTop: 2 }}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {p.seal ? <Image src={p.seal} style={{ width: 46, height: 46, objectFit: "contain", marginRight: 6 }} /> : null}
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {p.signature ? <Image src={p.signature} style={{ width: 90, height: 40, objectFit: "contain" }} /> : null}
      </View>
      <Text>{label}</Text>
    </View>
  );
}

const Mark = ({ text }: { text: "DRAFT" | "CANCELLED" | null }) => (text ? <Text fixed style={s.mark}>{text}</Text> : null);

function InvoicePage({ m, copy }: { m: InvoicePdfModel; copy: string }) {
  const tax = m.title !== "Proforma Invoice";
  const note = m.refInvoice != null;
  return (
    <Page size="A4" style={s.page}>
      <Mark text={m.mark} />
      <View style={s.top} fixed>
        <Text style={s.title}>{m.title.toUpperCase()}</Text>
        {copy ? <Text style={s.copy}>{copy}</Text> : null}
      </View>
      <OrgHead org={m.org} logo={m.pictures.logo} />
      <View style={s.grid2}>
        <Box w="50%">
          <Fact l={m.numberLabel} v={m.number || "(draft)"} />
          <Fact l="Against invoice" v={m.refInvoice ? `${m.refInvoice.number} dated ${formatDate(m.refInvoice.date)}` : null} />
          <Fact l="Date" v={formatDate(m.date)} />
          <Fact l="Due date" v={m.dueDate ? `${formatDate(m.dueDate)} (${m.creditDays} days)` : null} />
          <Fact l="Sales order" v={m.salesOrderNumber} />
          <Fact l="Place of supply" v={m.placeOfSupply} />
        </Box>
        <Box w="50%">
          <Fact l="Buyer's order" v={`${m.buyerRef}${m.buyerRefDate ? ` dated ${formatDate(m.buyerRefDate)}` : ""}`} />
          <Fact l="Our reference" v={m.internalRef ? `${m.internalRef}${m.internalRefDate ? ` dated ${formatDate(m.internalRefDate)}` : ""}` : null} />
          <Fact l="Kind attention" v={m.kindAttention} />
          <Fact l="E-way bill" v={m.ewayLine} />
          <Fact l="Transport" v={m.transportMode} />
        </Box>
      </View>
      <View style={s.grid2}>
        <Party title="Invoice to (bill to)" p={m.billTo} />
        <Party title="Consignee (ship to)" p={m.shipTo} />
      </View>
      <InvoiceLines lines={m.lines} />
      <TotalsBox t={m.totals} mode={m.taxMode} />
      <View style={{ marginTop: 6 }} wrap={false}>
        <Text style={s.lab}>Amount in words</Text>
        <Text style={{ fontWeight: 600 }}>{m.words}</Text>
      </View>
      {tax ? <TaxTable m={m} /> : null}
      <Einvoice e={m.einvoice} />
      {m.taxNote ? <Text style={{ marginTop: 6 }}>{m.taxNote}</Text> : null}
      {m.paymentTerms || m.deliveryTerms || m.notes ? (
        <View style={{ marginTop: 6 }} wrap={false}>
          <Fact l="Payment terms" v={m.paymentTerms} />
          <Fact l="Delivery terms" v={m.deliveryTerms} />
          <Fact l={note ? "Reason" : "Notes"} v={m.notes} />
        </View>
      ) : null}
      <View style={[s.grid2, { marginTop: 8 }]} wrap={false}>
        <View style={{ width: "50%", paddingRight: 8 }}>
          {m.bank.accountNo ? (
            <>
              <Text style={s.lab}>Bank details</Text>
              <Fact l="Account name" v={m.bank.accountName} />
              <Fact l="Bank" v={[m.bank.bankName, m.bank.branch].filter(Boolean).join(", ")} />
              <Fact l="Account no" v={m.bank.accountNo} />
              <Fact l="IFSC" v={m.bank.ifsc} />
            </>
          ) : null}
          {m.declaration ? (
            <View style={{ marginTop: 4 }}>
              <Text style={s.lab}>Declaration</Text>
              <Text>{m.declaration}</Text>
            </View>
          ) : null}
          {m.certificate ? (
            <View style={{ marginTop: 4 }}>
              <Text style={s.lab}>Certificate</Text>
              <Text>{m.certificate}</Text>
            </View>
          ) : null}
        </View>
        <Pictures p={m.pictures} label={m.signatoryLabel} org={m.org.name} />
      </View>
      <Text style={s.footer} fixed>
        {[m.computerGenerated, m.footerLine].filter(Boolean).join("  ·  ")}
      </Text>
    </Page>
  );
}

/** The tax invoice, proforma invoice, credit or debit note as a PDF: one page set per copy (Original / Duplicate / Triplicate, as set in Settings > Invoicing). */
export function InvoicePdf({ model }: { model: InvoicePdfModel }) {
  registerFonts();
  return (
    <Document title={`${model.title} ${model.number}`.trim()}>
      {model.copies.map((c, i) => (
        <InvoicePage key={i} m={model} copy={c} />
      ))}
    </Document>
  );
}

export function SalesOrderPdf({ model: m }: { model: SalesOrderPdfModel }) {
  registerFonts();
  return (
    <Document title={`Sales order ${m.number}`.trim()}>
      <Page size="A4" style={s.page}>
        <Mark text={m.mark} />
        <View style={s.top} fixed>
          <Text style={s.title}>SALES ORDER</Text>
        </View>
        <OrgHead org={m.org} logo={m.pictures.logo} />
        <View style={s.grid2}>
          <Box w="50%">
            <Fact l="Sales order no" v={m.number || "(draft)"} />
            <Fact l="Date" v={formatDate(m.date)} />
            <Fact l="Quotation" v={m.quotationNo} />
            <Fact l="Place of supply" v={m.placeOfSupply} />
            <Fact l="Kind attention" v={m.kindAttention} />
          </Box>
          <Box w="50%">
            <Fact l="Buyer's order" v={m.poNumber ? `${m.poNumber}${m.poDate ? ` dated ${formatDate(m.poDate)}` : ""}` : null} />
            <Fact l="PO amount" v={m.poAmountPaise == null ? null : `Rs ${plain(m.poAmountPaise)}`} />
            <Fact l="Other reference" v={m.otherReference} />
            <Fact l="Dispatch through" v={m.dispatchThrough} />
            <Fact l="Destination" v={m.destination} />
          </Box>
        </View>
        <View style={s.grid2}>
          <Party title="Buyer (bill to)" p={m.billTo} />
          <Party title="Consignee (ship to)" p={m.shipTo} />
        </View>
        <SalesOrderLines lines={m.lines} />
        <TotalsBox t={m.totals} mode={m.taxMode} />
        <View style={{ marginTop: 6 }} wrap={false}>
          <Text style={s.lab}>Amount in words</Text>
          <Text style={{ fontWeight: 600 }}>{m.words}</Text>
        </View>
        {m.taxNote ? <Text style={{ marginTop: 6 }}>{m.taxNote}</Text> : null}
        {m.paymentTerms || m.deliveryTerms || m.narration ? (
          <View style={{ marginTop: 6 }} wrap={false}>
            <Fact l="Payment terms" v={m.paymentTerms} />
            <Fact l="Delivery terms" v={m.deliveryTerms} />
            <Fact l="Narration" v={m.narration} />
          </View>
        ) : null}
        <View style={[s.grid2, { marginTop: 10 }]} wrap={false}>
          <View style={{ width: "50%" }} />
          <Pictures p={m.pictures} label={m.signatoryLabel} org={m.org.name} />
        </View>
        <Text style={s.footer} fixed>
          {[m.computerGenerated, m.footerLine].filter(Boolean).join("  ·  ")}
        </Text>
      </Page>
    </Document>
  );
}
