import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../src/server/db";
import { products, saleItems, sales, stockMovements } from "../src/server/db/schema";
import { DomainError } from "../src/server/errors";
import { InsufficientStockError, checkout, voidSale } from "../src/server/services/checkout";

// These tests hit a REAL Postgres (needs DATABASE_URL + migrations applied).
// They create their own TEST- products and delete only those afterwards,
// so they are safe to run against your dev database.

const createdProductIds: number[] = [];

// Pause inside the transaction so concurrent requests really overlap.
// Without a row lock, every racer would pass the stock check during this pause.
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 60));

// Open all pool connections up front; otherwise connection setup time makes the
// "concurrent" requests run one after another and hides race conditions.
beforeAll(async () => {
  await Promise.all(Array.from({ length: 10 }, () => pool.query("select 1")));
});

async function makeProduct(stock: number, priceBaht = 10, costBaht = 6) {
  const tag = randomUUID().slice(0, 8);
  const [p] = await db
    .insert(products)
    .values({
      sku: `TEST-${tag}`,
      name: `Test ${tag}`,
      priceSatang: priceBaht * 100,
      costSatang: costBaht * 100,
    })
    .returning();
  createdProductIds.push(p.id);
  if (stock > 0) {
    await db
      .insert(stockMovements)
      .values({ productId: p.id, qtyChange: stock, type: "receive", note: "test" });
  }
  return p;
}

// Independent oracle: computes stock straight from the ledger, not via the service.
async function onHand(productId: number) {
  const [row] = await db
    .select({ qty: sql<number>`coalesce(sum(${stockMovements.qtyChange}), 0)::int` })
    .from(stockMovements)
    .where(eq(stockMovements.productId, productId));
  return row.qty;
}

afterEach(async () => {
  if (createdProductIds.length === 0) return;
  const ids = [...createdProductIds];
  createdProductIds.length = 0;

  const lines = await db
    .select({ saleId: saleItems.saleId })
    .from(saleItems)
    .where(inArray(saleItems.productId, ids));
  const saleIds = [...new Set(lines.map((l) => l.saleId))];

  await db.delete(stockMovements).where(inArray(stockMovements.productId, ids));
  await db.delete(saleItems).where(inArray(saleItems.productId, ids));
  if (saleIds.length > 0) await db.delete(sales).where(inArray(sales.id, saleIds));
  await db.delete(products).where(inArray(products.id, ids));
});

afterAll(() => pool.end());

