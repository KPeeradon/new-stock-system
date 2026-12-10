import { ZodError } from "zod";
import { DomainError } from "./errors";

// Business-rule error code -> HTTP status. Unknown DomainError codes fall back to 400.
const statusByCode: Record<string, number> = {
  EMPTY_CART: 400,
  INVALID_QTY: 400,
  INVALID_DISCOUNT: 400,
  INVALID_JSON: 400,
  CSV_INVALID: 400,
  CSV_EMPTY: 400,
  CSV_MISSING_COLUMNS: 400,
  CSV_TOO_LARGE: 400,
  CATEGORY_NOT_FOUND: 400,
  PRODUCT_NOT_FOUND: 404,
  SALE_NOT_FOUND: 404,
  INSUFFICIENT_STOCK: 409,
  SALE_ALREADY_VOID: 409,
  SKU_TAKEN: 409,
  BARCODE_TAKEN: 409,
  CATEGORY_TAKEN: 409,
  IMPORT_HAS_ERRORS: 422,
};

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

function json(status: number, body: ErrorBody) {
  return Response.json(body, { status });
}

/** Read a JSON body. With `optional`, an empty body means `{}`. */
export async function readJson(req: Request, opts: { optional?: boolean } = {}) {
  const text = await req.text();
  if (!text.trim()) {
    if (opts.optional) return {};
    throw new DomainError("INVALID_JSON", "Request body is empty");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new DomainError("INVALID_JSON", "Request body must be valid JSON");
  }
}

/** Turn any thrown error into a consistent JSON error response. */
export function errorResponse(err: unknown): Response {
  if (err instanceof ZodError) {
    return json(400, {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    });
  }
  if (err instanceof DomainError) {
    const body: ErrorBody = { error: { code: err.code, message: err.message } };
    if (err.details !== undefined) body.error.details = err.details;
    return json(statusByCode[err.code] ?? 400, body);
  }
  console.error(err); // unexpected: log it, but don't leak internals to the client
  return json(500, { error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
}
