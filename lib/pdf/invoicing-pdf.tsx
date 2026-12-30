import React from "react";
import { Document, Image, Page, Rect, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import { code128Bars } from "@/lib/invoicing/code128";
import type { TaxSummaryRow } from "@/lib/invoicing/calc";
import type { ReceiptPdfModel } from "@/lib/invoicing/receipt-model";
import { pdfDate, type EinvoiceBlock, type InvoicePdfModel, type PdfLine, type PdfOrg, type PdfPictures, type PdfTotals, type SalesOrderPdfModel } from "@/lib/invoicing/pdf-model";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { breakLongWords } from "./break-long-words";
import { registerFonts } from "./quotation-pdf";

/**
 * The layout follows the paper forms ACDRI already uses: a frame round the page, the title centred in a bar across the top, the institute
 * and the two parties stacked on the left, the document's boxes on the right, then the lines, the totals and the signature.
 *
 * Borders: ONE rule, so no line is ever drawn twice. The frame draws the outer edge of the page; every row and every cell draws only its own
 * bottom edge and (when another cell follows it) its right edge. Never give a cell all four borders.
 */
export const FRAME = 14;
/** The footer band inside the frame (the page number is stamped into it afterwards: lib/pdf/page-numbers.ts). */
export const FOOTER = 18;
export const RULE = 0.5;
/** The size of the text in the line table (also used to cut a long word to fit its column). */
const TD_SIZE = 8;
/** Where the page number goes: inside the footer band, 6 points from the frame on the right, on the band's text line. */
export const FOOTER_STAMP = { fromRight: FRAME + 6, fromBottom: FRAME + 6 };

const LINE = "#222222";
const MUTED = "#475569";

const s = StyleSheet.create({
  page: { fontFamily: "Outfit", fontFeatureSettings: { liga: false }, fontSize: 8.5, color: "#0F172A", paddingTop: FRAME, paddingHorizontal: FRAME, paddingBottom: FRAME + FOOTER, lineHeight: 1.3 },
  frame: { position: "absolute", top: FRAME, left: FRAME, right: FRAME, bottom: FRAME, borderWidth: RULE, borderColor: LINE },
  rule: { borderBottomWidth: RULE, borderColor: LINE },
  vr: { borderRightWidth: RULE, borderColor: LINE },
  title: { fontSize: 13, fontWeight: 600, letterSpacing: 0.6, textAlign: "center" },
  copy: { fontSize: 8, fontWeight: 600, textAlign: "right" },
  orgName: { fontSize: 11.5, fontWeight: 600, marginBottom: 1 },
  small: { fontSize: 7.5, color: MUTED },
  lab: { fontSize: 7, color: MUTED },
  bold: { fontWeight: 600 },
  field: { flexGrow: 1, flexBasis: 0, padding: 4, minHeight: 27 },
  th: { fontWeight: 600, fontSize: 7.5, textAlign: "center" },
  td: { fontSize: TD_SIZE },
  right: { textAlign: "right" },
  mark: { position: "absolute", top: 330, left: 60, fontSize: 80, fontWeight: 600, color: "#E2E8F0", transform: "rotate(-30deg)" },
  footer: { position: "absolute", bottom: FRAME, left: FRAME, right: FRAME, height: FOOTER, borderTopWidth: RULE, borderColor: LINE, justifyContent: "center", paddingHorizontal: 150 },
  footerText: { fontSize: 7, color: MUTED, textAlign: "center" },
});

const plain = (paise: number) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);

// ---- Building blocks ------------------------------------------------------------------------------------------------------------------

/**
 * Blocks stacked in a column, each closed by a line. The last one stretches, so the column ends level with the one next to it. (A stretching
 * child needs a parent whose height is already known: here the parent is a column of a row, which has the height of its taller column. The
 * `flex: 1` shorthand would collapse in a column of unknown height; `flexGrow` does not.)
 */