describe("checkout", () => {
  it("reduces stock, snapshots price/cost and records the movement", async () => {
    const p = await makeProduct(10, 25, 15);

    const { sale, items } = await checkout({
      items: [{ productId: p.id, qty: 3 }],
      paymentMethod: "cash",
    });

    expect(sale.totalSatang).toBe(7500);
    expect(items[0]).toMatchObject({ qty: 3, unitPriceSatang: 2500, unitCostSatang: 1500 });
    expect(await onHand(p.id)).toBe(7);

    // Changing the price later must not rewrite history.
    await db.update(products).set({ priceSatang: 9900 }).where(eq(products.id, p.id));
    const [line] = await db.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
    expect(line.unitPriceSatang).toBe(2500);
  });

  it("applies a discount to the total", async () => {
    const p = await makeProduct(5, 100);
    const { sale } = await checkout({
      items: [{ productId: p.id, qty: 2 }],
      paymentMethod: "transfer",
      discountSatang: 1500,
    });
    expect(sale.totalSatang).toBe(20000 - 1500);
    expect(sale.discountSatang).toBe(1500);
  });

  it("rejects the whole sale when one line is short, and writes nothing", async () => {
    const enough = await makeProduct(10);
    const scarce = await makeProduct(1);

    const err = await checkout({
      items: [
        { productId: enough.id, qty: 2 },
        { productId: scarce.id, qty: 5 },
      ],
      paymentMethod: "cash",
    }).catch((e) => e);

    expect(err).toBeInstanceOf(InsufficientStockError);
    expect(err.shortages).toEqual([{ productId: scarce.id, requested: 5, available: 1 }]);

    // Atomic: the product that had enough stock was NOT touched either.
    expect(await onHand(enough.id)).toBe(10);
    expect(await onHand(scarce.id)).toBe(1);
    const lines = await db
      .select()
      .from(saleItems)
      .where(inArray(saleItems.productId, [enough.id, scarce.id]));
    expect(lines).toHaveLength(0);
  });

  it("merges duplicate lines of the same product before checking stock", async () => {
    const p = await makeProduct(4);
    await expect(
      checkout({
        items: [
          { productId: p.id, qty: 3 },
          { productId: p.id, qty: 3 },
        ],
        paymentMethod: "cash",
      }),
    ).rejects.toBeInstanceOf(InsufficientStockError);
    expect(await onHand(p.id)).toBe(4);
  });

  it("validates input", async () => {
    const p = await makeProduct(5, 10);
    const base = { paymentMethod: "cash" as const };

    await expect(checkout({ ...base, items: [] })).rejects.toMatchObject({ code: "EMPTY_CART" });
    await expect(
      checkout({ ...base, items: [{ productId: p.id, qty: 0 }] }),
    ).rejects.toMatchObject({ code: "INVALID_QTY" });
    await expect(
      checkout({ ...base, items: [{ productId: p.id, qty: 1.5 }] }),
    ).rejects.toMatchObject({ code: "INVALID_QTY" });
    await expect(
      checkout({ ...base, items: [{ productId: 999_999_999, qty: 1 }] }),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
    await expect(
      checkout({ ...base, items: [{ productId: p.id, qty: 1 }], discountSatang: 99_999 }),
    ).rejects.toMatchObject({ code: "INVALID_DISCOUNT" });

    expect(await onHand(p.id)).toBe(5);
  });
});

describe("checkout under concurrency", () => {
  it("sells the last unit exactly once when many cashiers race", async () => {
    const p = await makeProduct(1);

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        checkout(
          { items: [{ productId: p.id, qty: 1 }], paymentMethod: "cash" },
          { afterStockCheck: pause },
        ),
      ),
    );

    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(rejected).toHaveLength(7);
    for (const r of rejected) expect(r.reason).toBeInstanceOf(InsufficientStockError);
    expect(await onHand(p.id)).toBe(0); // never negative
  });

  it("keeps stock exact when carts list the same products in opposite order", async () => {
    const a = await makeProduct(100);
    const b = await makeProduct(100);

    const jobs = Array.from({ length: 20 }, (_, i) =>
      checkout({
        items:
          i % 2 === 0
            ? [
                { productId: a.id, qty: 1 },
                { productId: b.id, qty: 1 },
              ]
            : [
                { productId: b.id, qty: 1 },
                { productId: a.id, qty: 1 },
              ],
        paymentMethod: "cash",
      }, { afterStockCheck: pause }),
    );

    const results = await Promise.allSettled(jobs);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await onHand(a.id)).toBe(80);
    expect(await onHand(b.id)).toBe(80);
  });
});

describe("voidSale", () => {
  it("restores stock and cannot be voided twice", async () => {
    const p = await makeProduct(10);
    const { sale } = await checkout({
      items: [{ productId: p.id, qty: 4 }],
      paymentMethod: "cash",
    });
    expect(await onHand(p.id)).toBe(6);

    const voided = await voidSale(sale.id, { reason: "customer changed mind" });
    expect(voided.status).toBe("void");
    expect(await onHand(p.id)).toBe(10);

    await expect(voidSale(sale.id)).rejects.toMatchObject({ code: "SALE_ALREADY_VOID" });
    expect(await onHand(p.id)).toBe(10); // not restored twice
  });

  it("restores stock only once when two voids race", async () => {
    const p = await makeProduct(10);
    const { sale } = await checkout({
      items: [{ productId: p.id, qty: 4 }],
      paymentMethod: "cash",
    });

    const results = await Promise.allSettled([
      voidSale(sale.id, {}, { afterRead: pause }),
      voidSale(sale.id, {}, { afterRead: pause }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await onHand(p.id)).toBe(10);
  });

  it("reports unknown sales", async () => {
    await expect(voidSale(999_999_999)).rejects.toBeInstanceOf(DomainError);
    await expect(voidSale(999_999_999)).rejects.toMatchObject({ code: "SALE_NOT_FOUND" });
  });
});
