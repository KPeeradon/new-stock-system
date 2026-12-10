import { errorResponse, readJson } from "../../../server/http";
import { createProductSchema, listProductsSchema } from "../../../server/product-validators";
import { createProduct, listProducts } from "../../../server/services/products";

// GET /api/products?q=&barcode=&categoryId=&lowStock=true&includeInactive=true&limit=50&offset=0
export async function GET(req: Request) {
  try {
    const params = listProductsSchema.parse(
      Object.fromEntries(new URL(req.url).searchParams),
    );
    return Response.json(await listProducts(params));
  } catch (err) {
    return errorResponse(err);
  }
}

// POST /api/products
// body: { sku, name, barcode?, categoryId?, unit?, costSatang?, priceSatang?, reorderPoint? }
export async function POST(req: Request) {
  try {
    const input = createProductSchema.parse(await readJson(req));
    const product = await createProduct(input);
    return Response.json({ product }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
