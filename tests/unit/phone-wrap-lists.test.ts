import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Issue #105: the Inward register and the Test Request Form outbox scrolled sideways on a phone when a name, an email address or a
// description had a long word in it. Their cards now break long words (the same `wrap-anywhere` the other Projects lists use), and the
// outbox buttons wrap onto the next line. A check in a real browser at 390 px found both pages fitting with 300-letter words in them.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/actions/project-material", () => ({ cancelInwardAction: async () => ({ ok: true }), recordInwardAction: async () => ({ ok: true }) }));
vi.mock("@/lib/actions/trf", () => ({ sendOutboxAction: async () => ({ ok: true }) }));
vi.mock("@/lib/actions/history", () => ({ loadHistoryAction: async () => ({ ok: true, data: [] }) }));

const LONG = "A".repeat(300);

describe("lists that must not run sideways on a phone (Issue #105)", () => {
  it("the Inward register's cards break long words", async () => {
    const { InwardView } = await import("@/components/projects/inward-view");
    const data = {
      rows: [{ id: "1", number: "IN/2026-27/0001", projectId: "p1", leadId: null, returnedOn: null, ref: "PRJ/0007", company: `Demo ${LONG}`, deptCode: "ENV", receivedOn: "2026-12-22", receivedByName: `Demo${LONG}`, note: LONG, cancelled: false, cancelReason: null, files: [], items: [{ description: LONG, quantity: "12", unit: "nos", id: "i1", returned: null, returnable: true }] }],
      notice: null,
      projects: [],
      enquiries: [],
      people: [],
      today: "2026-12-24",
      canRecord: true,
      uploadEnv: "local" as const,
    };
    const html = renderToStaticMarkup(createElement(InwardView, { data }));
    expect(html).toMatch(/<li class="[^"]*rounded-2xl[^"]*wrap-anywhere/);
    expect(html).toContain(LONG); // the text itself is shown in full, not cut
  }, 30_000); // loading the big component the first time takes 4 to 5 seconds, close to the usual limit of 5: it timed out on a busy or slower computer

  it("the Test Request Form outbox's cards break long words and its buttons wrap", async () => {
    const { OutboxView } = await import("@/components/quotations/outbox-view");
    const rows = [{ id: "o1", trfId: "t1", leadId: "l1", leadNo: "EN/2026-27/0042", company: `Demo ${LONG}`, toEmail: `${LONG.slice(0, 120)}@example.com`, subject: `Test Request Form ${LONG}`, body: "Hello", status: "WAITING", error: null, createdAt: "2026-12-22T10:00:00Z", sentAt: null }];
    const html = renderToStaticMarkup(createElement(OutboxView, { rows, connected: false }));
    expect(html).toMatch(/<li class="[^"]*rounded-2xl[^"]*wrap-anywhere/);
    expect(html).toMatch(/<div class="flex flex-wrap items-center gap-2">/);
    expect(html).toContain(LONG);
  });
});
