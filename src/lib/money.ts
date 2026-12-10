// Money is always integer satang (THB x 100). Floats are only used for display.

export function formatBaht(satang: number): string {
  return new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" }).format(
    satang / 100,
  );
}

/** "12.5" -> 1250. Returns null for anything that is not a plain amount with up to 2 decimals. */
export function bahtToSatang(input: string): number | null {
  const s = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/**
 * Like bahtToSatang, but also accepts thousands separators ("1,200.50"),
 * which spreadsheets often put in exported CSV cells.
 */
export function parseBaht(input: string): number | null {
  const s = input.trim();
  const plain = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s) ? s.replaceAll(",", "") : s;
  return bahtToSatang(plain);
}
