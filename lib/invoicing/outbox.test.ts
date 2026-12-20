import { describe, expect, it } from "vitest";
import { checkMail, defaultMail } from "./outbox";

describe("the outbox email", () => {
  it("is checked and cleaned; the message keeps its line breaks", () => {
    expect(checkMail({ toEmail: " accounts@demo.example ", subject: "  Tax   invoice 1 ", body: "Line one\r\n\r\nLine two " })).toEqual({ ok: true, value: { toEmail: "accounts@demo.example", subject: "Tax invoice 1", body: "Line one\n\nLine two" } });
  });

  it("refuses a bad address, an empty subject or message, and over-long text", () => {
    const ok = { toEmail: "a@demo.example", subject: "S", body: "B" };
    for (const toEmail of ["", "no-at-sign", "a@b", "a b@demo.example", `${"x".repeat(200)}@demo.example`]) expect(checkMail({ ...ok, toEmail }).ok, toEmail).toBe(false);
    expect(checkMail({ ...ok, subject: "  " }).ok).toBe(false);
    expect(checkMail({ ...ok, subject: "x".repeat(201) }).ok).toBe(false);
    expect(checkMail({ ...ok, body: "" }).ok).toBe(false);
    expect(checkMail({ ...ok, body: "x".repeat(4001) }).ok).toBe(false);
  });

  it("the default text names the invoice, its amount and due date, and the attached reports", () => {
    const m = defaultMail({ kind: "TAX", number: "ENV/1", date: "20 Dec 2026", amount: "Rs 1,000.00", dueDate: "19 Jan 2027", attention: "Asha Demo", org: "Demo Institute", reports: ["R-1", "R-2"] });
    expect(m.subject).toBe("Tax invoice ENV/1 from Demo Institute");
    expect(m.body).toContain("Dear Asha Demo,");
    expect(m.body).toContain("tax invoice ENV/1 dated 20 Dec 2026 for Rs 1,000.00, payable by 19 Jan 2027.");
    expect(m.body).toContain("The test reports for the same work are attached too: R-1, R-2.");
    const p = defaultMail({ kind: "PROFORMA", number: "PF1", date: "d", amount: "Rs 1", dueDate: null, attention: "", org: "", reports: [] });
    expect(p.subject).toBe("Proforma invoice PF1");
    expect(p.body).toContain("Dear Sir / Madam,");
    expect(p.body).not.toContain("payable by");
    expect(p.body).not.toContain("test report");
  });
});
