import { z } from "zod";

const satang = z.number().int().min(0).max(100_000_000);
const flag = z.enum(["true", "false"]).transform((v) => v === "true");

export const createProductSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(200),
  categoryId: z.number().int().positive().optional(),
  unit: z.string().trim().min(1).max(20).default("pcs"),
  costSatang: satang.default(0),
  priceSatang: satang.default(0),
  reorderPoint: z.number().int().min(0).max(1_000_000).default(0),
});

// Stock is never edited here: use /api/stock/receive (and later adjustments/stock counts).
export const updateProductSchema = z
  .object({
    sku: z.string().trim().min(1).max(64),
    barcode: z.string().trim().min(1).max(64).nullable(), // null clears the barcode
    name: z.string().trim().min(1).max(200),
    categoryId: z.number().int().positive().nullable(),
    unit: z.string().trim().min(1).max(20),
    costSatang: satang,
    priceSatang: satang,
    reorderPoint: z.number().int().min(0).max(1_000_000),
    isActive: z.boolean(),
  })
  .partial()
  .refine((o) => Object.values(o).some((v) => v !== undefined), {
    message: "Provide at least one field to update",
  });

export const listProductsSchema = z.object({
  q: z.string().trim().max(100).optional(),
  barcode: z.string().trim().max(64).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  lowStock: flag.optional(),
  includeInactive: flag.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const receiveSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qty: z.number().int().positive().max(1_000_000),
      }),
    )
    .min(1)
    .max(200),
  note: z.string().trim().max(200).optional(),
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const listCategoriesSchema = z.object({
  q: z.string().trim().max(100).optional(),
});

// dryRun defaults to TRUE so a forgotten flag can never write data.
export const importSchema = z.object({
  csv: z.string().min(1).max(2_000_000),
  dryRun: z.boolean().default(true),
});
