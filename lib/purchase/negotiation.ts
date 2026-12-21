/**
 * Negotiating a vendor's quotation (Pratik's answer 6 for Module 9): each round records the price the vendor offered and a note. Plain
 * data and functions, safe in the browser, the server and the tests.
 */
import { MAX_RUPEES } from "./pcs";
import { cleanLine, cleanText, LIMIT } from "./limits";
import { rupeesToPaise } from "@/lib/quotes/lines";

/** How many rounds one quotation may keep (a typing-slip limit). */
export const MAX_ROUNDS = 50;

export interface NegotiationInput {
  /** The base price the vendor now offers, rupees. */
  offered: string;
  note: string;
  /** Also change the quotation's base price to this offer (the PCS then compares it). */
  applyToQuote: boolean;
}

export interface NegotiationValues {
  offeredPaise: number;
  note: string;
  applyToQuote: boolean;
}

export function cleanNegotiationInput(raw: Partial<NegotiationInput>): NegotiationValues {
  const t = cleanLine(raw.offered, 20, "the offered price");
  const p = t ? rupeesToPaise(t) : null;
  if (p == null || p > MAX_RUPEES * 100) throw new Error("Please write the price the vendor now offers in rupees, like 25000 or 25,000.50.");
  if (p <= 0) throw new Error("The offered price must be more than 0.");
  return { offeredPaise: p, note: cleanText(raw.note, LIMIT.line, "the note"), applyToQuote: raw.applyToQuote !== false };
}

export interface RoundLike {
  roundNo: number;
  wasPaise: number;
  offeredPaise: number;
}

/** What the negotiation achieved: the price before the first round, the latest offer, and the difference (positive = saved). */
export function negotiationResult(rounds: readonly RoundLike[]): { firstPaise: number; latestPaise: number; savedPaise: number; savedPct: string } | null {
  if (!rounds.length) return null;
  const sorted = [...rounds].sort((a, b) => a.roundNo - b.roundNo);
  const first = sorted[0].wasPaise;
  const latest = sorted[sorted.length - 1].offeredPaise;
  const saved = first - latest;
  return { firstPaise: first, latestPaise: latest, savedPaise: saved, savedPct: first > 0 ? `${((saved / first) * 100).toFixed(1)}%` : "0.0%" };
}
