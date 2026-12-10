"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ApiError, api } from "../../lib/api";
import { bahtToSatang, formatBaht } from "../../lib/money";

type Product = {
  id: number;
  sku: string;
  name: string;
  barcode: string | null;
  priceSatang: number;
  onHand: number;
};
type CartLine = { product: Product; qty: number };
type Payment = "cash" | "transfer" | "other";
type Receipt = { saleId: number; receiptNo: string; totalSatang: number; voided: boolean };
type Shortage = { productId: number; requested: number; available: number };

function describeError(err: unknown, cart: CartLine[]): string {
  if (err instanceof ApiError && err.code === "INSUFFICIENT_STOCK") {
    const parts = (err.details as Shortage[]).map((s) => {
      const name = cart.find((l) => l.product.id === s.productId)?.product.name ?? `#${s.productId}`;
      return `${name} (ต้องการ ${s.requested}, เหลือ ${s.available})`;
    });
    return `สินค้าไม่พอ: ${parts.join(", ")}`;
  }
  return err instanceof Error ? err.message : "เกิดข้อผิดพลาด";
}

export default function PosPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("");
  const [payment, setPayment] = useState<Payment>("cash");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const latestSearch = useRef(0);

  const search = useCallback(async (q: string) => {
    const id = ++latestSearch.current;
    const params = new URLSearchParams({ limit: "12" });
    if (q.trim()) params.set("q", q.trim());
    const data = await api<{ items: Product[] }>(`/api/products?${params}`);
    if (id === latestSearch.current) setResults(data.items); // ignore out-of-order responses
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      search(query).catch((e) => setError(describeError(e, [])));
    }, 250);
    return () => clearTimeout(t);
  }, [query, search]);

  const subtotal = useMemo(
    () => cart.reduce((sum, l) => sum + l.product.priceSatang * l.qty, 0),
    [cart],
  );
  const discountSatang = discount.trim() === "" ? 0 : bahtToSatang(discount);
  const discountInvalid = discountSatang === null || discountSatang > subtotal;
  const total = subtotal - (discountInvalid ? 0 : discountSatang);

  function addToCart(product: Product) {
    setError(null);
    if (product.onHand <= 0) {
      setError(`${product.name} หมดสต๊อก`);
      return;
    }
    setCart((prev) => {
      const line = prev.find((l) => l.product.id === product.id);
      if (!line) return [...prev, { product, qty: 1 }];
      return prev.map((l) =>
        l.product.id === product.id ? { ...l, qty: Math.min(l.qty + 1, product.onHand) } : l,
      );
    });
  }

  function changeQty(productId: number, delta: number) {
    setCart((prev) =>
      prev
        .map((l) =>
          l.product.id === productId
            ? { ...l, qty: Math.min(l.qty + delta, l.product.onHand) }
            : l,
        )
        .filter((l) => l.qty > 0),
    );
  }

  function removeLine(productId: number) {
    setCart((prev) => prev.filter((l) => l.product.id !== productId));
  }

  // Barcode scanners type the code and press Enter; humans can use it too.
  async function onSearchEnter() {
    const code = query.trim();
    if (!code) return;
    try {
      const byBarcode = await api<{ items: Product[] }>(
        `/api/products?barcode=${encodeURIComponent(code)}&limit=1`,
      );
      const hit = byBarcode.items[0] ?? (results.length === 1 ? results[0] : undefined);
      if (!hit) {
        setError(`ไม่พบสินค้า "${code}"`);
        return;
      }
      addToCart(hit);
      setQuery("");
    } catch (e) {
      setError(describeError(e, cart));
    }
  }

  async function checkout() {
    if (cart.length === 0 || discountInvalid) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ sale: { id: number; receiptNo: string; totalSatang: number } }>(
        "/api/checkout",
        {
          method: "POST",
          body: JSON.stringify({
            items: cart.map((l) => ({ productId: l.product.id, qty: l.qty })),
            paymentMethod: payment,
            discountSatang,
          }),
        },
      );
      setReceipt({
        saleId: data.sale.id,
        receiptNo: data.sale.receiptNo,
        totalSatang: data.sale.totalSatang,
        voided: false,
      });
      setCart([]);
      setDiscount("");
    } catch (e) {
      setError(describeError(e, cart));
    } finally {
      setBusy(false);
      search(query).catch(() => {}); // refresh stock numbers (also after a failed sale)
    }
  }

  async function voidReceipt() {
    if (!receipt || receipt.voided) return;
    if (!window.confirm(`ยกเลิกบิล ${receipt.receiptNo}?`)) return;
    try {
      await api(`/api/sales/${receipt.saleId}/void`, {
        method: "POST",
        body: JSON.stringify({ reason: "voided from POS" }),
      });
      setReceipt({ ...receipt, voided: true });
      search(query).catch(() => {});
    } catch (e) {
      setError(describeError(e, []));
    }
  }

  function newSale() {
    setReceipt(null);
    setError(null);
    searchRef.current?.focus();
  }

  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-4 lg:grid-cols-[1fr_380px]">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h1 className="text-xl font-semibold">POS</h1>
          <Link href="/admin/products" className="underline">
            จัดการสินค้า →
          </Link>
        </div>
        <input
          ref={searchRef}
          autoFocus
          aria-label="ค้นหาสินค้า"
          placeholder="สแกน barcode หรือพิมพ์ชื่อ / SKU แล้วกด Enter"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void onSearchEnter();
            }
          }}
          className="w-full rounded border px-3 py-2 text-lg"
        />
        {error && (
          <p role="alert" className="mt-3 rounded border border-red-400 px-3 py-2 text-red-600">
            {error}
          </p>
        )}
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => addToCart(p)}
                disabled={p.onHand <= 0}
                className="flex w-full items-center justify-between gap-2 rounded border p-3 text-left disabled:opacity-40"
              >
                <span>
                  <span className="block font-medium">{p.name}</span>
                  <span className="text-sm opacity-70">
                    {p.sku} · เหลือ {p.onHand}
                  </span>
                </span>
                <span className="font-semibold">{formatBaht(p.priceSatang)}</span>
              </button>
            </li>
          ))}
        </ul>
        {results.length === 0 && <p className="mt-3 opacity-70">ไม่พบสินค้า</p>}
      </section>

      <aside className="h-fit rounded border p-4">
        {receipt && (
          <div className="mb-4 rounded border p-3" data-testid="receipt">
            <p className="font-medium">
              {receipt.voided ? "ยกเลิกบิลแล้ว" : "บันทึกบิลแล้ว"} · {receipt.receiptNo}
            </p>
            <p>{formatBaht(receipt.totalSatang)}</p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={newSale} className="rounded border px-3 py-1">
                ขายรายการใหม่
              </button>
              {!receipt.voided && (
                <button type="button" onClick={voidReceipt} className="rounded border px-3 py-1">
                  ยกเลิกบิล (void)
                </button>
              )}
            </div>
          </div>
        )}

        <h2 className="mb-2 font-semibold">ตะกร้า</h2>
        {cart.length === 0 ? (
          <p className="opacity-70">ยังไม่มีสินค้า</p>
        ) : (
          <ul>
            {cart.map((l) => (
              <li key={l.product.id} className="flex items-center gap-2 border-b py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate">{l.product.name}</p>
                  <p className="text-sm opacity-70">
                    {formatBaht(l.product.priceSatang)} × {l.qty}
                  </p>
                </div>
                <button type="button" aria-label={`ลด ${l.product.name}`} onClick={() => changeQty(l.product.id, -1)} className="rounded border px-2">
                  −
                </button>
                <span aria-label={`จำนวน ${l.product.name}`}>{l.qty}</span>
                <button type="button" aria-label={`เพิ่ม ${l.product.name}`} onClick={() => changeQty(l.product.id, 1)} className="rounded border px-2">
                  +
                </button>
                <button type="button" aria-label={`ลบ ${l.product.name}`} onClick={() => removeLine(l.product.id)} className="rounded border px-2">
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 grid gap-2">
          <label className="flex items-center justify-between gap-2">
            ส่วนลด (บาท)
            <input
              inputMode="decimal"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              aria-invalid={discountInvalid}
              className="w-28 rounded border px-2 py-1 text-right"
            />
          </label>
          {discountInvalid && (
            <p className="text-sm text-red-600">ส่วนลดไม่ถูกต้อง (ต้องไม่เกินยอดรวม)</p>
          )}
          <label className="flex items-center justify-between gap-2">
            ชำระด้วย
            <select
              value={payment}
              onChange={(e) => setPayment(e.target.value as Payment)}
              className="rounded border px-2 py-1"
            >
              <option value="cash">เงินสด</option>
              <option value="transfer">โอน</option>
              <option value="other">อื่นๆ</option>
            </select>
          </label>
          <p className="flex justify-between text-lg font-semibold">
            <span>รวม</span>
            <span data-testid="total">{formatBaht(total)}</span>
          </p>
          <button
            type="button"
            onClick={checkout}
            disabled={cart.length === 0 || busy || discountInvalid}
            className="rounded border px-3 py-2 text-lg font-semibold disabled:opacity-40"
          >
            {busy ? "กำลังบันทึก..." : "ชำระเงิน"}
          </button>
        </div>
      </aside>
    </main>
  );
}
