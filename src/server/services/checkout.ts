import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { DomainError } from "../errors";
import { products, saleItems, sales, stockMovements } from "../db/schema";

export type PaymentMethod = (typeof sales.$inferInsert)["paymentMethod"];

export type CheckoutInput = {
  items: { productId: number; qty: number }[];
  paymentMethod: PaymentMethod;
  discountSatang?: number;
  createdBy?: number;
};

/** Test-only seams: let tests pause inside the transaction so races become deterministic. */
export type TestHooks = { afterStockCheck?: () => Promise<void> };

export type Shortage = { productId: number; requested: number; available: number };

export class InsufficientStockError extends DomainError {
  readonly shortages: Shortage[];
  constructor(shortages: Shortage[]) {
    super(
      "INSUFFICIENT_STOCK",
      `Insufficient stock for product(s): ${shortages.map((s) => s.productId).join(", ")}`,
      shortages,
    );
    this.name = "InsufficientStockError";
    this.shortages = shortages;
  }
}

function normalizeItems(items: CheckoutInput["items"]) {
  if (!items || items.length === 0) {
    throw new DomainError("EMPTY_CART", "Cart is empty");
  }
  // Merge duplicate lines of the same product so we lock/check each product once.
  const merged = new Map<number, number>();
  for (const { productId, qty } of items) {
    if (!Number.isInteger(productId) || !Number.isInteger(qty) || qty <= 0) {
      throw new DomainError("INVALID_QTY", "Quantity must be a positive integer");
    }
    merged.set(productId, (merged.get(productId) ?? 0) + qty);
  }
  // Ascending id order = consistent lock order across all transactions (no deadlocks).
  return [...merged.entries()]
    .map(([productId, qty]) => ({ productId, qty }))
    .sort((a, b) => a.productId - b.productId);
}

/**
 * Sell items: creates the sale, its line items (price/cost snapshots) and the
 * negative stock movements in ONE transaction. Rejects if any product would go negative.
 *
 * Why it is safe under concurrency:
 *  1. We lock the product rows (SELECT ... FOR UPDATE) in ascending id order.
 *  2. Only then do we read the on-hand quantity from the ledger. Under READ COMMITTED
 *     each statement sees a fresh snapshot, so we see every checkout that committed
 *     while we were waiting for the lock.
 *  3. Anyone else selling the same product waits at step 1 until we commit or roll back.
 */
export async function checkout(input: CheckoutInput, hooks: TestHooks = {}) {
  const lines = normalizeItems(input.items);
  const ids = lines.map((l) => l.productId);

  return db.transaction(async (tx) => {
    const locked = await tx
      .select()
      .from(products)
      .where(inArray(products.id, ids))
      .orderBy(products.id)
      .for("update");

    const byId = new Map(locked.map((p) => [p.id, p]));
    for (const id of ids) {
      const p = byId.get(id);
      if (!p || !p.isActive) {
        throw new DomainError("PRODUCT_NOT_FOUND", `Product ${id} not found or inactive`);
      }
    }

    const onHandRows = await tx
      .select({
        productId: stockMovements.productId,
        onHand: sql<number>`coalesce(sum(${stockMovements.qtyChange}), 0)::int`,
      })
      .from(stockMovements)
      .where(inArray(stockMovements.productId, ids))
      .groupBy(stockMovements.productId);
    const onHand = new Map(onHandRows.map((r) => [r.productId, r.onHand]));

    const shortages: Shortage[] = [];
    for (const l of lines) {
      const available = onHand.get(l.productId) ?? 0;
      if (available < l.qty) {
        shortages.push({ productId: l.productId, requested: l.qty, available });
      }
    }
    if (shortages.length > 0) throw new InsufficientStockError(shortages);

    await hooks.afterStockCheck?.();

    const subtotal = lines.reduce(
      (sum, l) => sum + byId.get(l.productId)!.priceSatang * l.qty,
      0,
    );
    const discount = input.discountSatang ?? 0;
    if (!Number.isInteger(discount) || discount < 0 || discount > subtotal) {
      throw new DomainError("INVALID_DISCOUNT", "Discount must be between 0 and the subtotal");
    }

    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const [sale] = await tx
      .insert(sales)
      .values({
        // Good enough for now. Later: a per-day running number.
        receiptNo: `R${day}-${randomUUID().slice(0, 8).toUpperCase()}`,
        totalSatang: subtotal - discount,
        discountSatang: discount,
        paymentMethod: input.paymentMethod,
        createdBy: input.createdBy,
      })
      .returning();

    const items = await tx
      .insert(saleItems)
      .values(
        lines.map((l) => ({
          saleId: sale.id,
          productId: l.productId,
          qty: l.qty,
          unitPriceSatang: byId.get(l.productId)!.priceSatang,
          unitCostSatang: byId.get(l.productId)!.costSatang,
        })),
      )
      .returning();

    await tx.insert(stockMovements).values(
      lines.map((l) => ({
        productId: l.productId,
        qtyChange: -l.qty,
        type: "sale" as const,
        refType: "sale",
        refId: sale.id,
        createdBy: input.createdBy,
      })),
    );

    return { sale, items };
  });
}

/** Void a sale: mark it void and put the stock back with `sale_void` movements. */
export async function voidSale(
  saleId: number,
  opts: { createdBy?: number; reason?: string } = {},
  hooks: { afterRead?: () => Promise<void> } = {},
) {
  return db.transaction(async (tx) => {
    // Row lock on the sale prevents two simultaneous voids restoring stock twice.
    const [sale] = await tx.select().from(sales).where(eq(sales.id, saleId)).for("update");
    if (!sale) throw new DomainError("SALE_NOT_FOUND", `Sale ${saleId} not found`);
    if (sale.status === "void") {
      throw new DomainError("SALE_ALREADY_VOID", `Sale ${saleId} is already void`);
    }

    const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, saleId));

    await hooks.afterRead?.();

    await tx.update(sales).set({ status: "void" }).where(eq(sales.id, saleId));
    await tx.insert(stockMovements).values(
      items.map((i) => ({
        productId: i.productId,
        qtyChange: i.qty,
        type: "sale_void" as const,
        refType: "sale",
        refId: saleId,
        note: opts.reason,
        createdBy: opts.createdBy,
      })),
    );

    return { ...sale, status: "void" as const };
  });
}
