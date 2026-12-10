import { randomUUID } from "node:crypto";
import { eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as categoriesGET, POST as categoriesPOST } from "../src/app/api/categories/route";
import { POST as checkoutPOST } from "../src/app/api/checkout/route";
import { GET as productGET, PATCH as productPATCH } from "../src/app/api/products/[id]/route";
import { GET as productsGET, POST as productsPOST } from "../src/app/api/products/route";
import { POST as receivePOST } from "../src/app/api/stock/receive/route";
import { db, pool } from "../src/server/db";
import { categories, products, saleItems, sales, stockMovements } from "../src/server/db/schema";

// Calls the route handlers directly against a real Postgres.
// Everything created here is prefixed "TEST-" and removed afterwards.

const tag = () => randomUUID().slice(0, 8);

function req(method: string, url: string, body?: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const idCtx = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });

async function createProduct(overrides: Record<string, unknown> = {}) {
  const t = tag();
  const res = await productsPOST(
    req("POST", "/api/products", {
      sku: `TEST-${t}`,
      name: `Test ${t}`,
      priceSatang: 1000,
      costSatang: 600,
      ...overrides,
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()).product as { id: number; sku: string; name: string; barcode: string | null };
}

async function receive(productId: number, qty: number) {
  const res = await receivePOST(req("POST", "/api/stock/receive", { items: [{ productId, qty }] }));
  expect(res.status).toBe(201);
}

async function list(query: string) {
  const res = await productsGET(req("GET", `/api/products?${query}`));
  expect(res.status).toBe(200);
  return (await res.json()) as {
    items: { id: number; name: string; onHand: number }[];
    total: number;
    limit: number;
    offset: number;
  };
}

afterEach(async () => {
  const rows = await db.select({ id: products.id }).from(products).where(like(products.sku, "TEST-%"));
  const ids = rows.map((r) => r.id);
  if (ids.length > 0) {
    const lines = await db
      .select({ saleId: saleItems.saleId })
      .from(saleItems)
      .where(inArray(saleItems.productId, ids));
    const saleIds = [...new Set(lines.map((l) => l.saleId))];
    await db.delete(stockMovements).where(inArray(stockMovements.productId, ids));
    await db.delete(saleItems).where(inArray(saleItems.productId, ids));
    if (saleIds.length > 0) await db.delete(sales).where(inArray(sales.id, saleIds));
    await db.delete(products).where(inArray(products.id, ids));
  }
  await db.delete(categories).where(like(categories.name, "TEST-%"));
});

afterAll(() => pool.end());

describe("POST /api/products", () => {
  it("201: creates a product with defaults and zero stock", async () => {
    const t = tag();
    const res = await productsPOST(req("POST", "/api/products", { sku: `TEST-${t}`, name: `  Test ${t}  ` }));
    expect(res.status).toBe(201);
    const { product } = await res.json();
    expect(product).toMatchObject({
      sku: `TEST-${t}`,
      name: `Test ${t}`, // trimmed
      unit: "pcs",
      costSatang: 0,
      priceSatang: 0,
      isActive: true,
      onHand: 0,
    });
  });

  it("409: duplicate SKU and duplicate barcode", async () => {
    const a = await createProduct({ barcode: `TESTBC-${tag()}` });

    const dupSku = await productsPOST(req("POST", "/api/products", { sku: a.sku, name: "x" }));
    expect(dupSku.status).toBe(409);
    expect((await dupSku.json()).error.code).toBe("SKU_TAKEN");

    const dupBarcode = await productsPOST(
      req("POST", "/api/products", { sku: `TEST-${tag()}`, name: "x", barcode: a.barcode }),
    );
    expect(dupBarcode.status).toBe(409);
    expect((await dupBarcode.json()).error.code).toBe("BARCODE_TAKEN");
  });

  it("400: validation errors and unknown category", async () => {
    const bad = [
      { name: "no sku" },
      { sku: `TEST-${tag()}`, name: "" },
      { sku: `TEST-${tag()}`, name: "x", priceSatang: -1 },
      { sku: `TEST-${tag()}`, name: "x", priceSatang: 10.5 },
      { sku: `TEST-${tag()}`, name: "x", reorderPoint: -3 },
    ];
    for (const body of bad) {
      const res = await productsPOST(req("POST", "/api/products", body));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }

    const res = await productsPOST(
      req("POST", "/api/products", { sku: `TEST-${tag()}`, name: "x", categoryId: 999_999 }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("CATEGORY_NOT_FOUND");
  });
});

describe("GET /api/products", () => {
  it("searches by name/sku (case-insensitive) and includes on-hand stock", async () => {
    const t = tag();
    const a = await createProduct({ name: `Test ${t} Alpha` });
    await createProduct({ name: `Test ${t} Beta` });
    await receive(a.id, 7);

    const res = await list(`q=${t.toUpperCase()}`);
    expect(res.total).toBe(2);
    expect(res.items.find((i) => i.id === a.id)?.onHand).toBe(7);

    const bySku = await list(`q=${encodeURIComponent(a.sku)}`);
    expect(bySku.items.map((i) => i.id)).toEqual([a.id]);
  });

  it("looks up by exact barcode", async () => {
    const barcode = `TESTBC-${tag()}`;
    const p = await createProduct({ barcode });
    await createProduct({ barcode: `TESTBC-${tag()}` });
    const res = await list(`barcode=${barcode}`);
    expect(res.items.map((i) => i.id)).toEqual([p.id]);
  });

  it("treats % and _ in the search text literally", async () => {
    const t = tag();
    await createProduct({ name: `Test ${t} 100% juice` });
    expect((await list(`q=${encodeURIComponent(`${t} 100%`)}`)).total).toBe(1);
    // if % were a wildcard this would match the product above
    expect((await list(`q=${encodeURIComponent(`${t}%juice`)}`)).total).toBe(0);
  });

  it("filters low stock (on-hand <= reorder point)", async () => {
    const t = tag();
    const low = await createProduct({ name: `Test ${t} a-low`, reorderPoint: 10 });
    const edge = await createProduct({ name: `Test ${t} b-edge`, reorderPoint: 10 });
    const ok = await createProduct({ name: `Test ${t} c-ok`, reorderPoint: 10 });
    await receive(low.id, 5);
    await receive(edge.id, 10); // exactly at the reorder point counts as low
    await receive(ok.id, 20);
    const res = await list(`q=${t}&lowStock=true`);
    expect(res.items.map((i) => i.id)).toEqual([low.id, edge.id]);
  });

  it("paginates and reports the total", async () => {
    const t = tag();
    for (const n of ["a", "b", "c"]) await createProduct({ name: `Test ${t} ${n}` });
    const page1 = await list(`q=${t}&limit=2&offset=0`);
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(3);
    const page2 = await list(`q=${t}&limit=2&offset=2`);
    expect(page2.items).toHaveLength(1);
  });

  it("hides inactive products unless asked", async () => {
    const t = tag();
    const p = await createProduct({ name: `Test ${t}` });
    await productPATCH(req("PATCH", `/api/products/${p.id}`, { isActive: false }), idCtx(p.id));
    expect((await list(`q=${t}`)).total).toBe(0);
    expect((await list(`q=${t}&includeInactive=true`)).total).toBe(1);
  });

  it("400: bad query params", async () => {
    for (const q of ["limit=0", "limit=1000", "offset=-1", "lowStock=maybe"]) {
      const res = await productsGET(req("GET", `/api/products?${q}`));
      expect(res.status, q).toBe(400);
    }
  });
});

describe("/api/products/:id", () => {
  it("GET: 200, 404 and 400", async () => {
    const p = await createProduct();
    const ok = await productGET(req("GET", `/api/products/${p.id}`), idCtx(p.id));
    expect(ok.status).toBe(200);
    expect((await ok.json()).product.id).toBe(p.id);

    expect((await productGET(req("GET", "/api/products/999999999"), idCtx(999999999))).status).toBe(404);
    expect((await productGET(req("GET", "/api/products/abc"), idCtx("abc"))).status).toBe(400);
  });

  it("PATCH: updates fields, clears barcode, bumps updatedAt", async () => {
    const p = await createProduct({ barcode: `TESTBC-${tag()}` });
    const before = (await (await productGET(req("GET", "/x"), idCtx(p.id))).json()).product;

    const res = await productPATCH(
      req("PATCH", `/api/products/${p.id}`, { priceSatang: 2500, barcode: null, name: "Renamed" }),
      idCtx(p.id),
    );
    expect(res.status).toBe(200);
    const { product } = await res.json();
    expect(product).toMatchObject({ priceSatang: 2500, barcode: null, name: "Renamed" });
    expect(new Date(product.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(before.updatedAt).getTime(),
    );
  });

  it("PATCH: ignores attempts to set stock, rejects empty body, 404, 409", async () => {
    const a = await createProduct();
    const b = await createProduct();

    const sneaky = await productPATCH(
      req("PATCH", `/api/products/${a.id}`, { name: "ok", onHand: 9999, qtyOnHand: 9999 }),
      idCtx(a.id),
    );
    expect(sneaky.status).toBe(200);
    expect((await sneaky.json()).product.onHand).toBe(0);

    const empty = await productPATCH(req("PATCH", `/api/products/${a.id}`, {}), idCtx(a.id));
    expect(empty.status).toBe(400);

    const missing = await productPATCH(req("PATCH", "/api/products/999999999", { name: "x" }), idCtx(999999999));
    expect(missing.status).toBe(404);

    const clash = await productPATCH(req("PATCH", `/api/products/${b.id}`, { sku: a.sku }), idCtx(b.id));
    expect(clash.status).toBe(409);
    expect((await clash.json()).error.code).toBe("SKU_TAKEN");
  });

  it("a deactivated product can no longer be sold or received", async () => {
    const p = await createProduct();
    await receive(p.id, 5);
    await productPATCH(req("PATCH", `/api/products/${p.id}`, { isActive: false }), idCtx(p.id));

    const sale = await checkoutPOST(
      req("POST", "/api/checkout", { items: [{ productId: p.id, qty: 1 }], paymentMethod: "cash" }),
    );
    expect(sale.status).toBe(404);

    const rec = await receivePOST(req("POST", "/api/stock/receive", { items: [{ productId: p.id, qty: 1 }] }));
    expect(rec.status).toBe(404);
  });
});

describe("POST /api/stock/receive", () => {
  it("201: records receive movements and returns new on-hand", async () => {
    const p = await createProduct();
    const res = await receivePOST(
      req("POST", "/api/stock/receive", {
        items: [
          { productId: p.id, qty: 5 },
          { productId: p.id, qty: 3 },
        ],
        note: "delivery #1",
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.movements).toHaveLength(2);
    expect(body.movements[0]).toMatchObject({ type: "receive", qtyChange: 5, note: "delivery #1" });
    expect(body.stock).toEqual([{ productId: p.id, qtyOnHand: 8 }]);
  });

  it("is all-or-nothing when one product does not exist", async () => {
    const p = await createProduct();
    const res = await receivePOST(
      req("POST", "/api/stock/receive", {
        items: [
          { productId: p.id, qty: 5 },
          { productId: 999_999_999, qty: 5 },
        ],
      }),
    );
    expect(res.status).toBe(404);
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(stockMovements)
      .where(eq(stockMovements.productId, p.id));
    expect(row.n).toBe(0);
  });

  it("400: invalid quantities", async () => {
    const p = await createProduct();
    for (const qty of [0, -2, 1.5]) {
      const res = await receivePOST(req("POST", "/api/stock/receive", { items: [{ productId: p.id, qty }] }));
      expect(res.status, String(qty)).toBe(400);
    }
    expect((await receivePOST(req("POST", "/api/stock/receive", { items: [] }))).status).toBe(400);
  });
});

describe("/api/categories", () => {
  it("creates, rejects duplicates, lists, and can be used by a product", async () => {
    const name = `TEST-cat-${tag()}`;
    const created = await categoriesPOST(req("POST", "/api/categories", { name }));
    expect(created.status).toBe(201);
    const { category } = await created.json();

    const dup = await categoriesPOST(req("POST", "/api/categories", { name }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.code).toBe("CATEGORY_TAKEN");

    const listed = await categoriesGET(req("GET", `/api/categories?q=${encodeURIComponent(name)}`));
    expect((await listed.json()).categories).toEqual([category]);

    const p = await createProduct({ categoryId: category.id });
    const byCat = await list(`categoryId=${category.id}`);
    expect(byCat.items.map((i) => i.id)).toEqual([p.id]);
  });

  it("400: empty name", async () => {
    const res = await categoriesPOST(req("POST", "/api/categories", { name: "  " }));
    expect(res.status).toBe(400);
  });
});
