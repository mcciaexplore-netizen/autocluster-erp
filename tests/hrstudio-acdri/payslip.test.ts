/* eslint-disable */
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateLine } from "../../lib/hrstudio/server/payroll";
import {
  PAYSLIP_MATH_JS,
  PAYSLIP_PAGE_JS,
  buildPayslip,
  companyProfileFromHeader,
  joiningLabel,
  payslipMath,
  periodLabel,
  renderPayslipHtml,
} from "../../lib/hrstudio/server/payslip";

const { slipParse, slipTotals, slipFormat, slipWords } = payslipMath;

function sampleLine(overrides: any = {}, input: any = {}) {
  return calculateLine(
    "2026-11",
    {
      employeeId: "e1",
      employeeName: "Asha Kulkarni",
      email: "asha@example.org",
      designation: "Engineer",
      department: "Operations",
      eligibleDays: 30,
      payBasis: "Monthly",
      payRate: 0,
      units: 30,
      monthlyComponents: { basic: 20000, hra: 8000, allowances: 2000 },
      deductions: 0,
      ...overrides,
    },
    { unpaidDays: 0, ptCategory: "Unconfirmed", ...input },
  );
}
const period = (line: any) => ({
  month: "2026-11",
  status: "Approved",
  paymentReference: "",
  companySnapshot: { name: "Example Institute", location: "", currency: "INR" },
  lines: [line],
});

test("amount parsing: plain, rupee sign, commas, blanks and invalid text", () => {
  assert.equal(slipParse("1200"), 1200);
  assert.equal(slipParse(" \u20b9 1,20,000.50 "), 120000.5);
  assert.equal(slipParse(""), 0);
  assert.equal(slipParse("   "), 0);
  assert.equal(slipParse("-50"), -50);
  assert.equal(slipParse(".5"), 0.5);
  assert.ok(Number.isNaN(slipParse("abc")));
  assert.ok(Number.isNaN(slipParse("12a")));
  assert.ok(Number.isNaN(slipParse("1.2.3")));
  assert.ok(Number.isNaN(slipParse("1,5"))); // not 15 (Issue #118)
});

test("totals are exact to the paisa and net pay is earnings minus deductions", () => {
  // 0.1 + 0.2 must not become 0.30000000000000004
  const t = slipTotals([0.1, 0.2, 100], [0.15]);
  assert.equal(t.earnings, 100.3);
  assert.equal(t.deductions, 0.15);
  assert.equal(t.net, 100.15);
  assert.deepEqual(slipTotals([], []), { earnings: 0, deductions: 0, net: 0 });
  // an invalid amount (NaN) counts as 0, as the page does
  assert.equal(slipTotals([NaN, 500], [100]).net, 400);
  assert.equal(slipTotals([100], [250]).net, -150);
  assert.equal(slipFormat(27300), "27300");
  assert.equal(slipFormat(27300.5), "27300.50");
  assert.equal(slipFormat(-0.05), "-0.05");
  assert.equal(slipFormat(0), "0");
});

test("net pay in words uses the Indian system", () => {
  assert.equal(slipWords(0), "Rupees Zero Only");
  assert.equal(slipWords(27300), "Rupees Twenty Seven Thousand Three Hundred Only");
  assert.equal(slipWords(100000), "Rupees One Lakh Only");
  assert.equal(slipWords(12345678), "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only");
  assert.equal(slipWords(15.5), "Rupees Fifteen and Fifty Paise Only");
  assert.equal(slipWords(-300), "Minus Rupees Three Hundred Only");
});

test("the page script and the shared arithmetic are valid JavaScript", () => {
  assert.doesNotThrow(() => new Function(PAYSLIP_MATH_JS + PAYSLIP_PAGE_JS));
  assert.ok(!/<\/script/i.test(PAYSLIP_MATH_JS + PAYSLIP_PAGE_JS));
});

test("a payslip is built from the payroll line: real components, deductions that add up to the stored net", () => {
  const line = sampleLine({}, { bonus: 1500, otherDeductions: 200 });
  const slip = buildPayslip(period(line), line, { hireDate: "2024-03-04" }, { address: "Plot 1, Pune", phone: "020 1234", email: "hr@example.org" });
  assert.deepEqual(
    slip.earnings.map((r) => r.label),
    ["Basic", "House Rent Allowance", "Allowances", "Bonus"],
  );
  assert.equal(slip.earnings[0].amount, 20000);
  assert.equal(slip.joining, "04 Mar 2024");
  assert.equal(slip.period, "November 2026");
  assert.equal(slip.worked, "30");
  assert.equal(slip.company.address, "Plot 1, Pune");
  const totals = slipTotals(slip.earnings.map((r) => r.amount), slip.deductions.map((r) => r.amount));
  assert.equal(totals.net, line.net, "the rows add up to the stored net pay");
  assert.ok(slip.deductions.some((r) => r.label === "Other deductions" && r.amount === 200));
});

test("unpaid days reduce the worked days and the rows still add up; daily and hourly pay show one wages row", () => {
  const line = sampleLine({}, { unpaidDays: 3 });
  const slip = buildPayslip(period(line), line, null, {});
  assert.equal(slip.worked, "27");
  assert.equal(slipTotals(slip.earnings.map((r) => r.amount), slip.deductions.map((r) => r.amount)).net, line.net);
  const daily = calculateLine(
    "2026-11",
    { employeeId: "e2", employeeName: "Ravi", designation: "Helper", department: "Operations", eligibleDays: 30, payBasis: "Daily", payRate: 500, units: 20, monthlyComponents: {}, deductions: 0 },
    { units: 20, overtimeHours: 2, overtimeRate: 100, ptCategory: "Unconfirmed" },
  );
  const d = buildPayslip(period(daily), daily, null, {});
  assert.deepEqual(d.earnings.map((r) => r.label), ["Wages (20 days)", "Overtime"]);
  assert.equal(d.worked, "20");
  assert.equal(slipTotals(d.earnings.map((r) => r.amount), d.deductions.map((r) => r.amount)).net, daily.net);
});

