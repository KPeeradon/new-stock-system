import { z } from "zod";

// Unknown keys (e.g. a client sending `createdBy`) are stripped by default,
// so the client can never pick who the sale is attributed to.

export const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qty: z.number().int().positive().max(10_000),
      }),
    )
    .min(1)
    .max(200),
  paymentMethod: z.enum(["cash", "transfer", "other"]),
  discountSatang: z.number().int().min(0).optional(),
});

export const voidSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});

// Path param: digits only, max 15 digits so Number() stays exact.
export const idParamSchema = z
  .string()
  .regex(/^\d{1,15}$/, "id must be a positive integer")
  .transform(Number)
  .refine((n) => n > 0, "id must be a positive integer");
