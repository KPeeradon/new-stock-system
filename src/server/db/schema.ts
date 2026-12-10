import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  pgTable,
  pgView,
  serial,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

// Money is stored as integer satang (THB x 100). Never use float.
// On-hand stock is derived from stock_movements (append-only ledger).

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
});

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    username: text("username").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: text("role", { enum: ["owner", "staff"] }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [check("users_role_check", sql`${t.role} IN ('owner', 'staff')`)],
);

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    sku: text("sku").notNull().unique(),
    barcode: text("barcode").unique(),
    name: text("name").notNull(),
    categoryId: integer("category_id").references(() => categories.id),
    unit: text("unit").notNull().default("pcs"),
    costSatang: integer("cost_satang").notNull().default(0),
    priceSatang: integer("price_satang").notNull().default(0),
    reorderPoint: integer("reorder_point").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_products_name").on(t.name),
    check("products_cost_check", sql`${t.costSatang} >= 0`),
    check("products_price_check", sql`${t.priceSatang} >= 0`),
  ],
);

export const movementTypes = [
  "receive",
  "sale",
  "sale_void",
  "adjustment",
  "damage",
  "return",
] as const;

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    qtyChange: integer("qty_change").notNull(), // > 0 in, < 0 out
    type: text("type", { enum: movementTypes }).notNull(),
    refType: text("ref_type"),
    refId: bigint("ref_id", { mode: "number" }),
    note: text("note"),
    createdBy: integer("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_movements_product").on(t.productId, t.createdAt),
    check("movements_qty_nonzero", sql`${t.qtyChange} <> 0`),
  ],
);

export const sales = pgTable(
  "sales",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    receiptNo: text("receipt_no").notNull().unique(),
    totalSatang: integer("total_satang").notNull(),
    discountSatang: integer("discount_satang").notNull().default(0),
    paymentMethod: text("payment_method", { enum: ["cash", "transfer", "other"] }).notNull(),
    status: text("status", { enum: ["completed", "void"] }).notNull().default("completed"),
    createdBy: integer("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("sales_total_check", sql`${t.totalSatang} >= 0`),
    check("sales_discount_check", sql`${t.discountSatang} >= 0`),
  ],
);

export const saleItems = pgTable(
  "sale_items",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    saleId: bigint("sale_id", { mode: "number" })
      .notNull()
      .references(() => sales.id),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    qty: integer("qty").notNull(),
    // snapshots at sale time, so later price changes don't rewrite history
    unitPriceSatang: integer("unit_price_satang").notNull(),
    unitCostSatang: integer("unit_cost_satang").notNull(),
  },
  (t) => [
    index("idx_sale_items_sale").on(t.saleId),
    check("sale_items_qty_check", sql`${t.qty} > 0`),
    check("sale_items_price_check", sql`${t.unitPriceSatang} >= 0`),
    check("sale_items_cost_check", sql`${t.unitCostSatang} >= 0`),
  ],
);

export const stockCounts = pgTable("stock_counts", {
  id: serial("id").primaryKey(),
  status: text("status", { enum: ["open", "applied"] }).notNull().default("open"),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
});

export const stockCountItems = pgTable(
  "stock_count_items",
  {
    id: serial("id").primaryKey(),
    stockCountId: integer("stock_count_id")
      .notNull()
      .references(() => stockCounts.id),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    countedQty: integer("counted_qty").notNull(),
  },
  (t) => [
    unique("uq_count_product").on(t.stockCountId, t.productId),
    check("count_items_qty_check", sql`${t.countedQty} >= 0`),
  ],
);

// The view itself is created by a custom migration (see drizzle/0001_stock_on_hand_view.sql);
// here we only declare its shape so queries are typed.
export const stockOnHand = pgView("stock_on_hand", {
  productId: integer("product_id"),
  sku: text("sku"),
  name: text("name"),
  reorderPoint: integer("reorder_point"),
  qtyOnHand: bigint("qty_on_hand", { mode: "number" }),
}).existing();
