import { describe, expect, it } from "vitest";
import { bahtToSatang, formatBaht, parseBaht } from "../src/lib/money";

describe("bahtToSatang", () => {
  it("converts plain amounts exactly (no float rounding)", () => {
    expect(bahtToSatang("12")).toBe(1200);
    expect(bahtToSatang("12.5")).toBe(1250);
    expect(bahtToSatang("12.05")).toBe(1205);
    expect(bahtToSatang("0.1")).toBe(10);
    expect(bahtToSatang(" 19.99 ")).toBe(1999);
    expect(bahtToSatang("1.15")).toBe(115); // 1.15 * 100 = 114.99999999999999 with floats
  });

  it("rejects anything else", () => {
    for (const bad of ["", "abc", "-1", "1.234", "1,000", "1e3", ".5", "5."]) {
      expect(bahtToSatang(bad), bad).toBeNull();
    }
  });
});

describe("formatBaht", () => {
  it("formats satang as THB with 2 decimals", () => {
    expect(formatBaht(123456)).toContain("1,234.56");
    expect(formatBaht(0)).toContain("0.00");
  });
});

describe("parseBaht", () => {
  it("accepts thousands separators and plain amounts", () => {
    expect(parseBaht("1,200.50")).toBe(120050);
    expect(parseBaht("12,345")).toBe(1234500);
    expect(parseBaht(" 7 ")).toBe(700);
    expect(parseBaht("4.5")).toBe(450);
  });

  it("rejects ambiguous or malformed input", () => {
    for (const bad of ["", "12,34", "1,2", "1,2000", "1.234", "abc", "-5", "1,200,"]) {
      expect(parseBaht(bad), bad).toBeNull();
    }
  });
});
