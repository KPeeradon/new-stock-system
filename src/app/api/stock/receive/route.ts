import { errorResponse, readJson } from "../../../../server/http";
import { receiveSchema } from "../../../../server/product-validators";
import { receiveStock } from "../../../../server/services/stock";

// POST /api/stock/receive
// body: { items: [{ productId, qty }], note? }
export async function POST(req: Request) {
  try {
    const input = receiveSchema.parse(await readJson(req));
    // TODO(auth): pass createdBy from the session once auth exists.
    const result = await receiveStock(input);
    return Response.json(result, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
