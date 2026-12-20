import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";

describe("parseCsv", () => {
  it("reads plain rows, with Windows or Unix line ends and no blank row at the end", () => {
    expect(parseCsv("a,b,c\r\n1,2,3\r\n")).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("keeps commas, doubled quotes and line breaks inside quotes", () => {
    expect(parseCsv('name,notes\n"Press, large","He said ""ok""\nand left"')).toEqual([["name", "notes"], ["Press, large", 'He said "ok"\nand left']]);
  });

  it("drops a leading byte-order mark and keeps empty cells", () => {
    expect(parseCsv("\uFEFFa,b,c\n1,,3")).toEqual([["a", "b", "c"], ["1", "", "3"]]);
  });

  it("works out the separator from the first line: semicolons and tabs as well as commas", () => {
    expect(parseCsv("a;b;c\n1;2,5;3")).toEqual([["a", "b", "c"], ["1", "2,5", "3"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv('"a;b",c\n1,2')).toEqual([["a;b", "c"], ["1", "2"]]);
  });

  it("gives nothing for an empty file", () => {
    expect(parseCsv("")).toEqual([]);
  });
});
