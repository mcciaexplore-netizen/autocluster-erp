/* eslint-disable */
/**
 * The payslip page (route /api/suite/payroll/:id/payslip/:employeeId): built from the approved payroll line, with real figures only.
 *
 * ERP1 additions to the original page (nothing is invented any more):
 *  - the company block is the workspace's company name plus the address, phone and e-mail of the ERP1 organisation profile (passed in by
 *    lib/hrstudio/next-handler.ts); where there is none the field is blank, never a made-up address, phone or e-mail;
 *  - the date of joining is the employee's own, the worked days are the payroll line's, the earnings are the line's own components;
 *  - owners and HR can click into the page and edit text and numbers before downloading or printing (totals and net pay recalculate while
 *    typing, "Reset" restores the generated values). Edits live in the browser only: they are NOT saved to payroll, and the stored payroll
 *    line is never touched. An employee opening their own payslip gets the read-only page.
 *
 * The arithmetic (parsing amounts, totals, amount in words) is one piece of plain JavaScript (PAYSLIP_MATH_JS): the server runs it to
 * build the page and the page runs the very same text while editing, so what is tested is what ships (lib/hrstudio/server/payslip.test.ts
 * is under tests/hrstudio).
 */

export interface PayslipCompany {
  name: string;
  address: string;
  phone: string;
  email: string;
}
export interface PayslipRow {
  label: string;
  amount: number;
}
export interface PayslipModel {
  company: PayslipCompany;
  employeeName: string;
  designation: string;
  department: string;
  joining: string;
  period: string;
  workedLabel: string;
  worked: string;
  earnings: PayslipRow[];
  deductions: PayslipRow[];
  status: string;
  reference: string;
  fileBase: string;
}

/** Plain JavaScript (no TypeScript, no imports): shared by the server (below) and the page (embedded verbatim). */
export const PAYSLIP_MATH_JS = String.raw`
function slipParse(text) {
  var t = String(text == null ? "" : text).replace(/[₹\s]/g, "").replace(/^rs\.?/i, "").replace(/−/g, "-");
  if (t.indexOf(",") >= 0) {
    if (!/^-?\d{1,3}(,\d{2,3})*,\d{3}(\.\d*)?$/.test(t)) return NaN;
    t = t.replace(/,/g, "");
  }
  if (t === "") return 0;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
  return Math.round(parseFloat(t) * 100) / 100;
}
function slipPaise(value) {
  return typeof value === "number" && isFinite(value) ? Math.round(value * 100) : 0;
}
function slipTotals(earnings, deductions) {
  var e = 0, d = 0, i;
  for (i = 0; i < earnings.length; i++) e += slipPaise(earnings[i]);
  for (i = 0; i < deductions.length; i++) d += slipPaise(deductions[i]);
  return { earnings: e / 100, deductions: d / 100, net: (e - d) / 100 };
}
function slipFormat(value) {
  var p = slipPaise(value), neg = p < 0, r, f;
  p = Math.abs(p);
  r = Math.floor(p / 100);
  f = p % 100;
  return (neg ? "-" : "") + r + (f ? "." + (f < 10 ? "0" : "") + f : "");
}
function slipWords(value) {
  var ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  var tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  var p = slipPaise(value), neg = p < 0, r, f;
  p = Math.abs(p);
  r = Math.floor(p / 100);
  f = p % 100;
  function two(x) { return x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? " " + ones[x % 10] : ""); }
  function three(x) {
    var h = Math.floor(x / 100), rest = x % 100;
    return (h ? ones[h] + " Hundred" + (rest ? " " : "") : "") + (rest ? two(rest) : "");
  }
  function words(x) {
    if (x === 0) return "Zero";
    var crore = Math.floor(x / 10000000), lakh = Math.floor(x / 100000) % 100, thousand = Math.floor(x / 1000) % 100, rest = x % 1000, parts = [];
    if (crore) parts.push(three(crore) + " Crore");
    if (lakh) parts.push(two(lakh) + " Lakh");
    if (thousand) parts.push(two(thousand) + " Thousand");
    if (rest) parts.push(three(rest));
    return parts.join(" ");
  }
  return (neg ? "Minus " : "") + "Rupees " + words(r) + (f ? " and " + two(f) + " Paise" : "") + " Only";
}
`;

