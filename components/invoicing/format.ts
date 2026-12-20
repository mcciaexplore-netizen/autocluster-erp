/**
 * Plain helpers the Invoicing screens share. Kept out of doc-parts.tsx on purpose: that file is a client file, and a server component cannot
 * call a function (or read a table) that lives in a client file.
 */
import { formatINR } from "@/lib/pricing";

export const rupees = (paise: number) => formatINR(paise);
export const rs = (s: string | number | null | undefined) => formatINR(Math.round(Number(s ?? 0) * 100));

export const KIND_TAG: Record<string, string> = { TAX: "Tax invoice", PROFORMA: "Proforma invoice", CREDIT: "Credit note", DEBIT: "Debit note" };
