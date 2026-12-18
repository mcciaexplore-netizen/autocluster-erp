/**
 * A small CSV reader (pure, no library): quoted fields, doubled quotes, line breaks inside quotes,
 * a leading byte-order mark, and a comma, semicolon or tab between fields (Excel in some regions
 * saves with semicolons). Returns the rows as lists of text.
 */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let wasQuoted = false;
  const endField = () => {
    row.push(wasQuoted ? field : field.trim());
    field = "";
    wasQuoted = false;
  };
  const endRow = () => {
    endField();
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field.trim() === "") {
      inQuotes = true;
      wasQuoted = true;
      field = "";
    } else if (c === delimiter) endField();
    else if (c === "\r") {
      if (text[i + 1] === "\n") i++;
      endRow();
    } else if (c === "\n") endRow();
    else field += c;
  }
  if (field !== "" || row.length) endRow();
  return rows;
}

/** The delimiter used by the first line (outside quotes): whichever of , ; tab appears most. */
function detectDelimiter(text: string): string {
  const firstLine = (() => {
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '"') inQuotes = !inQuotes;
      else if (!inQuotes && (text[i] === "\n" || text[i] === "\r")) return text.slice(0, i);
    }
    return text;
  })();
  const count = (d: string) => {
    let n = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && ch === d) n++;
    }
    return n;
  };
  const best = [",", ";", "\t"].map((d) => ({ d, n: count(d) })).sort((a, b) => b.n - a.n)[0];
  return best.n > 0 ? best.d : ",";
}