export interface PayslipMath {
  slipParse(text: unknown): number;
  slipTotals(earnings: number[], deductions: number[]): { earnings: number; deductions: number; net: number };
  slipFormat(value: number): string;
  slipWords(value: number): string;
}
export const payslipMath: PayslipMath = new Function(
  `${PAYSLIP_MATH_JS}\nreturn { slipParse: slipParse, slipTotals: slipTotals, slipFormat: slipFormat, slipWords: slipWords };`,
)();

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11" -> "November 2026" (anything else is shown as it is). */
export function periodLabel(month: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ""));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(month ?? "");
}
/** "2026-03-04" -> "04 Mar 2026" (empty when there is no real date). */
export function joiningLabel(iso: unknown) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[3]} ${SHORT_MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}

const cents = (value: unknown) => Math.round(Number(value || 0) * 100);
const rupees = (value: number) => value / 100;
const quantity = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : "0";
};

/** The company profile the ERP1 host sends along (a base64 JSON header set by next-handler.ts); blank values when absent or malformed. */
export function companyProfileFromHeader(value: string | string[] | undefined): { address: string; phone: string; email: string } {
  const empty = { address: "", phone: "", email: "" };
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return empty;
  try {
    const data = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    const field = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 300) : "");
    return { address: field(data.address), phone: field(data.phone), email: field(data.email) };
  } catch {
    return empty;
  }
}

/** Builds what the page shows from the approved payroll line: every figure is the line's own; nothing is added that the line does not hold. */
export function buildPayslip(
  period: any,
  line: any,
  employee: { hireDate?: string } | null,
  profile: { address?: string; phone?: string; email?: string },
): PayslipModel {
  const snapshot = line.snapshot ?? {};
  const input = line.input ?? {};
  const basis = String(snapshot.payBasis || "Monthly");
  const components = line.components ?? {};
  const earnings: PayslipRow[] = [];
  if (basis === "Monthly") {
    earnings.push({ label: "Basic", amount: Number(components.basic || 0) });
    if (Number(components.hra) > 0) earnings.push({ label: "House Rent Allowance", amount: Number(components.hra) });
    if (Number(components.allowances) > 0) earnings.push({ label: "Allowances", amount: Number(components.allowances) });
  } else {
    // Daily and hourly pay is one figure: what the counted days or hours came to.
    const wages = rupees(cents(line.gross) - cents(line.overtime) - cents(input.bonus));
    earnings.push({ label: basis === "Hourly" ? `Wages (${quantity(input.units)} hours)` : `Wages (${quantity(input.units)} days)`, amount: wages });
  }
  if (Number(line.overtime) > 0) earnings.push({ label: "Overtime", amount: Number(line.overtime) });
  if (Number(input.bonus) > 0) earnings.push({ label: "Bonus", amount: Number(input.bonus) });
  if (Number(line.reimbursement) > 0) earnings.push({ label: "Reimbursements", amount: Number(line.reimbursement) });

  const deductions = (
    [
      ["Provident Fund", line.pfEmployee],
      ["Professional Tax", line.professionalTax],
      ["ESI", line.esiEmployee],
      ["Labour Welfare Fund", line.lwfEmployee],
      ["TDS", line.tds],
      ["Fixed deductions", line.configuredDeduction],
      ["Other deductions", line.otherDeductions],
    ] as [string, unknown][]
  )
    .filter(([, amount]) => Number(amount) > 0)
    .map(([label, amount]) => ({ label, amount: Number(amount) }));

  let workedLabel = "Worked Days";
  let worked = "0";
  if (basis === "Hourly") {
    workedLabel = "Worked Hours";
    worked = quantity(input.units);
  } else if (basis === "Daily") {
    worked = quantity(input.units);
  } else {
    worked = quantity(Math.max(0, Number(snapshot.eligibleDays || 0) - Number(input.unpaidDays || 0)));
  }

  const name = String(line.employeeName ?? snapshot.employeeName ?? "");
  return {
    company: {
      name: String(period.companySnapshot?.name ?? ""),
      address: (profile.address || "").trim() || String(period.companySnapshot?.location ?? "").trim(),
      phone: (profile.phone || "").trim(),
      email: (profile.email || "").trim(),
    },
    employeeName: name,
    designation: String(snapshot.designation ?? ""),
    department: String(snapshot.department ?? ""),
    joining: joiningLabel(employee?.hireDate),
    period: periodLabel(period.month),
    workedLabel,
    worked,
    earnings,
    deductions,
    status: String(period.status ?? ""),
    reference: String(period.paymentReference ?? ""),
    fileBase: `Payslip_${name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "employee"}_${String(period.month ?? "").replace(/[^0-9-]/g, "")}`,
  };
}