function Stack({ children }: { children: React.ReactNode }) {
  const items = React.Children.toArray(children);
  return (
    <>
      {items.map((c, i) => (
        <View key={i} style={i === items.length - 1 ? [s.rule, { flexGrow: 1 }] : s.rule}>
          {c}
        </View>
      ))}
    </>
  );
}

/** Two columns side by side; the left one has a line on its right. */
function Split({ left, right, at = "52%" }: { left: React.ReactNode; right: React.ReactNode; at?: string }) {
  return (
    <View style={{ flexDirection: "row" }} wrap={false}>
      <View style={[s.vr, { width: at }]}>
        <Stack>{left}</Stack>
      </View>
      <View style={{ flexGrow: 1, flexBasis: 0 }}>
        <Stack>{right}</Stack>
      </View>
    </View>
  );
}

interface Field {
  label: string;
  value?: string | null;
  bold?: boolean;
}

/** One or two boxes in a row, each with a small label over its value. A box stays (empty) when it has no value, as on the paper form. */
function Fields({ items }: { items: Field[] }) {
  return (
    <View style={{ flexDirection: "row", flexGrow: 1 }}>
      {items.map((f, i) => (
        <View key={f.label} style={i < items.length - 1 ? [s.field, s.vr] : s.field}>
          <Text style={s.lab}>{f.label}</Text>
          <Text style={f.bold ? s.bold : undefined}>{f.value || " "}</Text>
        </View>
      ))}
    </View>
  );
}

/** A label and its value on one line, left aligned. Nothing at all when there is no value. */
function Fact({ l, v, w = 78 }: { l: string; v: string | null | undefined; w?: number }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: "row", marginBottom: 1 }}>
      <Text style={{ width: w, color: MUTED }}>{l}</Text>
      <Text style={{ flexGrow: 1, flexBasis: 0 }}>{v}</Text>
    </View>
  );
}

