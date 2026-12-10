import "dotenv/config"; // must stay first: loads DATABASE_URL before ./index reads it
import { sql } from "drizzle-orm";
import { categories, products, stockMovements } from "./schema";
import { db, pool } from "./index";

// [name, cost (baht), price (baht)]
type Item = [string, number, number];

const catalog: Record<string, Item[]> = {
  "Drinks": [
    ["Drinking water 600ml", 4, 7], ["Drinking water 1.5L", 8, 12],
    ["Cola 325ml can", 11, 16], ["Green tea 500ml", 14, 20],
    ["Orange juice 250ml", 12, 18], ["Iced coffee can", 15, 22],
  ],
  "Snacks": [
    ["Potato chips original", 14, 20], ["Potato chips seaweed", 14, 20],
    ["Shrimp crackers", 9, 15], ["Peanuts salted 50g", 8, 12],
    ["Chocolate wafer", 7, 10], ["Gummy candy", 10, 15],
  ],
  "Instant food": [
    ["Instant noodles pork", 5, 8], ["Instant noodles tom yum", 5, 8],
    ["Instant noodles chicken", 5, 8], ["Instant congee cup", 12, 18],
    ["Canned tuna in oil", 22, 30], ["Canned sardines", 14, 20],
  ],
  "Dairy & bakery": [
    ["Fresh milk 200ml", 9, 14], ["Fresh milk 1L", 38, 48],
    ["Yogurt plain", 12, 18], ["Sliced bread", 22, 30],
    ["Cheese slices", 35, 50], ["Butter 100g", 40, 55],
  ],
  "Household": [
    ["Dish soap 500ml", 28, 40], ["Laundry powder 1kg", 55, 75],
    ["Toilet tissue 6 rolls", 45, 65], ["Tissue box", 18, 28],
    ["Trash bags 30pcs", 22, 35], ["Sponge 3pcs", 15, 25],
  ],
  "Personal care": [
    ["Shampoo 170ml", 48, 69], ["Body soap bar", 14, 22],
    ["Toothpaste 150g", 38, 55], ["Toothbrush", 18, 29],
    ["Deodorant roll-on", 55, 79], ["Hand sanitizer 50ml", 20, 35],
  ],
  "Condiments": [
    ["Fish sauce 300ml", 24, 35], ["Soy sauce 300ml", 22, 32],
    ["Oyster sauce 300ml", 28, 40], ["Cooking oil 1L", 48, 62],
    ["Sugar 1kg", 22, 30], ["Salt 500g", 7, 12],
  ],
  "Stationery": [
    ["Ballpoint pen blue", 3, 6], ["Notebook A5", 15, 25],
    ["Pencil HB", 3, 5], ["Eraser", 4, 8],
    ["Tape roll", 10, 18], ["Highlighter", 12, 20],
  ],
};

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed in production");
  }

  // Dev-only reset so the seed can be re-run safely.
  await db.execute(sql`
    TRUNCATE TABLE stock_count_items, stock_counts, sale_items, sales,
      stock_movements, products, categories RESTART IDENTITY CASCADE
  `);

  const insertedCats = await db
    .insert(categories)
    .values(Object.keys(catalog).map((name) => ({ name })))
    .returning();
  const catId = new Map(insertedCats.map((c) => [c.name, c.id]));

  let n = 0;
  const rows: (typeof products.$inferInsert)[] = [];
  for (const [cat, items] of Object.entries(catalog)) {
    for (const [name, cost, price] of items) {
      n++;
      rows.push({
        sku: `SKU-${String(n).padStart(4, "0")}`,
        barcode: `885${String(n).padStart(10, "0")}`, // fake barcodes for demo
        name,
        categoryId: catId.get(cat)!,
        costSatang: Math.round(cost * 100),
        priceSatang: Math.round(price * 100),
        reorderPoint: 10,
      });
    }
  }
  const insertedProducts = await db.insert(products).values(rows).returning();

  // Opening stock as 'receive' movements (never write on-hand directly).
  // Every 7th product starts below its reorder point, to demo low-stock alerts.
  await db.insert(stockMovements).values(
    insertedProducts.map((p, i) => ({
      productId: p.id,
      qtyChange: (i + 1) % 7 === 0 ? 5 : 20 + ((i * 7) % 40),
      type: "receive" as const,
      note: "Initial stock (seed)",
    })),
  );

  console.log(`Seeded ${insertedCats.length} categories, ${insertedProducts.length} products`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
