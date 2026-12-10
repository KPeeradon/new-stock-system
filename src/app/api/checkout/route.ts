import { errorResponse, readJson } from "../../../server/http";
import { checkout } from "../../../server/services/checkout";
import { checkoutSchema } from "../../../server/validators";

// POST /api/checkout
// body: { items: [{ productId, qty }], paymentMethod: "cash"|"transfer"|"other", discountSatang? }
export async function POST(req: Request) {
  try {
    const input = checkoutSchema.parse(await readJson(req));
    // TODO(auth): pass createdBy from the session once auth exists.
    const result = await checkout(input);
    return Response.json(result, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