function Party({ title, p }: { title: string; p: InvoiceParty }) {
  const address = [...p.addressLines, [p.city, p.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return (
    <View style={{ padding: 5, flexGrow: 1 }}>
      <Text style={s.lab}>{title}</Text>
      <Text style={s.bold}>{p.name}</Text>
      {address ? <Text>{address}</Text> : null}
      {p.stateName ? <Text>{`State: ${p.stateName}${p.stateCode ? ` (${p.stateCode})` : ""}`}</Text> : null}
      {p.gstin ? <Text>{`GSTIN: ${p.gstin}`}</Text> : null}
      {p.pan ? <Text>{`PAN: ${p.pan}`}</Text> : null}
    </View>
  );
}

/** The institute's name and details (the logo has its own place: the header). */
function OrgBlock({ org }: { org: PdfOrg }) {
  return (
    <View style={{ padding: 5, flexGrow: 1 }}>
      {org.isoLine ? <Text style={s.small}>{org.isoLine}</Text> : null}
      <Text style={s.orgName}>{org.name}</Text>
      {org.address ? <Text>{org.address}</Text> : null}
      {org.letterhead ? <Text style={s.small}>{org.letterhead}</Text> : null}
      <Text style={s.small}>
        {[org.gstin ? `GSTIN: ${org.gstin}` : "", org.pan ? `PAN: ${org.pan}` : "", org.cin ? `CIN: ${org.cin}` : "", org.homeStateName ? `State: ${org.homeStateName}` : ""].filter(Boolean).join("   ")}
      </Text>
      <Text style={s.small}>{[org.phone, org.email, org.website].filter(Boolean).join("   ")}</Text>
    </View>
  );
}

/** The title bar: the title centred across the page; on an invoice the name of the copy at the right ("Original for Recipient"). */
function TitleBar({ title, copy, logo }: { title: string; copy?: string; logo?: string | null }) {
  return (
    <View style={[s.rule, { flexDirection: "row", alignItems: "center", paddingVertical: 4 }]} fixed>
      <View style={{ width: 120, paddingLeft: 6 }}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {logo ? <Image src={logo} style={{ width: 70, height: 36, objectFit: "contain", objectPositionX: 0 }} /> : null}
      </View>
      <View style={{ flexGrow: 1, flexBasis: 0 }}>
        <Text style={s.title}>{title}</Text>
      </View>
      <View style={{ width: 120, paddingRight: 6 }}>{copy ? <Text style={s.copy}>{copy}</Text> : null}</View>
    </View>
  );
}

// ---- Lines ------------------------------------------------------------------------------------------------------------------------

interface Col {
  head: string;
  w: string;
  align?: "right";
  /** Free text that can hold a long word with no spaces (a part number): cut onto lines that fit, so it never runs into the next column (#68). */
  wrapLong?: boolean;
  of: (l: PdfLine) => string;
}

/** The width of the table, and of a cell's text: the page less the frame on both sides, the column's share of it, less the cell's padding and its rule. */
const TABLE_WIDTH = 595.28 - 2 * FRAME;
const CELL_PADDING = 3 * 2;
const cellTextWidth = (col: Col) => (parseFloat(col.w) / 100) * TABLE_WIDTH - CELL_PADDING - 2 * RULE - 0.5;

const COLS_INVOICE: Col[] = [
  { head: "S.N", w: "4.5%", of: (l) => String(l.no) },
  { head: "Particulars", w: "33%", wrapLong: true, of: (l) => l.description },
  { head: "HSN / SAC", w: "10%", of: (l) => l.hsnSac },
  { head: "UOM", w: "7%", of: (l) => l.uom },
  { head: "Qty", w: "8%", align: "right", of: (l) => l.qty },
  { head: "Unit price", w: "11%", align: "right", of: (l) => plain(l.ratePaise) },
  { head: "Disc %", w: "6.5%", align: "right", of: (l) => l.discountPct },
  { head: "Tax %", w: "6%", align: "right", of: (l) => l.gstPct },
  { head: "Taxable value", w: "14%", align: "right", of: (l) => plain(l.taxablePaise) },
];

const COLS_ORDER: Col[] = [
  { head: "S.N", w: "4.5%", of: (l) => String(l.no) },
  { head: "Particulars", w: "30%", wrapLong: true, of: (l) => l.description },
  { head: "HSN / SAC", w: "9%", of: (l) => l.hsnSac },
  { head: "Due on", w: "10%", of: (l) => (l.dueOn ? pdfDate(l.dueOn) : "") },
  { head: "Qty", w: "8%", align: "right", of: (l) => l.qty },
  { head: "UOM", w: "7%", of: (l) => l.uom },
  { head: "Unit price", w: "10%", align: "right", of: (l) => plain(l.ratePaise) },
  { head: "Disc %", w: "5.5%", align: "right", of: (l) => l.discountPct },
  { head: "Tax %", w: "5%", align: "right", of: (l) => l.gstPct },
  { head: "Taxable value", w: "11%", align: "right", of: (l) => plain(l.taxablePaise) },
];

function Cell({ col, last, children, head }: { col: Col; last: boolean; children: string; head?: boolean }) {
  return (
    <View style={[{ width: col.w, paddingVertical: 3, paddingHorizontal: 3 }, last ? {} : s.vr]}>
      <Text style={head ? s.th : col.align === "right" ? [s.td, s.right] : s.td}>{col.wrapLong && !head ? breakLongWords(children, TD_SIZE, cellTextWidth(col)) : children}</Text>
    </View>
  );
}

/** The lines, then (when `total` is given) the TOTAL row with the total quantity. No filler rows: the table is as long as the lines are. */
function LinesTable({ cols, lines, total }: { cols: Col[]; lines: PdfLine[]; total?: { qty: string | null; under: string } }) {
  const last = cols.length - 1;
  return (
    <View>
      <View style={[s.rule, { flexDirection: "row" }]} fixed>
        {cols.map((c, i) => (
          <Cell key={c.head} col={c} last={i === last} head>
            {c.head}
          </Cell>
        ))}
      </View>
      {lines.map((l) => (
        <View key={l.no} style={[s.rule, { flexDirection: "row" }]} wrap={false}>
          {cols.map((c, i) => (
            <Cell key={c.head} col={c} last={i === last}>
              {c.of(l)}
            </Cell>
          ))}
        </View>
      ))}
      {total ? (
        <View style={[s.rule, { flexDirection: "row" }]} wrap={false}>
          {cols.map((c, i) => (
            <View key={c.head} style={[{ width: c.w, paddingVertical: 3, paddingHorizontal: 3 }, i === last ? {} : s.vr]}>
              <Text style={[s.td, s.bold, c.align === "right" ? s.right : {}]}>{c.head === total.under ? "TOTAL" : c.head === "Qty" ? (total.qty ?? "") : ""}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ---- Totals -----------------------------------------------------------------------------------------------------------------------

/** The one GST rate every line has, or null when the rates differ ("CGST 9 %" names the rate; with several rates the label stays plain). */
function sharedRate(lines: PdfLine[]): number | null {
  const rates = new Set(lines.map((l) => Number(l.gstPct)));
  return rates.size === 1 ? [...rates][0] : null;
}

/** The GST tax summary under the lines (by rate and HSN/SAC). Only drawn when Settings > Invoicing says so. */
function TaxSummaryTable({ rows, mode }: { rows: TaxSummaryRow[]; mode: "CGST_SGST" | "IGST" }) {
  const heads = mode === "IGST" ? ["HSN/SAC", "Taxable value", "Rate", "IGST", "Total tax"] : ["HSN/SAC", "Taxable value", "Rate", "CGST", "SGST", "Total tax"];
  const cells = (r: TaxSummaryRow): string[] =>
    mode === "IGST" ? [r.hsnSac || "-", plain(r.taxablePaise), `${r.gstPct}%`, plain(r.igstPaise), plain(r.igstPaise)] : [r.hsnSac || "-", plain(r.taxablePaise), `${r.gstPct}%`, plain(r.cgstPaise), plain(r.sgstPaise), plain(r.cgstPaise + r.sgstPaise)];
  return (
    <View style={s.rule} wrap={false}>
      <View style={{ flexDirection: "row", paddingVertical: 3, paddingHorizontal: 5 }}>
        {heads.map((h) => (
          <Text key={h} style={[s.th, { flexGrow: 1, flexBasis: 0 }]}>
            {h}
          </Text>
        ))}
      </View>
      {rows.map((r, i) => (
        <View key={`${r.hsnSac}-${r.gstPct}-${i}`} style={{ flexDirection: "row", paddingVertical: 1.5, paddingHorizontal: 5 }}>
          {cells(r).map((c, j) => (
            <Text key={j} style={[s.td, { flexGrow: 1, flexBasis: 0, textAlign: j === 0 ? "left" : "right" }]}>
              {c}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

function TotalLine({ label, paise, bold, last }: { label: string; paise: number; bold?: boolean; last?: boolean }) {
  return (
    <View style={[{ flexDirection: "row" }, last ? {} : s.rule]}>
      <View style={[s.vr, { flexGrow: 1, flexBasis: 0, padding: 3 }]}>
        <Text style={[s.right, bold ? s.bold : {}]}>{label}</Text>
      </View>
      <View style={{ width: "38%", padding: 3 }}>
        <Text style={[s.right, bold ? s.bold : {}]}>{`${paise < 0 ? "- " : ""}${plain(Math.abs(paise))}`}</Text>
      </View>
    </View>
  );
}

function TotalsGrid({ t, mode, lines }: { t: PdfTotals; mode: "CGST_SGST" | "IGST"; lines: PdfLine[] }) {
  const r = sharedRate(lines);
  const full = r == null ? "" : ` ${r} %`;
  const half = r == null ? "" : ` ${r / 2} %`;
  const rows: { label: string; paise: number; bold?: boolean }[] = [];
  if (t.discountPaise) rows.push({ label: "Total before discount", paise: t.subtotalPaise }, { label: "Less: discount", paise: -t.discountPaise });
  rows.push({ label: "Total taxable value", paise: t.taxablePaise });
  if (mode === "IGST") rows.push({ label: `IGST${full}`, paise: t.igstPaise });
  else rows.push({ label: `CGST${half}`, paise: t.cgstPaise }, { label: `SGST${half}`, paise: t.sgstPaise });
  if (t.roundOffPaise) rows.push({ label: "Round off", paise: t.roundOffPaise });
  rows.push({ label: "GRAND TOTAL", paise: t.grandPaise, bold: true });
  return (
    <View>
      {rows.map((r, i) => (
        <TotalLine key={r.label} label={r.label} paise={r.paise} bold={r.bold} last={i === rows.length - 1} />
      ))}
    </View>
  );
}

// ---- E-invoice --------------------------------------------------------------------------------------------------------------------

/** Code 128 drawn as bars (lib/invoicing/code128.ts): no image and no font, so it prints crisp at any size. */
function Barcode({ text, maxWidth }: { text: string; maxWidth: number }) {
  const { bars, modules } = code128Bars(text);
  const unit = Math.min(0.6, maxWidth / modules);
  const width = modules * unit;
  return (
    <Svg width={width} height={30} viewBox={`0 0 ${modules} 1`} preserveAspectRatio="none">
      {bars.map(([x, w]) => (
        <Rect key={x} x={x} y={0} width={w} height={1} fill="#000000" />
      ))}
    </Svg>
  );
}

/** The top right box of an invoice: the signed QR code (once the e-invoice details are typed in) and the institute's logo. */
function HeaderPictures({ qr, logo }: { qr: string | null; logo: string | null }) {
  if (!qr && !logo) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, paddingVertical: 6, minHeight: 78 }}>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
      {qr ? <Image src={qr} style={{ width: 70, height: 70 }} /> : <View />}
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
      {logo ? <Image src={logo} style={{ width: 90, height: 60, objectFit: "contain" }} /> : <View />}
    </View>
  );
}

/** The two lines under the QR code. Only when the details were typed in: nothing is made up. */
function AckLine({ e }: { e: EinvoiceBlock }) {
  if (e.state !== "ENTERED" || (!e.ackNo && !e.ackAt)) return null;
  return (
    <View style={{ padding: 4, flexDirection: "row", justifyContent: "center" }}>
      <Text>{[e.ackNo ? `ACK NO : ${e.ackNo}` : "", e.ackAt ? `ACK DT : ${e.ackAt}` : ""].filter(Boolean).join("     ")}</Text>
    </View>
  );
}

/** The IRN with its barcode, at the bottom of the page. Nothing while the details are empty (a proforma, or an IRN not typed in yet). */
function IrnBlock({ e }: { e: EinvoiceBlock }) {
  if (e.state === "NOT_APPLICABLE" || e.state === "NOT_ENTERED") return null;
  if (e.state === "UNREGISTERED") {
    return (
      <View style={{ borderTopWidth: RULE, borderColor: LINE, padding: 6 }} wrap={false}>
        <Text style={s.bold}>{e.text}</Text>
      </View>
    );
  }
  return (
    <View style={{ borderTopWidth: RULE, borderColor: LINE, flexDirection: "row", alignItems: "center", paddingVertical: 6, paddingHorizontal: 8 }} wrap={false}>
      <Text style={[s.bold, { width: 34 }]}>IRN :</Text>
      <View style={{ flexGrow: 1, flexBasis: 0, alignItems: "center" }}>
        {e.barcodeText ? <Barcode text={e.barcodeText} maxWidth={420} /> : null}
        <Text style={[s.bold, { fontSize: 8, marginTop: 2 }]}>{e.irn}</Text>
      </View>
    </View>
  );
}

// ---- Bottom of the sheet ----------------------------------------------------------------------------------------------------------

function SignBox({ p, label, org }: { p: PdfPictures; label: string; org: string }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 0, padding: 5, alignItems: "center", justifyContent: "space-between", minHeight: 78 }}>
      <Text style={s.bold}>{`For ${org}`}</Text>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
      {p.signature ? <Image src={p.signature} style={{ width: 90, height: 38, objectFit: "contain" }} /> : <View style={{ height: 38 }} />}
      <Text>{label}</Text>
    </View>
  );
}

const Mark = ({ text }: { text: "DRAFT" | "CANCELLED" | null }) => (text ? <Text fixed style={s.mark}>{text}</Text> : null);

/** The frame round the page and the band at the bottom with the "computer generated" line (the page number is stamped into it later). */
function Chrome({ line }: { line: string }) {
  return (
    <>
      <View fixed style={s.frame} />
      <View fixed style={s.footer}>
        <Text style={s.footerText}>{line}</Text>
      </View>
    </>
  );
}

const footerLine = (m: { computerGenerated: string; footerLine: string }) => [m.computerGenerated, m.footerLine].filter(Boolean).join("  ·  ");

// ---- The invoice, proforma invoice, credit and debit note -------------------------------------------------------------------------

function InvoicePage({ m, copy }: { m: InvoicePdfModel; copy: string }) {
  const note = m.refInvoice != null;
  const e = m.einvoice;
  const qr = e.state === "ENTERED" ? e.qr : null;
  const dated = (d: string | null) => (d ? pdfDate(d) : "");
  const buyerDate = m.buyerRefDate ? pdfDate(m.buyerRefDate) : "";
  /** Boxes that belong to a setting (transport, place of supply) are left out, not printed empty, when the setting is off. */
  const only = (items: (Field | null)[]): Field[] => items.filter((f): f is Field => f !== null);
  const place = only([m.transportMode ? { label: "Transport Mode", value: m.transportMode } : null, m.placeOfSupply ? { label: "Place of Supply", value: m.placeOfSupply } : null]);
  // The sales order number is the usual "our reference": print it once.
  const order = only([m.salesOrderNumber && m.salesOrderNumber !== m.internalRef ? { label: "Sales order", value: m.salesOrderNumber } : null, m.dueDate ? { label: "Due date", value: `${pdfDate(m.dueDate)} (${m.creditDays} days)` } : null]);
  return (
    <Page size="A4" style={s.page}>
      <Chrome line={footerLine(m)} />
      <Mark text={m.mark} />
      <TitleBar title={m.title.toUpperCase()} copy={copy} />
      <Split
        left={[
          <OrgBlock key="org" org={m.org} />,
          <Party key="bill" title="Bill to party" p={m.billTo} />,
          <Party key="ship" title="Ship to party" p={m.shipTo} />,
        ]}
        right={[
          <HeaderPictures key="pic" qr={qr} logo={m.pictures.logo} />,
          <AckLine key="ack" e={e} />,
          m.ewayNo ? <Fields key="eway" items={[{ label: "Eway No", value: m.ewayNo }, { label: "Eway Date", value: m.ewayDate }]} /> : null,
          <Fields key="no" items={[{ label: m.numberLabel, value: m.number || "(draft)", bold: true }, { label: "Dated", value: pdfDate(m.date), bold: true }]} />,
          note ? <Fields key="ref" items={[{ label: "Against invoice", value: m.refInvoice?.number }, { label: "Invoice date", value: dated(m.refInvoice?.date ?? null) }]} /> : null,
          <Fields key="buyer" items={[{ label: "Buyer's Ref / Order No", value: m.buyerRef }, { label: "Ref / Order Date", value: buyerDate }]} />,
          place.length ? <Fields key="place" items={place} /> : null,
          order.length ? <Fields key="so" items={order} /> : null,
          m.internalRef ? <Fields key="int" items={[{ label: "Our ref no", value: m.internalRef }, { label: "Our ref date", value: dated(m.internalRefDate) }]} /> : null,
          m.kindAttention ? <Fields key="kind" items={[{ label: "Kind attention", value: m.kindAttention }]} /> : null,
        ]}
      />
      <LinesTable cols={COLS_INVOICE} lines={m.lines} total={{ qty: m.totalQty, under: "UOM" }} />
      {m.showSummary && m.summary.length ? <TaxSummaryTable rows={m.summary} mode={m.taxMode} /> : null}
      <View style={[s.rule, { flexDirection: "row" }]} wrap={false}>
        <View style={[s.vr, { width: "58%", padding: 5 }]}>
          {m.declaration ? (
            <View style={{ marginBottom: 4 }}>
              <Text style={s.bold}>Declaration</Text>
              <Text>{m.declaration}</Text>
            </View>
          ) : null}
          <Fact l="Payment terms" v={m.paymentTerms} />
          <Fact l="Delivery terms" v={m.deliveryTerms} />
          <Fact l={note ? "Reason" : "Notes"} v={m.notes} />
          {m.taxNote ? <Text style={{ marginTop: 3 }}>{m.taxNote}</Text> : null}
          <View style={{ marginTop: 5 }}>
            <Text style={s.bold}>Amount (in words)</Text>
            <Text style={s.bold}>{m.words}</Text>
          </View>
        </View>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <TotalsGrid t={m.totals} mode={m.taxMode} lines={m.lines} />
        </View>
      </View>
      <View style={[s.rule, { flexDirection: "row" }]} wrap={false}>
        <View style={[s.vr, { width: "58%", flexDirection: "row", alignItems: "center", padding: 5 }]}>
          <View style={{ flexGrow: 1, flexBasis: 0 }}>
            {m.bank.accountNo ? (
              <>
                <Text style={s.bold}>Bank details</Text>
                <Fact l="Account name" v={m.bank.accountName} w={66} />
                <Fact l="Bank" v={[m.bank.bankName, m.bank.branch].filter(Boolean).join(", ")} w={66} />
                <Fact l="Account no" v={m.bank.accountNo} w={66} />
                <Fact l="IFSC code" v={m.bank.ifsc} w={66} />
              </>
            ) : null}
            {m.certificate ? <Text style={{ marginTop: 4 }}>{m.certificate}</Text> : null}
          </View>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
          {m.pictures.seal ? <Image src={m.pictures.seal} style={{ width: 62, height: 62, objectFit: "contain", marginLeft: 6 }} /> : null}
        </View>
        <SignBox p={m.pictures} label={m.signatoryLabel} org={m.org.name} />
      </View>
      <View style={{ flexGrow: 1 }} />
      <IrnBlock e={e} />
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

// ---- The sales order --------------------------------------------------------------------------------------------------------------

export function SalesOrderPdf({ model: m }: { model: SalesOrderPdfModel }) {
  registerFonts();
  return (
    <Document title={`Sales order ${m.number}`.trim()}>
      <Page size="A4" style={s.page}>
        <Chrome line={footerLine(m)} />
        <Mark text={m.mark} />
        <TitleBar title="SALES ORDER" logo={m.pictures.logo} />
        <Split
          at="58%"
          left={[<OrgBlock key="org" org={m.org} />, <Party key="bill" title="Bill to party" p={m.billTo} />, <Party key="ship" title="Ship to party" p={m.shipTo} />]}
          right={[
            <Fields key="no" items={[{ label: "Sales order no", value: m.number || "(draft)", bold: true }, { label: "Dated", value: pdfDate(m.date), bold: true }]} />,
            <Fields key="q" items={[{ label: "Quotation", value: m.quotationNo }, { label: "Place of Supply", value: m.placeOfSupply }]} />,
            <Fields key="k" items={[{ label: "Kind attention", value: m.kindAttention }, { label: "Terms of payment", value: m.paymentTerms }]} />,
            <Fields key="po" items={[{ label: "Buyer's Ref / Order No", value: m.poNumber }, { label: "Ref / Order Date", value: m.poDate ? pdfDate(m.poDate) : "" }]} />,
            <Fields key="o" items={[{ label: "Other reference(s)", value: m.otherReference }, { label: "PO amount", value: m.poAmountPaise == null ? "" : plain(m.poAmountPaise) }]} />,
            <Fields key="d" items={[{ label: "Dispatch through", value: m.dispatchThrough }, { label: "Destination", value: m.destination }]} />,
            <Fields key="t" items={[{ label: "Terms of delivery", value: m.deliveryTerms }]} />,
            <Fields key="n" items={[{ label: "Narration", value: m.narration }]} />,
          ]}
        />
        <LinesTable cols={COLS_ORDER} lines={m.lines} />
        <View style={[s.rule, { flexDirection: "row" }]} wrap={false}>
          <View style={[s.vr, { width: "58%", padding: 5 }]}>
            {m.taxNote ? <Text style={{ marginBottom: 4 }}>{m.taxNote}</Text> : null}
            <Text style={s.bold}>Amount (in words)</Text>
            <Text style={s.bold}>{m.words}</Text>
          </View>
          <View style={{ flexGrow: 1, flexBasis: 0 }}>
            <TotalsGrid t={m.totals} mode={m.taxMode} lines={m.lines} />
          </View>
        </View>
        <View style={[s.rule, { flexDirection: "row" }]} wrap={false}>
          <View style={[s.vr, { width: "58%", padding: 5 }]}>{m.certificate ? <Text>{m.certificate}</Text> : null}</View>
          <SignBox p={m.pictures} label={m.signatoryLabel} org={m.org.name} />
        </View>
      </Page>
    </Document>
  );
}

// ---- The payment receipt ----------------------------------------------------------------------------------------------------------

/** One receipt for one payment received (Settings > Invoicing can switch receipts off). A single page: who paid, against which invoice, how much, and what is still owed. */
export function ReceiptPdf({ model: m }: { model: ReceiptPdfModel }) {
  registerFonts();
  const rows: { label: string; value: string; bold?: boolean }[] = [
    { label: "Against invoice", value: `${m.invoiceNumber}  dated ${m.invoiceDate}` },
    { label: "Mode of payment", value: m.mode },
    ...(m.reference ? [{ label: "Reference", value: m.reference }] : []),
    { label: "Amount received", value: plain(m.amountPaise), bold: true },
    ...(m.tdsPaise > 0 ? [{ label: "TDS deducted by the customer", value: plain(m.tdsPaise) }, { label: "Total set against the invoice", value: plain(m.settledPaise), bold: true }] : []),
    { label: "Invoice total (with its notes)", value: plain(m.invoicePaise) },
    { label: "Still to be paid after this payment", value: plain(Math.max(0, m.balanceAfterPaise)), bold: true },
    ...(m.balanceAfterPaise < 0 ? [{ label: "In credit with us", value: plain(-m.balanceAfterPaise) }] : []),
  ];
  return (
    <Document title={`${m.title} ${m.number}`.trim()}>
      <Page size="A4" style={s.page}>
        <Chrome line={footerLine(m)} />
        <TitleBar title={m.title.toUpperCase()} logo={m.pictures.logo} />
        <Split
          left={[<OrgBlock key="org" org={m.org} />, <Party key="from" title="Received with thanks from" p={m.receivedFrom} />]}
          right={[<Fields key="no" items={[{ label: "Receipt no", value: m.number, bold: true }, { label: "Dated", value: m.date, bold: true }]} />]}
        />
        <View style={[s.rule, { padding: 5 }]}>
          {rows.map((r) => (
            <View key={r.label} style={{ flexDirection: "row", paddingVertical: 2 }}>
              <Text style={{ width: 200 }}>{r.label}</Text>
              <Text style={[{ flexGrow: 1, flexBasis: 0 }, r.bold ? s.bold : {}]}>{r.value}</Text>
            </View>
          ))}
          <View style={{ marginTop: 5 }}>
            <Text style={s.bold}>Amount received (in words)</Text>
            <Text style={s.bold}>{m.words}</Text>
          </View>
          {m.note ? <Fact l="Note" v={m.note} /> : null}
        </View>
        <View style={[s.rule, { flexDirection: "row" }]} wrap={false}>
          <View style={[s.vr, { width: "58%", padding: 5, justifyContent: "center", alignItems: "flex-start" }]}>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
            {m.pictures.seal ? <Image src={m.pictures.seal} style={{ width: 62, height: 62, objectFit: "contain" }} /> : null}
          </View>
          <SignBox p={m.pictures} label={m.signatoryLabel} org={m.org.name} />
        </View>
      </Page>
    </Document>
  );
}
