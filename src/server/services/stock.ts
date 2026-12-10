import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { products, stockMovements } from "../db/schema";
import { DomainError } from "../errors";

/**
 * Receive goods into stock. Writes `receive` movements (never edits a quantity directly)
 * and returns the new on-hand quantity per product. All-or-nothing.
 */
export async function receiveStock(input: {
  items: { productId: number; qty: number }[];
  note?: string;
  createdBy?: number;
}) {
  const ids = [...new Set(input.items.map((i) => i.productId))];

  return db.transaction(async (tx) => {
    const found = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(inArray(products.id, ids), eq(products.isActive, true)));
    const foundIds = new Set(found.map((f) => f.id));
    const missing = ids.filter((id) => !foundIds.has(id));
    if (missing.length > 0) {
      throw new DomainError(
        "PRODUCT_NOT_FOUND",
        `Product(s) not found or inactive: ${missing.join(", ")}`,
      );
    }

    const movements = await tx
      .insert(stockMovements)
      .values(
        input.items.map((i) => ({
          productId: i.productId,
          qtyChange: i.qty,
          type: "receive" as const,
          note: input.note,
          createdBy: input.createdBy,
        })),
      )
      .returning();

    const stock = await tx
      .select({
        productId: stockMovements.productId,
        qtyOnHand: sql<number>`coalesce(sum(${stockMovements.qtyChange}), 0)::int`,
      })
      .from(stockMovements)
      .where(inArray(stockMovements.productId, ids))
      .groupBy(stockMovements.productId);

    return { movements, stock };
  });
}
