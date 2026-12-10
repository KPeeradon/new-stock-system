import { errorResponse, readJson } from "../../../../server/http";
import { updateProductSchema } from "../../../../server/product-validators";
import { getProduct, updateProduct } from "../../../../server/services/products";
import { idParamSchema } from "../../../../server/validators";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/products/:id
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const id = idParamSchema.parse((await params).id);
    return Response.json({ product: await getProduct(id) });
  } catch (err) {
    return errorResponse(err);
  }
}

// PATCH /api/products/:id   (any subset of fields; { isActive: false } = remove from sale)
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const id = idParamSchema.parse((await params).id);
    const patch = updateProductSchema.parse(await readJson(req));
    return Response.json({ product: await updateProduct(id, patch) });
  } catch (err) {
    return errorResponse(err);
  }
}
