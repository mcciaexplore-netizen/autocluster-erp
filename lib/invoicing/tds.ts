/** Tax the customer deducted before paying (TDS): the sections, the certificate, and the quarters Accounts matches certificates by. Plain functions. */
export const TDS_SECTIONS = { "194J": "194J: professional or technical services", "194I": "194-I: rent", "194C": "194C: contracts", OTHER: "Other section" } as const;
export type TdsSection = keyof typeof TDS_SECTIONS;
export const isTdsSection = (s: string): s is TdsSection => Object.prototype.hasOwnProperty.call(TDS_SECTIONS, s);
export const sectionShort = (s: string | null): string => (!s ? "Not recorded" : s === "194I" ? "194-I" : s === "OTHER" ? "Other" : s);
export const CERTIFICATE_MAX = 60;

export interface Quarter {
  /** "2026-Q3": the financial year's first calendar year, and the quarter counted from April. */
  key: string;
  label: string;
  from: string;
  to: string;
}

const SPAN = [["04-01", "06-30", "April to June"], ["07-01", "09-30", "July to September"], ["10-01", "12-31", "October to December"], ["01-01", "03-31", "January to March"]] as const;

function quarterOf(fy: number, q: number): Quarter {
  const y = q === 4 ? fy + 1 : fy;
  const [from, to, words] = SPAN[q - 1];
  return { key: `${fy}-Q${q}`, label: `Q${q}, ${words} ${y}`, from: `${y}-${from}`, to: `${y}-${to}` };
}

/** The quarter a day falls in, as the income-tax year counts them (Q1 is April to June). */
export function quarterOfDay(day: string): Quarter {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return m <= 3 ? quarterOf(y - 1, 4) : quarterOf(y, Math.ceil((m - 3) / 3));
}

export function parseQuarter(key: string | null | undefined): Quarter | null {
  const m = /^(20\d\d)-Q([1-4])$/.exec(key ?? "");
  return m ? quarterOf(Number(m[1]), Number(m[2])) : null;
}

/** The quarter of `today` and the ones before it, newest first. */
export function recentQuarters(today: string, count = 9): Quarter[] {
  const now = quarterOfDay(today);
  let fy = Number(now.key.slice(0, 4));
  let q = Number(now.key.slice(-1));
  const out: Quarter[] = [];
  while (out.length < count) {
    out.push(quarterOf(fy, q));
    if (--q === 0) { q = 4; fy--; }
  }
  return out;
}
