import { and, asc, eq, getTableColumns, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { categories, products } from "../db/schema";
import { translateDbError } from "../db-errors";
import { DomainError } from "../errors";

// Correlated subquery written as plain SQL (explicit names) so it stays correct
// regardless of how Drizzle qualifies columns in single-table queries.
const onHandSql = sql<number>`coalesce((select sum(m.qty_change) from stock_movements m where m.product_id = "products"."id"), 0)::int`;

const productColumns = { ...getTableColumns(products), onHand: onHandSql };

type ListParams = {
  q?: string;
  barcode?: string;
  categoryId?: number;
  lowStock?: boolean;
  includeInactive?: boolean;
  limit: number;
  offset: number;
};

/** Escape LIKE wildcards so user input like "100%" is matched literally. */
function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listProducts(params: ListParams) {
  const filters = [];
  if (params.q) {
    const pattern = `%${escapeLike(params.q)}%`;
    filters.push(or(ilike(products.name, pattern), ilike(products.sku, pattern)));
  }
  if (params.barcode) filters.push(eq(products.barcode, params.barcode));
  if (params.categoryId) filters.push(eq(products.categoryId, params.categoryId));
  if (!params.includeInactive) filters.push(eq(products.isActive, true));
  if (params.lowStock) filters.push(sql`${onHandSql} <= ${products.reorderPoint}`);
  const where = filters.length > 0 ? and(...filters) : undefined;

  const [items, [{ total }]] = await Promise.all([
    db
      .select(productColumns)
      .from(products)
      .where(where)
      .orderBy(asc(products.name), asc(products.id))
      .limit(params.limit)
      .offset(params.offset),
    db.select({ total: sql<number>`count(*)::int` }).from(products).where(where),
  ]);

  return { items, total, limit: params.limit, offset: params.offset };
}

export async function getProduct(id: number) {
  const [product] = await db.select(productColumns).from(products).where(eq(products.id, id));
  if (!product) throw new DomainError("PRODUCT_NOT_FOUND", `Product ${id} not found`);
  return product;
}

export async function createProduct(input: typeof products.$inferInsert) {
  try {
    const [created] = await db.insert(products).values(input).returning();
    return { ...created, onHand: 0 };
  } catch (err) {
    throw translateDbError(err);
  }
}

export async function updateProduct(
  id: number,
  patch: Partial<Omit<typeof products.$inferInsert, "id" | "createdAt" | "updatedAt">>,
) {
  try {
    const [updated] = await db
      .update(products)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(products.id, id))
      .returning({ id: products.id });
    if (!updated) throw new DomainError("PRODUCT_NOT_FOUND", `Product ${id} not found`);
  } catch (err) {
    throw translateDbError(err);
  }
  return getProduct(id);
}

export async function listCategories(q?: string) {
  return db
    .select()
    .from(categories)
    .where(q ? ilike(categories.name, `%${escapeLike(q)}%`) : undefined)
    .orderBy(asc(categories.name));
}

export async function createCategory(name: string) {
  try {
    const [created] = await db.insert(categories).values({ name }).returning();
    return created;
  } catch (err) {
    throw translateDbError(err);
  }
}
