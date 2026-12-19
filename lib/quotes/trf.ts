/**
 * The Test Request Form (TRF): built by the system as a Word file from the enquiry, the company and its contacts. This is ACDRI's
 * generic layout (header, customer details, three contact people, type of company, yes/no questions, the items table, instructions,
 * terms, signature lines, contract review). A department can add its own wording and extra questions (Settings > Quotations).
 * The words come from Settings and the enquiry; no company name is written here.
 * Plain functions (JSZip only), no Next.js imports: the same file is made for the screen, the outbox and the download.
 */
import JSZip from "jszip";

export type YesNo = "YES" | "NO" | "UNSET";
export interface TrfPerson {
  name: string;
  cell: string;
  email: string;
}
export interface TrfItem {
  description: string;
  batch: string;
  quantity: string;
  test: string;
  method: string;
  customerRequirement: string;
}

export interface TrfData {
  /** The enquiry the form is for. */
  enquiryNo: string;
  deptCode: string | null;
  deptName: string;
  /** From Settings: the sheet's header and footer lines. */
  header: { isoLine: string; orgName: string; letterhead: string; website: string };
  /** An extra line a department wants under the title. */
  intro: string;
  dateSampleSent: string | null;
  dateSampleReceived: string | null;
  customerName: string;
  address: string;
  certificateName: string;
  gstin: string;
  technical: TrfPerson;
  account: TrfPerson;
  hr: TrfPerson;
  types: { msme: boolean; mccia: boolean; oem: boolean };
  returnable: YesNo;
  statementOfConformity: YesNo;
  decisionRule: YesNo;
  preconditioning: YesNo;
  preconditioningParams: string;
  witness: YesNo;
  witnessingBody: string;
  items: TrfItem[];
  instructions: string;
  /** A department's own extra questions, one per line, each answered by hand on the form. */
  extraQuestions: string[];
  /** The confidentiality terms (Settings). */
  terms: string;
  /** The department's HOD, for the signature line (may be empty). */
  hodName: string;
  footer: string;
}

export const emptyPerson = (): TrfPerson => ({ name: "", cell: "", email: "" });
export const emptyItem = (): TrfItem => ({ description: "", batch: "", quantity: "", test: "", method: "", customerRequirement: "" });

/** The file name staff download: TRF-<enquiry number>.docx. */
export const trfFileName = (enquiryNo: string): string => `TRF-${enquiryNo.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "form"}.docx`;

// ---- Word (.docx) -------------------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BOX_ON = "\u2611";
const BOX_OFF = "\u2610";
const yn = (v: YesNo) => (v === "YES" ? `${BOX_ON} Yes   ${BOX_OFF} No` : v === "NO" ? `${BOX_OFF} Yes   ${BOX_ON} No` : `${BOX_OFF} Yes   ${BOX_OFF} No`);
const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