test("reimbursements are an earning so net pay reconciles", () => {
  const line = calculateLine(
    "2026-11",
    { employeeId: "e1", employeeName: "Asha", designation: "x", department: "y", eligibleDays: 30, payBasis: "Monthly", payRate: 0, units: 30, monthlyComponents: { basic: 10000, hra: 0, allowances: 0 }, deductions: 0 },
    { ptCategory: "Unconfirmed" },
    750,
  );
  const slip = buildPayslip(period(line), line, null, {});
  assert.ok(slip.earnings.some((r) => r.label === "Reimbursements" && r.amount === 750));
  assert.equal(slipTotals(slip.earnings.map((r) => r.amount), slip.deductions.map((r) => r.amount)).net, line.net);
});

test("nothing is invented: no company profile and no joining date give blank fields", () => {
  const line = sampleLine();
  const slip = buildPayslip(period(line), line, null, {});
  assert.equal(slip.company.address, "");
  assert.equal(slip.company.phone, "");
  assert.equal(slip.company.email, "");
  assert.equal(slip.joining, "");
  const html = renderPayslipHtml(slip, { editable: false });
  for (const invented of ["98765", "contact@company.com", "Pearson", "Gateway Avenue", "2018-06-23", "MCCIA", "Mahratta"]) assert.ok(!html.includes(invented), invented);
  // a read-only page shows no empty phone/email line
  assert.ok(!html.includes("Phone:"));
  assert.ok(!html.includes("Email:"));
});

test("owners and HR get the editable page, an employee the read-only one", () => {
  const line = sampleLine({}, { bonus: 100 });
  const slip = buildPayslip(period(line), line, { hireDate: "2025-01-01" }, { address: "Pune", phone: "020 1", email: "a@b.org" });
  const editable = renderPayslipHtml(slip, { editable: true });
  const readOnly = renderPayslipHtml(slip, { editable: false });
  // the markup, without the page script and style (which mention contenteditable)
  const markup = (html: string) => html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, "");
  assert.match(markup(editable), /contenteditable="true"/);
  assert.match(editable, /id="reset-btn"/);
  assert.match(editable, /id="add-row"/);
  assert.match(editable, /not saved to payroll/);
  assert.doesNotMatch(markup(readOnly), /contenteditable/);
  assert.doesNotMatch(readOnly, /id="reset-btn"/);
  assert.doesNotMatch(readOnly, /id="add-row"/);
  assert.doesNotMatch(readOnly, /not saved to payroll/);
  for (const html of [editable, readOnly]) {
    assert.match(html, /onclick="downloadPDF\(\)"/);
    assert.match(html, /onclick="downloadImage\(\)"/);
    assert.match(html, /onclick="printPayslip\(\)"/);
    assert.match(html, new RegExp(`id="net-figure" class="net-pay-amount">${line.net}<`));
  }
});

test("the header shows the AutoCluster logo picture, not a letter tile, in both the editable and the read-only page", async () => {
  const { existsSync, readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const { PAYSLIP_LOGO_PATH } = await import("../../lib/hrstudio/server/payslip");
  const line = sampleLine();
  const slip = buildPayslip(period(line), line, null, {});
  for (const editable of [true, false]) {
    const html = renderPayslipHtml(slip, { editable });
    assert.match(html, /<img class="logo" id="logo-mark" src="\/hrstudio\/branding\/autocluster\/logo\.png" alt="AutoCluster">/);
    assert.doesNotMatch(html, /<div class="logo"/);
    // the script no longer paints the company's first letter into the logo
    assert.doesNotMatch(html, /mark\.textContent/);
  }
  // the file is really there and is still the unchanged copy of the official logo (hash in sources.json)
  const file = `public${PAYSLIP_LOGO_PATH}`;
  assert.ok(existsSync(file), file);
  const sources = JSON.parse(readFileSync("public/hrstudio/branding/autocluster/sources.json", "utf8"));
  assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), sources.assets[0].sha256);
});

test("text is escaped on the page and in the file name", () => {
  const line = sampleLine();
  line.employeeName = `<img src=x onerror=alert(1)> O'Brien`;
  const slip = buildPayslip(period(line), line, null, { address: "<script>alert(1)</script>" });
  const html = renderPayslipHtml(slip, { editable: true });
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.match(slip.fileBase, /^Payslip_[A-Za-z0-9_]+_2026-11$/);
});

test("the organisation profile header is read defensively", () => {
  const good = Buffer.from(JSON.stringify({ address: " Pune ", phone: "1", email: "e@x.org", extra: "ignored" })).toString("base64");
  assert.deepEqual(companyProfileFromHeader(good), { address: "Pune", phone: "1", email: "e@x.org" });
  assert.deepEqual(companyProfileFromHeader(undefined), { address: "", phone: "", email: "" });
  assert.deepEqual(companyProfileFromHeader("not base64 json"), { address: "", phone: "", email: "" });
  assert.deepEqual(companyProfileFromHeader(Buffer.from('{"address":5}').toString("base64")), { address: "", phone: "", email: "" });
  assert.equal(periodLabel("2026-02"), "February 2026");
  assert.equal(periodLabel("junk"), "junk");
  assert.equal(joiningLabel(undefined), "");
});
