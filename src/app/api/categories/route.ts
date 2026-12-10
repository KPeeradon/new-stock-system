import { errorResponse, readJson } from "../../../server/http";
import { createCategorySchema, listCategoriesSchema } from "../../../server/product-validators";
import { createCategory, listCategories } from "../../../server/services/products";

// GET /api/categories?q=
export async function GET(req: Request) {
  try {
    const { q } = listCategoriesSchema.parse(Object.fromEntries(new URL(req.url).searchParams));
    return Response.json({ categories: await listCategories(q) });
  } catch (err) {
    return errorResponse(err);
  }
}

// POST /api/categories   body: { name }
export async function POST(req: Request) {
  try {
    const { name } = createCategorySchema.parse(await readJson(req));
    return Response.json({ category: await createCategory(name) }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
