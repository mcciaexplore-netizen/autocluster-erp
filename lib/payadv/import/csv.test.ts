import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";

describe("parseCsv", () => {
  it("reads plain rows, CRLF or LF, and skips blank lines", () => {
    expect(parseCsv("a,b,c\r\n1,2,3\n\n4,5,6\n")).toEqual([["a", "b", "c"], ["1", "2", "3"], ["4", "5", "6"]]);
  });
  it("handles quotes, doubled quotes, commas and line breaks inside quotes", () => {
    expect(parseCsv('name,notes\n"Acme, Inc","said ""hi""\nthen left"\n')).toEqual([["name", "notes"], ["Acme, Inc", 'said "hi"\nthen left']]);
  });
  it("drops a byte-order mark and detects semicolons or tabs", () => {
    expect(parseCsv("﻿a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("keeps empty cells and trims unquoted ones", () => {
    expect(parseCsv("a,b,c\n 1 ,,3")).toEqual([["a", "b", "c"], ["1", "", "3"]]);
  });
  it("does not need a final newline", () => expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]));
});
