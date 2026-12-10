"use client";

import { useState } from "react";
import { api, friendlyError } from "../../../lib/api";
import type { ProductRow } from "../../../lib/types";

type Props = {
  product: ProductRow;
  onSaved: (message: string) => void;
  onCancel: () => void;
};

export default function ReceiveForm({ product, onSaved, onCancel }: Props) {
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d+$/.test(qty) || Number(qty) < 1) {
      setError("จำนวนต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ stock: { productId: number; qtyOnHand: number }[] }>(
        "/api/stock/receive",
        {
          method: "POST",
          body: JSON.stringify({
            items: [{ productId: product.id, qty: Number(qty) }],
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        },
      );
      const now = res.stock.find((s) => s.productId === product.id)?.qtyOnHand;
      onSaved(`รับเข้า ${product.name} +${qty} คงเหลือ ${now ?? "-"}`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-2 rounded border p-4" aria-label="รับของเข้า">
      <h2 className="font-semibold">รับของเข้า: {product.name}</h2>
      <p className="text-sm opacity-70">
        {product.sku} · ตอนนี้คงเหลือ {product.onHand} {product.unit}
      </p>
      <label className="flex items-center gap-2">
        จำนวนที่รับ
        <input
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          autoFocus
          className="w-28 rounded border px-2 py-1 text-right"
        />
      </label>
      <label className="flex items-center gap-2">
        หมายเหตุ
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="เช่น เลขที่ใบส่งของ"
          className="flex-1 rounded border px-2 py-1"
        />
      </label>
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="rounded border px-3 py-1 font-semibold disabled:opacity-40">
          {busy ? "กำลังบันทึก..." : "บันทึกการรับของ"}
        </button>
        <button type="button" onClick={onCancel} className="rounded border px-3 py-1">
          ยกเลิก
        </button>
      </div>
    </form>
  );
}