type RunOpts = { bold?: boolean; size?: number; italic?: boolean };
const run = (t: string, o: RunOpts = {}) =>
  `<w:r><w:rPr>${o.bold ? "<w:b/>" : ""}${o.italic ? "<w:i/>" : ""}<w:sz w:val="${(o.size ?? 10) * 2}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (t: string | string[], o: RunOpts & { center?: boolean; after?: number } = {}) => {
  const lines = Array.isArray(t) ? t : [t];
  const runs = lines.map((l, i) => (i ? "<w:r><w:br/></w:r>" : "") + run(l, o)).join("");
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="${o.after ?? 80}"/>${o.center ? '<w:jc w:val="center"/>' : ""}</w:pPr>${runs}</w:p>`;
};
const cell = (content: string, width: number, bold = false) =>
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${content.split("\n").map((l) => para(l, { bold, size: 9, after: 40 })).join("")}</w:tc>`;
const BORDERS = `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="444444"/>`).join("")}</w:tblBorders>`;
function table(rows: string[][], widths: number[], headerRow = false): string {
  const trs = rows.map((r, ri) => `<w:tr>${r.map((c, ci) => cell(c, widths[ci], headerRow && ri === 0)).join("")}</w:tr>`).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${BORDERS}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${trs}</w:tbl>${para("", { after: 80 })}`;
}
const W = 9900;

export function trfBodyXml(d: TrfData): string {
  const person = (label: string, p: TrfPerson) => [label, `Name: ${p.name}`, `Cell: ${p.cell}`, `Email: ${p.email}`];
  const parts: string[] = [];
  if (d.header.isoLine) parts.push(para(d.header.isoLine, { center: true, size: 9, after: 20 }));
  if (d.header.orgName) parts.push(para(d.header.orgName, { center: true, bold: true, size: 14, after: 20 }));
  if (d.header.letterhead) parts.push(para(d.header.letterhead, { center: true, size: 9, after: 20 }));
  if (d.header.website) parts.push(para(d.header.website, { center: true, size: 9, after: 120 }));
  parts.push(para("Test Request Form", { center: true, bold: true, size: 16, after: 60 }));
  parts.push(para(`Enquiry ${d.enquiryNo}${d.deptName ? ` · ${d.deptName}` : ""}`, { center: true, size: 9, after: 60 }));
  if (d.intro.trim()) parts.push(para(d.intro.trim(), { italic: true, after: 100 }));
  parts.push(table([["Date of sample sent", day(d.dateSampleSent), "Date of sample received", day(d.dateSampleReceived)]], [2400, 2550, 2400, 2550]));
  parts.push(
    table(
      [
        ["Customer name", d.customerName],
        ["Address", d.address],
        ["Certificate to be reported in the name of", d.certificateName],
        ["GST number", d.gstin],
      ],
      [3300, 6600],
    ),
  );
  parts.push(
    table(
      [[person("Technical person", d.technical).join("\n"), person("Account person", d.account).join("\n"), person("HR person", d.hr).join("\n")]],
      [3300, 3300, 3300],
    ),
  );
  parts.push(table([["Type of company", `${d.types.msme ? BOX_ON : BOX_OFF} MSME     ${d.types.mccia ? BOX_ON : BOX_OFF} MCCIA     ${d.types.oem ? BOX_ON : BOX_OFF} OEM`]], [3300, 6600]));
  const qs: string[][] = [
    ["Sample returnable", yn(d.returnable)],
    ["Statement of conformity required", yn(d.statementOfConformity)],
    ["If yes, decision rule agreed", yn(d.decisionRule)],
    ["Pre-conditioning as per standard required", yn(d.preconditioning)],
    ["If yes, conditioning parameters", d.preconditioningParams],
    ["Witness required", yn(d.witness)],
    ["If yes, witnessing body", d.witnessingBody],
    ...d.extraQuestions.filter((q) => q.trim()).map((q) => [q.trim(), `${BOX_OFF} Yes   ${BOX_OFF} No`]),
  ];
  parts.push(table(qs, [5400, 4500]));
  const itemRows = [["Sr no", "Sample description", "Batch or identification no", "Quantity", "Test requested", "Test method", "Customer-specific requirement"]];
  const items = d.items.length ? d.items : [{ description: "", batch: "", quantity: "", test: "", method: "", customerRequirement: "" }];
  items.forEach((it, i) => itemRows.push([String(i + 1), it.description, it.batch, it.quantity, it.test, it.method, it.customerRequirement]));
  parts.push(table(itemRows, [600, 2200, 1500, 1000, 1700, 1300, 1600], true));
  parts.push(para("Any specific instruction to the laboratory", { bold: true, after: 40 }));
  parts.push(table([[d.instructions || " "]], [W]));
  if (d.terms.trim()) {
    parts.push(para("Terms and conditions", { bold: true, after: 40 }));
    parts.push(para(d.terms.trim().split("\n"), { size: 9, after: 120 }));
  }
  parts.push(table([["Customer representative\nName:\n\nSignature:", `${d.header.orgName ? `${d.header.orgName} ` : ""}HOD\nName: ${d.hodName}\n\nSignature:`]], [4950, 4950]));
  parts.push(para("Contract review (filled by the lab representative)", { bold: true, after: 40 }));
  parts.push(
    table(
      [
        ["Number of samples", ""],
        ["Adequacy of samples", `${BOX_OFF} Yes   ${BOX_OFF} No`],
        ["Condition of sample", ""],
        ["Availability of test method", `${BOX_OFF} Yes   ${BOX_OFF} No`],
        ["Availability of resources or subcontracting", `${BOX_OFF} Yes   ${BOX_OFF} No`],
        ["Reviewed by (signature)", ""],
      ],
      [5400, 4500],
    ),
  );
  if (d.footer.trim()) parts.push(para(d.footer.trim(), { center: true, size: 8, after: 0 }));
  return parts.join("");
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** The Word file. */
export async function trfDocx(d: TrfData): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    { createFolders: false },
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    { createFolders: false },
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${trfBodyXml(d)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="900" w:bottom="850" w:left="900" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    { createFolders: false },
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

// ---- The email that carries it ------------------------------------------------------------------------------------------------

export function trfEmail(d: Pick<TrfData, "enquiryNo" | "customerName" | "header">, contactName: string): { subject: string; body: string } {
  const org = d.header.orgName || "us";
  return {
    subject: `Test Request Form for your enquiry ${d.enquiryNo}`,
    body: [
      `Dear ${contactName || "Sir or Madam"},`,
      "",
      `Thank you for your enquiry. Please find the Test Request Form for ${d.customerName || "your company"} attached.`,
      "Kindly fill it in, sign it and send it back to us with your samples, so that we can go ahead with the quotation and the tests.",
      "",
      `Regards,`,
      org,
    ].join("\n"),
  };
}