/** The editing and download script of the page (plain browser JavaScript). Reads the file name from data-file on <body>. */
export const PAYSLIP_PAGE_JS = String.raw`
(function () {
  var root = document.getElementById("payslip-content");
  var body = document.body;
  var editable = body.getAttribute("data-editable") === "1";
  var fileBase = body.getAttribute("data-file") || "Payslip";
  var original = root.innerHTML;
  var dirty = false;
  var reset = document.getElementById("reset-btn");

  function cellText(td) { return (td.textContent || "").trim(); }
  function setText(id, value) { var el = document.getElementById(id); if (el) el.textContent = value; }

  function recalc() {
    var e = [], d = [], bad = false;
    var amounts = root.querySelectorAll("td[data-amt]");
    for (var i = 0; i < amounts.length; i++) {
      var td = amounts[i], v = slipParse(cellText(td));
      var invalid = cellText(td) !== "" && isNaN(v);
      td.classList.toggle("bad", invalid);
      if (invalid) bad = true;
      (td.getAttribute("data-amt") === "e" ? e : d).push(isNaN(v) ? 0 : v);
    }
    var t = slipTotals(e, d);
    setText("tot-e", slipFormat(t.earnings));
    setText("tot-d", slipFormat(t.deductions));
    setText("net-amt", slipFormat(t.net));
    setText("net-figure", slipFormat(t.net));
    setText("net-words", slipWords(t.net));
    var rows = root.querySelectorAll("tr.item-row");
    for (var r = 0; r < rows.length; r++) {
      var tds = rows[r].querySelectorAll("td"), blank = true;
      for (var c = 0; c < tds.length; c++) if (cellText(tds[c]) !== "") blank = false;
      rows[r].classList.toggle("blank", blank);
    }
    var groups = root.querySelectorAll("[data-group]");
    var shown = 0;
    for (var g = 0; g < groups.length; g++) {
      var value = groups[g].querySelector("[data-f]");
      var empty = !value || cellText(value) === "";
      groups[g].classList.toggle("is-empty", empty);
      if (!empty) shown++;
    }
    var sep = document.getElementById("contact-sep");
    if (sep) sep.classList.toggle("is-empty", shown < 2);
    var note = document.getElementById("bad-note");
    if (note) note.style.display = bad ? "inline" : "none";
  }

  function markDirty() {
    dirty = true;
    if (reset) reset.disabled = false;
  }

  if (editable) {
    root.addEventListener("input", function () { recalc(); markDirty(); });
    root.addEventListener("focusout", function (ev) {
      var td = ev.target;
      if (td && td.getAttribute && td.hasAttribute("data-amt")) {
        var v = slipParse(cellText(td));
        if (!isNaN(v) && cellText(td) !== "") td.textContent = slipFormat(v);
        recalc();
      }
    });
    root.addEventListener("keydown", function (ev) {
      var el = ev.target;
      if (ev.key === "Enter" && el && el.isContentEditable && !el.hasAttribute("data-multiline")) {
        ev.preventDefault();
        el.blur();
      }
    });
    root.addEventListener("paste", function (ev) {
      var el = ev.target;
      if (!el || !el.isContentEditable) return;
      ev.preventDefault();
      var text = (ev.clipboardData || window.clipboardData).getData("text");
      if (!el.hasAttribute("data-multiline")) text = text.replace(/\s*[\r\n]+\s*/g, " ");
      document.execCommand("insertText", false, text);
    });
    var add = document.getElementById("add-row");
    if (add) add.addEventListener("click", function () {
      var tr = document.createElement("tr");
      tr.className = "item-row blank";
      tr.innerHTML =
        '<td class="l" contenteditable="true" data-ph="Earning"></td><td class="r" contenteditable="true" data-amt="e" data-ph="0"></td>' +
        '<td class="l" contenteditable="true" data-ph="Deduction"></td><td class="r last" contenteditable="true" data-amt="d" data-ph="0"></td>';
      var anchor = document.getElementById("totals-row");
      anchor.parentNode.insertBefore(tr, anchor);
      tr.firstChild.focus();
    });
    if (reset) reset.addEventListener("click", function () {
      root.innerHTML = original;
      dirty = false;
      reset.disabled = true;
      recalc();
    });
  }

  function exporting(on) {
    body.classList.toggle("exporting", on);
  }
  function capture() {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    exporting(true);
    return html2canvas(root, { scale: 2, backgroundColor: "#ffffff" }).then(
      function (canvas) { exporting(false); return canvas; },
      function (err) { exporting(false); throw err; }
    );
  }
  window.downloadImage = function () {
    capture().then(function (canvas) {
      var link = document.createElement("a");
      link.download = fileBase + ".png";
      link.href = canvas.toDataURL("image/png");
      link.click();
    });
  };
  window.downloadPDF = function () {
    capture().then(function (canvas) {
      var pdf = new jspdf.jsPDF({ orientation: "p", unit: "mm", format: "a4", compress: true });
      var pageW = pdf.internal.pageSize.getWidth(), pageH = pdf.internal.pageSize.getHeight();
      var w = pageW, h = (canvas.height * w) / canvas.width;
      // A payslip longer than one page (extra rows) is shrunk to fit it instead of being cut off.
      if (h > pageH) { w = (w * pageH) / h; h = pageH; }
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", (pageW - w) / 2, 0, w, h);
      pdf.save(fileBase + ".pdf");
    });
  };
  window.printPayslip = function () {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    window.print();
  };
  recalc();
})();
`;

