import { errorResponse, readJson } from "../../../../../server/http";
import { voidSale } from "../../../../../server/services/checkout";
import { idParamSchema, voidSchema } from "../../../../../server/validators";

// POST /api/sales/:id/void
// body (optional): { reason?: string }
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const saleId = idParamSchema.parse(id);
    const { reason } = voidSchema.parse(await readJson(req, { optional: true }));
    // TODO(auth): pass createdBy from the session once auth exists.
    const sale = await voidSale(saleId, { reason });
    return Response.json({ sale }, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
