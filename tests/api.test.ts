import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { POST as checkoutPOST } from "../src/app/api/checkout/route";
import { POST as voidPOST } from "../src/app/api/sales/[id]/void/route";
import { db, pool } from "../src/server/db";
import { products, saleItems, sales, stockMovements } from "../src/server/db/schema";

// Calls the route handlers directly with real Request objects against a real Postgres.
// (Same cleanup approach as checkout.test.ts: only TEST- products are created and removed.)

const createdProductIds: number[] = [];

async function makeProduct(stock: number, priceBaht = 10) {
  const tag = randomUUID().slice(0, 8);
  const [p] = await db
    .insert(products)
    .values({ sku: `TEST-${tag}`, name: `Test ${tag}`, priceSatang: priceBaht * 100, costSatang: 500 })
    .returning();
  createdProductIds.push(p.id);
  if (stock > 0) {
    await db.insert(stockMovements).values({ productId: p.id, qtyChange: stock, type: "receive" });
  }
  return p;
}

async function onHand(productId: number) {
  const [row] = await db
    .select({ qty: sql<number>`coalesce(sum(${stockMovements.qtyChange}), 0)::int` })
    .from(stockMovements)
    .where(eq(stockMovements.productId, productId));
  return row.qty;
}

function postCheckout(body: unknown) {
  return checkoutPOST(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

function postVoid(id: string, body?: unknown) {
  return voidPOST(
    new Request(`http://localhost/api/sales/${id}/void`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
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

describe("POST /api/checkout", () => {
  it("201: creates the sale and reduces stock", async () => {
    const p = await makeProduct(10, 25);
    const res = await postCheckout({
      items: [{ productId: p.id, qty: 2 }],
      paymentMethod: "cash",
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.sale.totalSatang).toBe(5000);
    expect(body.items).toHaveLength(1);
    expect(await onHand(p.id)).toBe(8);
  });

  it("ignores a client-supplied createdBy", async () => {
    const p = await makeProduct(5);
    const res = await postCheckout({
      items: [{ productId: p.id, qty: 1 }],
      paymentMethod: "cash",
      createdBy: 999_999, // would violate the FK if it reached the DB
    });
    expect(res.status).toBe(201);
    expect((await res.json()).sale.createdBy).toBeNull();
  });

  it("409: insufficient stock, with details", async () => {
    const p = await makeProduct(1);
    const res = await postCheckout({
      items: [{ productId: p.id, qty: 3 }],
      paymentMethod: "cash",
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("INSUFFICIENT_STOCK");
    expect(body.error.details).toEqual([{ productId: p.id, requested: 3, available: 1 }]);
    expect(await onHand(p.id)).toBe(1);
  });

  it("404: unknown product", async () => {
    const res = await postCheckout({
      items: [{ productId: 999_999_999, qty: 1 }],
      paymentMethod: "cash",
    });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("400: validation errors", async () => {
    const p = await makeProduct(5);
    const bad = [
      { items: [], paymentMethod: "cash" },
      { items: [{ productId: p.id, qty: 0 }], paymentMethod: "cash" },
      { items: [{ productId: p.id, qty: 1.5 }], paymentMethod: "cash" },
      { items: [{ productId: p.id, qty: 1 }], paymentMethod: "bitcoin" },
      { items: [{ productId: p.id, qty: 1 }] },
      { items: [{ productId: p.id, qty: 1 }], paymentMethod: "cash", discountSatang: -5 },
    ];
    for (const body of bad) {
      const res = await postCheckout(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
    expect(await onHand(p.id)).toBe(5);
  });

  it("400: discount larger than the subtotal", async () => {
    const p = await makeProduct(5, 10);
    const res = await postCheckout({
      items: [{ productId: p.id, qty: 1 }],
      paymentMethod: "cash",
      discountSatang: 5000,
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_DISCOUNT");
  });

  it("400: invalid or empty JSON", async () => {
    for (const raw of ["{not json", ""]) {
      const res = await postCheckout(raw);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("INVALID_JSON");
    }
  });
});

describe("POST /api/sales/:id/void", () => {
  async function makeSale() {
    const p = await makeProduct(10);
    const res = await postCheckout({
      items: [{ productId: p.id, qty: 4 }],
      paymentMethod: "cash",
    });
    const { sale } = await res.json();
    return { p, saleId: sale.id as number };
  }

  it("200: voids the sale and restores stock; a second void is 409", async () => {
    const { p, saleId } = await makeSale();
    expect(await onHand(p.id)).toBe(6);

    const res = await postVoid(String(saleId), { reason: "wrong item" });
    expect(res.status).toBe(200);
    expect((await res.json()).sale.status).toBe("void");
    expect(await onHand(p.id)).toBe(10);

    const again = await postVoid(String(saleId));
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("SALE_ALREADY_VOID");
    expect(await onHand(p.id)).toBe(10);
  });

  it("works with no request body", async () => {
    const { saleId } = await makeSale();
    const res = await postVoid(String(saleId));
    expect(res.status).toBe(200);
  });

  it("404: unknown sale", async () => {
    const res = await postVoid("999999999");
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("SALE_NOT_FOUND");
  });

  it("400: malformed id", async () => {
    for (const id of ["abc", "0", "-1", "1e3", "1.5"]) {
      const res = await postVoid(id);
      expect(res.status, id).toBe(400);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });
});