/**
 * The AutoCluster logo, as the official website serves it (stored unchanged in public/hrstudio/branding/autocluster, see sources.json there).
 * It is served from this same site so that "Download PDF" and "Download Image" can draw it into the file.
 */
export const PAYSLIP_LOGO_PATH = "/hrstudio/branding/autocluster/logo.png";

const editAttr = (editable: boolean, extra = "") => (editable ? ` contenteditable="true" spellcheck="false"${extra}` : "");

/** The complete payslip page. `editable` is true for owners and HR, false for an employee opening their own payslip. */
export function renderPayslipHtml(p: PayslipModel, options: { editable: boolean }): string {
  const editable = options.editable;
  const totals = payslipMath.slipTotals(
    p.earnings.map((r) => r.amount),
    p.deductions.map((r) => r.amount),
  );
  const rowCount = Math.max(p.earnings.length, p.deductions.length);
  let rows = "";
  for (let i = 0; i < rowCount; i++) {
    const e = p.earnings[i];
    const d = p.deductions[i];
    rows += `<tr class="item-row">
      <td class="l"${editAttr(editable, ' data-ph="Earning"')}>${e ? esc(e.label) : ""}</td>
      <td class="r"${editAttr(editable, ' data-ph="0"')} data-amt="e">${e ? payslipMath.slipFormat(e.amount) : ""}</td>
      <td class="l"${editAttr(editable, ' data-ph="Deduction"')}>${d ? esc(d.label) : ""}</td>
      <td class="r last"${editAttr(editable, ' data-ph="0"')} data-amt="d">${d ? payslipMath.slipFormat(d.amount) : ""}</td>
    </tr>`;
  }
  // A group (label and value) that is blank is not shown on a read-only page, and not in the download or print of an edited one.
  const group = (id: string, label: string, value: string, field: string, ph: string) =>
    !editable && !value
      ? ""
      : `<span class="cgrp" data-group="${id}"><span class="clab">${label}</span> <span data-f="${field}"${editAttr(editable, ` data-ph="${ph}"`)}>${esc(value)}</span></span>`;
  const detail = (label: string, value: string, field: string, ph: string) =>
    `<span class="detail-label">${label}</span><span class="detail-value">: <span data-f="${field}"${editAttr(editable, ` data-ph="${ph}"`)}>${esc(value)}</span></span>`;
  const statusLine = `Payment status: ${esc(p.status)}${p.reference ? " &middot; " + esc(p.reference) : ""}`;
  const fileJson = esc(p.fileBase);

  return `<!doctype html><html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Payslip ${esc(p.period)}</title>
<script src="https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
<style>
body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #000; margin: 0; padding: 20px; }
.container { max-width: 800px; margin: 20px auto 40px; background: white; padding: 40px; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1); position: relative; }
.actions { max-width: 800px; margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
.actions button { padding: 8px 16px; cursor: pointer; border: 1px solid #ccc; background: white; border-radius: 4px; font-weight: 500; }
.actions button:disabled { opacity: .5; cursor: default; }
.actions button.primary { background: #2563eb; color: white; border: none; }
.note { max-width: 800px; margin: 10px auto 0; padding: 8px 12px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; color: #78350f; font-size: 13px; line-height: 1.4; }
.header { text-align: center; position: relative; margin-bottom: 40px; padding: 0 130px; min-height: 80px; }
.logo-container { position: absolute; left: 0; top: 0; bottom: 0; display: flex; align-items: center; }
.logo { display: block; height: 68px; width: auto; max-width: 120px; }
h1 { margin: 0 0 8px 0; font-size: 24px; }
h2 { margin: 0 0 4px 0; font-size: 20px; font-weight: 500; }
.address { margin: 0; color: #4b5563; }
.address .addr { white-space: pre-line; display: inline-block; min-width: 40px; }
.details-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-bottom: 30px; font-size: 15px; }
.detail-group { display: grid; grid-template-columns: 130px 1fr; gap: 8px; align-content: start; }
.detail-label { color: #4b5563; }
.detail-value { font-weight: 500; }
.salary-table { width: 100%; border-collapse: collapse; border: 1px solid black; margin-bottom: 30px; font-size: 15px; }
.salary-table th { background: #f3f4f6; border-bottom: 1px solid black; border-right: 1px solid black; padding: 12px; text-align: center; font-weight: 600; }
.salary-table th:last-child { border-right: none; }
.salary-table td { padding: 12px; border-right: 1px solid black; }
.salary-table td.l { text-align: left; }
.salary-table td.r { text-align: right; }
.salary-table td.last { border-right: none; }
.totals-row td, .net-row td { border-top: 1px solid black; font-weight: 600; text-align: right; }
.totals-row td.l, .net-row td.l { text-align: left; }
.net-pay-words { text-align: center; margin-bottom: 60px; font-size: 15px; }
.net-pay-amount { font-weight: 500; margin-bottom: 4px; }
.signatures { display: flex; justify-content: space-between; padding: 0 40px; margin-bottom: 60px; margin-top: 40px; }
.sig-box { text-align: center; }
.sig-line { width: 200px; border-bottom: 1px solid black; margin-top: 60px; }
.footer { text-align: center; font-size: 15px; }
body[data-editable="0"] .is-empty { display: none; }
[contenteditable="true"] { outline: 1px dashed transparent; border-radius: 2px; cursor: text; }
[contenteditable="true"]:hover { outline-color: #93c5fd; background: #eff6ff; }
[contenteditable="true"]:focus { outline: 2px solid #2563eb; background: #eff6ff; }
body:not(.exporting) [data-ph]:empty:before { content: attr(data-ph); color: #9ca3af; font-weight: 400; }
td.bad { background: #fee2e2 !important; outline: 1px solid #dc2626 !important; }
#bad-note { display: none; color: #b91c1c; font-size: 13px; }
body.exporting [contenteditable="true"], body.exporting [contenteditable="true"]:hover, body.exporting [contenteditable="true"]:focus { outline: none; background: transparent; }
body.exporting .is-empty, body.exporting tr.blank { display: none; }
@media print {
  body { background: white; padding: 0; }
  .container { box-shadow: none; margin: 0; padding: 0; max-width: 100%; }
  .actions, .note { display: none; }
  [contenteditable="true"], [contenteditable="true"]:hover { outline: none; background: transparent; }
  [data-ph]:empty:before { content: none !important; }
  .is-empty, tr.blank { display: none; }
}
</style>
</head>
<body data-editable="${editable ? "1" : "0"}" data-file="${fileJson}">

<div class="actions">
${editable ? `  <span id="bad-note">An amount is not a number and counts as 0.</span>
  <button type="button" id="add-row">Add row</button>
  <button type="button" id="reset-btn" disabled>Reset</button>
` : ""}  <button type="button" onclick="printPayslip()">Print</button>
  <button type="button" onclick="downloadImage()">Download Image</button>
  <button type="button" class="primary" onclick="downloadPDF()">Download PDF</button>
</div>
${editable ? `<div class="note"><strong>Editable copy.</strong> Click any text or amount to change it; totals and net pay update as you type. Changes are for this downloaded or printed copy only. They are not saved to payroll, and the stored payroll is not changed. Reset brings back the generated values.</div>
` : ""}
<div class="container" id="payslip-content">
  <div class="header">
    <div class="logo-container">
      <img class="logo" id="logo-mark" src="${PAYSLIP_LOGO_PATH}" alt="AutoCluster">

    </div>
    <h1>Payslip</h1>
    <h2 data-f="company"${editAttr(editable, ' data-ph="Company name"')}>${esc(p.company.name)}</h2>
    <p class="address">
      <span class="addr" data-f="address" data-multiline="1"${editAttr(editable, ' data-ph="Company address"')}>${esc(p.company.address)}</span><br>
      ${group("phone", "Phone:", p.company.phone, "phone", "Phone")}<span id="contact-sep"> | </span>${group("email", "Email:", p.company.email, "email", "Email")}
    </p>
  </div>

  <div class="details-grid">
    <div class="detail-group">
      ${detail("Date of Joining", p.joining, "joining", "Date")}
      ${detail("Pay Period", p.period, "period", "Month Year")}
      <span class="detail-label">${esc(p.workedLabel)}</span><span class="detail-value">: <span data-f="worked"${editAttr(editable, ' data-ph="0"')}>${esc(p.worked)}</span></span>
    </div>
    <div class="detail-group">
      ${detail("Employee name", p.employeeName, "name", "Name")}
      ${detail("Designation", p.designation, "designation", "Designation")}
      ${detail("Department", p.department, "department", "Department")}
    </div>
  </div>

  <table class="salary-table">
    <thead>
      <tr>
        <th>Earnings</th>
        <th style="width:120px">Amount</th>
        <th>Deductions</th>
        <th style="width:120px">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="totals-row" id="totals-row">
        <td class="l" style="border-right:1px solid black">Total Earnings</td>
        <td id="tot-e" style="border-right:1px solid black">${payslipMath.slipFormat(totals.earnings)}</td>
        <td class="l" style="border-right:1px solid black">Total Deductions</td>
        <td id="tot-d">${payslipMath.slipFormat(totals.deductions)}</td>
      </tr>
      <tr class="net-row">
        <td colspan="2" style="border-right:1px solid black"></td>
        <td class="l" style="border-right:1px solid black">Net Pay</td>
        <td id="net-amt">${payslipMath.slipFormat(totals.net)}</td>
      </tr>
    </tbody>
  </table>

  <div class="net-pay-words">
    <div id="net-figure" class="net-pay-amount">${payslipMath.slipFormat(totals.net)}</div>
    <div id="net-words">${esc(payslipMath.slipWords(totals.net))}</div>
  </div>

  <div class="signatures">
    <div class="sig-box">
      <div style="font-size: 15px;">Employer Signature</div>
      <div class="sig-line"></div>
    </div>
    <div class="sig-box">
      <div style="font-size: 15px;">Employee Signature</div>
      <div class="sig-line"></div>
    </div>
  </div>

  <div class="footer">
    <span data-f="footer"${editAttr(editable, ' data-ph="Footer"')}>This is system generated payslip</span><br><br>
    <small data-f="status"${editAttr(editable, ' data-ph="Payment status"')}>${statusLine}</small>
  </div>
</div>

<script>
${PAYSLIP_MATH_JS}
${PAYSLIP_PAGE_JS}
</script>
</body>
</html>`;
}
