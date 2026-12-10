import { randomUUID } from "node:crypto";
import { eq, ilike, inArray, like, sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { POST as importPOST } from "../src/app/api/products/import/route";
import { db, pool } from "../src/server/db";
import { categories, products, stockMovements } from "../src/server/db/schema";

// Real Postgres. Everything created here uses SKUs / category names starting with "TEST-".

const tag = () => randomUUID().slice(0, 8);
const HEADER = "sku,name,barcode,category,unit,cost,price,reorder_point,stock";

function post(csv: string, dryRun?: boolean) {
  return importPOST(
    new Request("http://localhost/api/products/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(dryRun === undefined ? { csv } : { csv, dryRun }),
    }),
  );
}

const countBySku = async (prefix: string) => {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(products)
    .where(like(products.sku, `${prefix}%`));
  return r.n;
};

async function onHand(sku: string) {
  const [r] = await db
    .select({ qty: sql<number>`coalesce(sum(${stockMovements.qtyChange}), 0)::int` })
    .from(products)
    .leftJoin(stockMovements, eq(stockMovements.productId, products.id))
    .where(eq(products.sku, sku));
  return r.qty;
}

afterEach(async () => {
  const rows = await db.select({ id: products.id }).from(products).where(like(products.sku, "TEST-%"));
  const ids = rows.map((r) => r.id);
  if (ids.length > 0) {
    await db.delete(stockMovements).where(inArray(stockMovements.productId, ids));
    await db.delete(products).where(inArray(products.id, ids));
  }
  await db.delete(categories).where(ilike(categories.name, "TEST-%"));
});

afterAll(() => pool.end());

