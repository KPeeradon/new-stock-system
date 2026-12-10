import { errorResponse, readJson } from "../../../../server/http";
import { importSchema } from "../../../../server/product-validators";
import { importProductsCsv } from "../../../../server/services/import";

// POST /api/products/import
// body: { csv: "<file text>", dryRun?: boolean }   (dryRun defaults to true)
// -> { report }. A real import (dryRun: false) with row errors answers 422 IMPORT_HAS_ERRORS.
export async function POST(req: Request) {
  try {
    const { csv, dryRun } = importSchema.parse(await readJson(req));
    // TODO(auth): owner only.
    const report = await importProductsCsv(csv, { dryRun });
    return Response.json({ report });
  } catch (err) {
    return errorResponse(err);
  }
}
