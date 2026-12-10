import { inArray } from "drizzle-orm";
import { parseCsv, type CsvRecord } from "../../lib/csv";
import { parseBaht } from "../../lib/money";
import { db } from "../db";
import { translateDbError } from "../db-errors";
import { categories, products, stockMovements } from "../db/schema";
import { DomainError } from "../errors";

export const MAX_IMPORT_ROWS = 5000;

const KNOWN_COLUMNS = [
  "sku", "name", "barcode", "category", "unit", "cost", "price", "reorder_point", "stock",
];
const MAX_SATANG = 100_000_000;
const MAX_QTY = 1_000_000;
const CHUNK = 500;

export type RowResult = {
  line: number;
  sku: string;
  name: string;
  status: "create" | "skip" | "error";
  message?: string;
};

export type ImportReport = {
  rows: RowResult[];
  summary: { create: number; skip: number; error: number };
  newCategories: string[];
  unknownColumns: string[];
  /** true only when data was actually written */
  imported: boolean;
};

type ParsedRow = {
  line: number;
  sku: string;
  name: string;
  barcode: string | null;
  category: string | null;
  unit: string;
  costSatang: number;
  priceSatang: number;
  reorderPoint: number;
  stock: number;
};

const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_");

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function parseRow(
  rec: CsvRecord,
  cell: (rec: CsvRecord, name: string) => string,
): { row?: ParsedRow; errors: string[] } {
  const errors: string[] = [];
  const text = (name: string, max: number, required = false) => {
    const v = cell(rec, name);
    if (required && !v) errors.push(`${name} is required`);
    if (v.length > max) errors.push(`${name} is longer than ${max} characters`);
    return v;
  };
  const money = (name: string) => {
    const v = cell(rec, name);
    if (v === "") return 0;
    const satang = parseBaht(v);
    if (satang === null || satang > MAX_SATANG) {
      errors.push(`${name} must be an amount like 12.50`);
      return 0;
    }
    return satang;
  };
  const whole = (name: string) => {
    const v = cell(rec, name);
    if (v === "") return 0;
    if (!/^\d+$/.test(v) || Number(v) > MAX_QTY) {
      errors.push(`${name} must be a whole number up to ${MAX_QTY}`);
      return 0;
    }
    return Number(v);
  };

  const sku = text("sku", 64, true);
  const name = text("name", 200, true);
  const barcode = text("barcode", 64);
  const category = text("category", 100);
  const unit = text("unit", 20) || "pcs";
  const costSatang = money("cost");
  const priceSatang = money("price");
  const reorderPoint = whole("reorder_point");
  const stock = whole("stock");

  if (errors.length > 0) return { errors };
  return {
    errors,
    row: {
      line: rec.line,
      sku,
      name,
      barcode: barcode || null,
      category: category || null,
      unit,
      costSatang,
      priceSatang,
      reorderPoint,
      stock,
    },
  };
}

/**
 * Import products from CSV text.
 *
 * Columns: sku*, name*, barcode, category, unit, cost, price (baht), reorder_point, stock.
 *  - create-only: a SKU that already exists is skipped, never overwritten
 *  - `stock` is the opening quantity, applied only to products created by this import
 *  - all-or-nothing: if any row has an error nothing is written
 *  - dryRun validates and reports without writing
 */
