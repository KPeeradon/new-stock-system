export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** fetch wrapper for our JSON API: returns the parsed body or throws ApiError. */
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json" } });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      res.status,
      body?.error?.code ?? `HTTP_${res.status}`,
      body?.error?.message ?? res.statusText,
      body?.error?.details,
    );
  }
  return body as T;
}

const knownMessages: Record<string, string> = {
  SKU_TAKEN: "SKU นี้ถูกใช้แล้ว",
  BARCODE_TAKEN: "Barcode นี้ถูกใช้แล้ว",
  CATEGORY_TAKEN: "มีหมวดหมู่ชื่อนี้อยู่แล้ว",
  CATEGORY_NOT_FOUND: "ไม่พบหมวดหมู่",
  PRODUCT_NOT_FOUND: "ไม่พบสินค้า (หรือถูกปิดใช้งานแล้ว)",
};

/** A short Thai message for showing an error to the user. */
export function friendlyError(err: unknown): string {
  if (err instanceof ApiError) {
    if (knownMessages[err.code]) return knownMessages[err.code];
    if (err.code === "VALIDATION_ERROR" && Array.isArray(err.details)) {
      const parts = (err.details as { path: string; message: string }[]).map(
        (d) => `${d.path || "body"}: ${d.message}`,
      );
      return `ข้อมูลไม่ถูกต้อง (${parts.join("; ")})`;
    }
    return err.message;
  }
  return err instanceof Error ? err.message : "เกิดข้อผิดพลาด";
}
