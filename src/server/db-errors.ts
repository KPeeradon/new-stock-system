import { DomainError } from "./errors";

/** Drizzle wraps driver errors; walk the cause chain to find the Postgres error. */
function pgError(err: unknown): { code?: string; constraint?: string } | undefined {
  let e: unknown = err;
  for (let i = 0; e && i < 5; i++) {
    const o = e as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof o.code === "string" && /^\d{5}$/.test(o.code)) {
      return { code: o.code, constraint: typeof o.constraint === "string" ? o.constraint : undefined };
    }
    e = o.cause;
  }
  return undefined;
}

/** Turn unique/foreign-key violations into friendly DomainErrors. Other errors pass through. */
export function translateDbError(err: unknown): unknown {
  const pg = pgError(err);
  if (!pg) return err;
  const c = pg.constraint ?? "";
  if (pg.code === "23505") {
    if (c.includes("sku")) return new DomainError("SKU_TAKEN", "SKU already exists");
    if (c.includes("barcode")) return new DomainError("BARCODE_TAKEN", "Barcode already exists");
    if (c.includes("categories")) return new DomainError("CATEGORY_TAKEN", "Category already exists");
  }
  if (pg.code === "23503") return new DomainError("CATEGORY_NOT_FOUND", "Category does not exist");
  return err;
}