export async function importProductsCsv(
  csv: string,
  opts: { dryRun: boolean },
): Promise<ImportReport> {
  let records: CsvRecord[];
  try {
    records = parseCsv(csv);
  } catch (e) {
    throw new DomainError("CSV_INVALID", (e as Error).message);
  }
  if (records.length === 0) throw new DomainError("CSV_EMPTY", "The file is empty");

  const headers = records[0].cells.map(normalizeHeader);
  const missing = ["sku", "name"].filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    throw new DomainError("CSV_MISSING_COLUMNS", `Missing required column(s): ${missing.join(", ")}`);
  }
  const dataRecords = records.slice(1);
  if (dataRecords.length === 0) throw new DomainError("CSV_EMPTY", "The file has no data rows");
  if (dataRecords.length > MAX_IMPORT_ROWS) {
    throw new DomainError("CSV_TOO_LARGE", `At most ${MAX_IMPORT_ROWS} rows per import`);
  }
  const unknownColumns = headers.filter((h) => h !== "" && !KNOWN_COLUMNS.includes(h));
  const cell = (rec: CsvRecord, name: string) => {
    const i = headers.indexOf(name);
    return i === -1 ? "" : (rec.cells[i] ?? "").trim();
  };

  // 1) validate each row, and find duplicates inside the file
  const results: RowResult[] = [];
  const parsed: (ParsedRow | null)[] = [];
  const firstLineOfSku = new Map<string, number>();
  const skuOfBarcode = new Map<string, string>();
  for (const rec of dataRecords) {
    const { row, errors } = parseRow(rec, cell);
    const base = { line: rec.line, sku: cell(rec, "sku"), name: cell(rec, "name") };
    if (row) {
      const dupLine = firstLineOfSku.get(row.sku);
      if (dupLine !== undefined) errors.push(`duplicate SKU in file (first on line ${dupLine})`);
      else firstLineOfSku.set(row.sku, row.line);
      if (row.barcode) {
        const owner = skuOfBarcode.get(row.barcode);
        if (owner !== undefined) errors.push(`barcode is also used by ${owner} in this file`);
        else skuOfBarcode.set(row.barcode, row.sku);
      }
    }
    if (errors.length > 0 || !row) {
      results.push({ ...base, status: "error", message: errors.join("; ") });
      parsed.push(null);
    } else {
      results.push({ ...base, status: "create" });
      parsed.push(row);
    }
  }

  // 2) compare with what is already in the database
  const candidates = parsed.filter((p): p is ParsedRow => p !== null);
  const existingSkus = new Set<string>();
  const barcodeOwner = new Map<string, string>();
  if (candidates.length > 0) {
    for (const part of chunks(candidates.map((c) => c.sku))) {
      const rows = await db.select({ sku: products.sku }).from(products).where(inArray(products.sku, part));
      for (const r of rows) existingSkus.add(r.sku);
    }
    const barcodes = candidates.filter((c) => c.barcode && !existingSkus.has(c.sku)).map((c) => c.barcode!);
    for (const part of chunks(barcodes)) {
      const rows = await db
        .select({ sku: products.sku, barcode: products.barcode })
        .from(products)
        .where(inArray(products.barcode, part));
      for (const r of rows) if (r.barcode) barcodeOwner.set(r.barcode, r.sku);
    }
  }

  const toCreate: ParsedRow[] = [];
  parsed.forEach((row, i) => {
    if (!row) return;
    if (existingSkus.has(row.sku)) {
      results[i].status = "skip";
      results[i].message = "SKU already exists (left unchanged)";
    } else if (row.barcode && barcodeOwner.has(row.barcode)) {
      results[i].status = "error";
      results[i].message = `barcode is already used by ${barcodeOwner.get(row.barcode)}`;
    } else {
      toCreate.push(row);
    }
  });

  // 3) categories: match existing ones case-insensitively, create the rest
  const existingCategories = await db.select().from(categories);
  const categoryId = new Map(existingCategories.map((c) => [c.name.toLowerCase(), c.id]));
  const newCategories: string[] = [];
  for (const row of toCreate) {
    if (row.category && !categoryId.has(row.category.toLowerCase())) {
      categoryId.set(row.category.toLowerCase(), -1); // placeholder until inserted
      newCategories.push(row.category);
    }
  }

  const summary = {
    create: results.filter((r) => r.status === "create").length,
    skip: results.filter((r) => r.status === "skip").length,
    error: results.filter((r) => r.status === "error").length,
  };
  const report: ImportReport = { rows: results, summary, newCategories, unknownColumns, imported: false };

  if (opts.dryRun) return report;
  if (summary.error > 0) {
    throw new DomainError("IMPORT_HAS_ERRORS", "Fix the errors in the file; nothing was imported", report);
  }
  if (toCreate.length === 0) return report; // everything already exists

  // 4) write everything in ONE transaction
  try {
    await db.transaction(async (tx) => {
      for (const name of newCategories) {
        const [c] = await tx.insert(categories).values({ name }).returning();
        categoryId.set(name.toLowerCase(), c.id);
      }
      const idBySku = new Map<string, number>();
      for (const part of chunks(toCreate)) {
        const inserted = await tx
          .insert(products)
          .values(
            part.map((r) => ({
              sku: r.sku,
              name: r.name,
              barcode: r.barcode,
              categoryId: r.category ? categoryId.get(r.category.toLowerCase())! : null,
              unit: r.unit,
              costSatang: r.costSatang,
              priceSatang: r.priceSatang,
              reorderPoint: r.reorderPoint,
            })),
          )
          .returning({ id: products.id, sku: products.sku });
        for (const p of inserted) idBySku.set(p.sku, p.id);
      }
      const opening = toCreate
        .filter((r) => r.stock > 0)
        .map((r) => ({
          productId: idBySku.get(r.sku)!,
          qtyChange: r.stock,
          type: "receive" as const,
          note: "Opening stock (CSV import)",
        }));
      for (const part of chunks(opening)) await tx.insert(stockMovements).values(part);
    });
  } catch (err) {
    throw translateDbError(err);
  }

  report.imported = true;
  return report;
}
