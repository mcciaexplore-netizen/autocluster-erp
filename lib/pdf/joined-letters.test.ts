/**
 * The font joins "tt" into one shape with a single crossbar, so "Kind attention" read as "Kind atention" (Issues #112 and #135). Every PDF turns
 * the joining off: checked on the drawn purchase order, and in the source of every PDF (the invoice, sales order and report have their own checks).
 */
import { readdirSync, readFileSync } from "node:fs";
import { renderToBuffer } from "@react-pdf/renderer";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import type { OrderSheet } from "@/lib/purchase/views";
import * as po from "./purchase-order-pdf";
import { readPdf, toUnicodeMaps } from "./pdf-read";

describe("no PDF joins two t's", () => {
  it("every page style that uses the Outfit font turns joined letters off", () => {
    const files = readdirSync("lib/pdf").filter((f) => f.endsWith(".tsx"));
    let pages = 0;
    for (const f of files)
      for (const l of readFileSync(`lib/pdf/${f}`, "utf8").split("\n"))
        if (l.includes('fontFamily: "Outfit"')) {
          pages++;
          expect(l, f).toContain("fontFeatureSettings: { liga: false }");
        }
    expect(pages).toBeGreaterThanOrEqual(12);
  });

  it("the supplier order draws 'Attention' with two separate t's", async () => {
    const o = {
      id: "o", poNo: "DEMO/PO/1", version: 1, status: "APPROVED", createdAt: "2026-12-30T05:00:00Z", deptName: "Demo department", requestNo: null, pcsNo: null,
      vendor: { name: "Demo Vendor", address: "1 Demo Road", phone: null, email: null, gstin: null, contactPerson: "Asha Demo" },
      deliveryDate: null, paymentTerms: "", deliveryTerms: "", notes: "", lines: [], totals: { netPaise: 0, taxPaise: 0, totalPaise: 0 }, preparedBy: "Demo Buyer", firstApproval: null, finalApproval: null,
      org: { name: "Demo Institute", address: "", gstin: "", phone: "", email: "", website: "" },
    } as unknown as OrderSheet;
    const Pdf = Object.values(po).find((x) => typeof x === "function") as (p: { o: OrderSheet }) => React.ReactElement;
    const pdf = new Uint8Array(await renderToBuffer(createElement(Pdf, { o }) as Parameters<typeof renderToBuffer>[0]));
    expect((await readPdf(pdf)).runs.map((r) => r.text).join(" ")).toContain("Attention");
    expect(await toUnicodeMaps(pdf)).not.toContain("<0074 0074>");
  });
});
