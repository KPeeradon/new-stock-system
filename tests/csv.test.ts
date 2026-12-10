import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/lib/csv";

const cells = (text: string) => parseCsv(text).map((r) => r.cells);

describe("parseCsv", () => {
  it("parses plain rows and ignores a trailing newline", () => {
    expect(cells("a,b,c\n1,2,3\n")).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
    expect(cells("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("handles CRLF, lone CR and a UTF-8 BOM", () => {
    expect(cells("\uFEFFa,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(cells("a,b\r1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("handles quoted cells: commas, escaped quotes, newlines", () => {
    expect(cells('name,note\n"Water, 600ml","say ""hi"""\n')).toEqual([
      ["name", "note"],
      ["Water, 600ml", 'say "hi"'],
    ]);
    expect(cells('a,b\n"line1\nline2",x')).toEqual([["a", "b"], ["line1\nline2", "x"]]);
  });

  it("keeps empty cells and Thai text", () => {
    expect(cells("sku,name,barcode\nS1,น้ำดื่ม,\n")).toEqual([
      ["sku", "name", "barcode"],
      ["S1", "น้ำดื่ม", ""],
    ]);
  });

  it("skips blank lines and rows that only contain commas", () => {
    expect(cells("a,b\n\n1,2\n,\n   ,  \n3,4\n")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
  });

  it("reports the starting line of each record, even after multi-line cells", () => {
    const r = parseCsv('a,b\n"x\ny",1\nlast,2');
    expect(r.map((x) => x.line)).toEqual([1, 2, 4]);
  });

  it("throws on an unterminated quote", () => {
    expect(() => parseCsv('a,b\n"oops,1\n')).toThrow(/Unterminated/);
  });

  it("returns nothing for empty input", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("\n\n")).toEqual([]);
  });
});