describe("POST /api/products/import", () => {
  it("is a dry run by default: reports what would happen and writes nothing", async () => {
    const t = tag();
    const csv = `${HEADER}\nTEST-${t}-1,Water,,TEST-cat-${t},bottle,4.5,7,10,24\nTEST-${t}-2,Snack,,,,,15,,\n`;

    for (const res of [await post(csv), await post(csv, true)]) {
      expect(res.status).toBe(200);
      const { report } = await res.json();
      expect(report.imported).toBe(false);
      expect(report.summary).toEqual({ create: 2, skip: 0, error: 0 });
      expect(report.newCategories).toEqual([`TEST-cat-${t}`]);
    }
    expect(await countBySku(`TEST-${t}`)).toBe(0);
    const cats = await db.select().from(categories).where(ilike(categories.name, `TEST-cat-${t}`));
    expect(cats).toHaveLength(0);
  });

  it("imports products, categories and opening stock", async () => {
    const t = tag();
    const csv =
      "\uFEFF" + // Excel's "CSV UTF-8" adds a BOM
      `SKU, Name ,Barcode,Category,Unit,Cost,Price,Reorder Point,Stock\r\n` +
      `TEST-${t}-1,"Water, 600ml",TESTBC-${t}-1,TEST-cat-${t},bottle,4.50,7,10,24\r\n` +
      `TEST-${t}-2,"Snack ""Big""",,TEST-cat-${t},,"1,200.50",1500,5,\r\n` +
      `TEST-${t}-3,Plain,,,,,,,\r\n`;

    const res = await post(csv, false);
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report.imported).toBe(true);
    expect(report.summary).toEqual({ create: 3, skip: 0, error: 0 });
    expect(report.newCategories).toEqual([`TEST-cat-${t}`]); // created once, shared by two rows

    const rows = await db.select().from(products).where(like(products.sku, `TEST-${t}-%`));
    const bySku = Object.fromEntries(rows.map((r) => [r.sku, r]));
    expect(bySku[`TEST-${t}-1`]).toMatchObject({
      name: "Water, 600ml",
      barcode: `TESTBC-${t}-1`,
      unit: "bottle",
      costSatang: 450,
      priceSatang: 700,
      reorderPoint: 10,
    });
    expect(bySku[`TEST-${t}-2`]).toMatchObject({ name: 'Snack "Big"', unit: "pcs", costSatang: 120050, priceSatang: 150000 });
    expect(bySku[`TEST-${t}-3`]).toMatchObject({ unit: "pcs", costSatang: 0, priceSatang: 0, categoryId: null, barcode: null });
    expect(bySku[`TEST-${t}-1`].categoryId).toBe(bySku[`TEST-${t}-2`].categoryId);

    expect(await onHand(`TEST-${t}-1`)).toBe(24);
    expect(await onHand(`TEST-${t}-2`)).toBe(0);
  });

  it("skips SKUs that already exist and never doubles the opening stock", async () => {
    const t = tag();
    const csv = `${HEADER}\nTEST-${t}-1,Water,,,,4,7,,10\n`;
    await post(csv, false);

    const again = await (await post(csv, false)).json();
    expect(again.report.summary).toEqual({ create: 0, skip: 1, error: 0 });
    expect(again.report.imported).toBe(false); // nothing to write
    expect(await onHand(`TEST-${t}-1`)).toBe(10);

    // an existing SKU is left unchanged even if the file has different values
    const changed = `${HEADER}\nTEST-${t}-1,Renamed,,,,9,99,,500\nTEST-${t}-2,New one,,,,,,,3\n`;
    const res = await (await post(changed, false)).json();
    expect(res.report.summary).toEqual({ create: 1, skip: 1, error: 0 });
    expect(res.report.imported).toBe(true);
    const [kept] = await db.select().from(products).where(eq(products.sku, `TEST-${t}-1`));
    expect(kept).toMatchObject({ name: "Water", priceSatang: 700 });
    expect(await onHand(`TEST-${t}-1`)).toBe(10);
    expect(await onHand(`TEST-${t}-2`)).toBe(3);
  });

  it("matches existing categories case-insensitively instead of duplicating them", async () => {
    const t = tag();
    const [existing] = await db.insert(categories).values({ name: `TEST-cat-${t}` }).returning();
    const csv = `${HEADER}\nTEST-${t}-1,Water,,test-CAT-${t},,,,,\n`;
    const { report } = await (await post(csv, false)).json();
    expect(report.newCategories).toEqual([]);
    const [p] = await db.select().from(products).where(eq(products.sku, `TEST-${t}-1`));
    expect(p.categoryId).toBe(existing.id);
  });

  it("reports every problem with its line number and writes NOTHING when there are errors", async () => {
    const t = tag();
    const [other] = await db
      .insert(products)
      .values({ sku: `TEST-${t}-existing`, name: "Existing", barcode: `TESTBC-${t}-taken` })
      .returning();
    const csv =
      `${HEADER}\n` +
      `TEST-${t}-ok,Fine,,,,,,,\n` + //                          line 2: valid
      `TEST-${t}-bad,Bad price,,,,abc,,,\n` + //                 line 3
      `,No sku,,,,,,,\n` + //                                    line 4
      `TEST-${t}-noname,,,,,,,,\n` + //                          line 5
      `TEST-${t}-ok,Duplicate sku,,,,,,,\n` + //                 line 6
      `TEST-${t}-b1,B1,TESTBC-${t}-dup,,,,,,\n` + //             line 7
      `TEST-${t}-b2,B2,TESTBC-${t}-dup,,,,,,\n` + //             line 8: barcode repeated in file
      `TEST-${t}-b3,B3,${other.barcode},,,,,,\n` + //            line 9: barcode used by DB product
      `TEST-${t}-neg,Negative stock,,,,,,,-5\n`; //              line 10

    const dry = await (await post(csv, true)).json();
    const byLine = Object.fromEntries(dry.report.rows.map((r: { line: number }) => [r.line, r]));
    expect(dry.report.summary).toEqual({ create: 2, skip: 0, error: 7 });
    expect(byLine[2].status).toBe("create");
    expect(byLine[3].message).toContain("cost");
    expect(byLine[4].message).toContain("sku is required");
    expect(byLine[5].message).toContain("name is required");
    expect(byLine[6].message).toContain("duplicate SKU");
    expect(byLine[7].status).toBe("create");
    expect(byLine[8].message).toContain("barcode");
    expect(byLine[9].message).toContain(`TEST-${t}-existing`);
    expect(byLine[10].message).toContain("stock");

    const real = await post(csv, false);
    expect(real.status).toBe(422);
    const body = await real.json();
    expect(body.error.code).toBe("IMPORT_HAS_ERRORS");
    expect(body.error.details.summary.error).toBe(7);
    // the valid rows were not imported either
    expect(await countBySku(`TEST-${t}-ok`)).toBe(0);
    expect(await countBySku(`TEST-${t}-b1`)).toBe(0);
  });

  it("rejects files it cannot use", async () => {
    const cases: [string, string][] = [
      ["name,price\nWater,7", "CSV_MISSING_COLUMNS"],
      ["sku,name\n", "CSV_EMPTY"],
      ["   \n", "CSV_EMPTY"],
      ['sku,name\n"oops,1', "CSV_INVALID"],
    ];
    for (const [csv, code] of cases) {
      const res = await post(csv);
      expect(res.status, csv).toBe(400);
      expect((await res.json()).error.code).toBe(code);
    }
    const noBody = await importPOST(
      new Request("http://localhost/api/products/import", { method: "POST", body: "{}" }),
    );
    expect(noBody.status).toBe(400);
  });

  it("reports unknown columns but still imports the known ones", async () => {
    const t = tag();
    const csv = `sku,name,colour\nTEST-${t}-1,Water,blue\n`;
    const { report } = await (await post(csv, false)).json();
    expect(report.unknownColumns).toEqual(["colour"]);
    expect(report.imported).toBe(true);
  });
});
