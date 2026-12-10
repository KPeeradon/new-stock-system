"use client";

import { useState } from "react";
import { api, friendlyError } from "../../../lib/api";
import { bahtToSatang } from "../../../lib/money";
import type { Category, ProductRow } from "../../../lib/types";

type Props = {
  mode: "create" | "edit";
  product?: ProductRow;
  categories: Category[];
  onCategoryCreated: (c: Category) => void;
  onSaved: (message: string) => void;
  onCancel: () => void;
};

const toBaht = (satang: number) => (satang / 100).toFixed(2);

export default function ProductForm({ mode, product, categories, onCategoryCreated, onSaved, onCancel }: Props) {
  const [sku, setSku] = useState(product?.sku ?? "");
  const [name, setName] = useState(product?.name ?? "");
  const [barcode, setBarcode] = useState(product?.barcode ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ? String(product.categoryId) : "");
  const [unit, setUnit] = useState(product?.unit ?? "pcs");
  const [cost, setCost] = useState(product ? toBaht(product.costSatang) : "");
  const [price, setPrice] = useState(product ? toBaht(product.priceSatang) : "");
  const [reorder, setReorder] = useState(product ? String(product.reorderPoint) : "0");
  const [newCategory, setNewCategory] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function addCategory() {
    const n = newCategory.trim();
    if (!n) return;
    setError(null);
    try {
      const { category } = await api<{ category: Category }>("/api/categories", {
        method: "POST",
        body: JSON.stringify({ name: n }),
      });
      onCategoryCreated(category);
      setCategoryId(String(category.id));
      setNewCategory("");
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const costSatang = bahtToSatang(cost.trim() === "" ? "0" : cost);
    const priceSatang = bahtToSatang(price.trim() === "" ? "0" : price);
    if (!sku.trim() || !name.trim()) return setError("กรุณากรอก SKU และชื่อสินค้า");
    if (costSatang === null || priceSatang === null) {
      return setError("ต้นทุน/ราคาต้องเป็นตัวเลข (ทศนิยมไม่เกิน 2 ตำแหน่ง)");
    }
    if (!/^\d+$/.test(reorder.trim() === "" ? "0" : reorder.trim())) {
      return setError("จุดสั่งซื้อต้องเป็นจำนวนเต็ม");
    }
    const common = {
      sku: sku.trim(),
      name: name.trim(),
      unit: unit.trim() || "pcs",
      costSatang,
      priceSatang,
      reorderPoint: Number(reorder.trim() === "" ? "0" : reorder),
    };
    setBusy(true);
    try {
      if (mode === "create") {
        await api("/api/products", {
          method: "POST",
          body: JSON.stringify({
            ...common,
            ...(barcode.trim() ? { barcode: barcode.trim() } : {}),
            ...(categoryId ? { categoryId: Number(categoryId) } : {}),
          }),
        });
        onSaved(`เพิ่มสินค้า ${common.name} แล้ว`);
      } else {
        await api(`/api/products/${product!.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...common,
            barcode: barcode.trim() || null,
            categoryId: categoryId ? Number(categoryId) : null,
          }),
        });
        onSaved(`บันทึก ${common.name} แล้ว`);
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const field = "flex items-center justify-between gap-2";
  const input = "w-56 rounded border px-2 py-1";

  return (
    <form
      onSubmit={submit}
      className="grid gap-2 rounded border p-4 sm:max-w-lg"
      aria-label={mode === "create" ? "เพิ่มสินค้า" : "แก้ไขสินค้า"}
    >
      <h2 className="font-semibold">{mode === "create" ? "เพิ่มสินค้า" : `แก้ไข: ${product?.name}`}</h2>
      <label className={field}>
        SKU
        <input value={sku} onChange={(e) => setSku(e.target.value)} className={input} autoFocus />
      </label>
      <label className={field}>
        ชื่อสินค้า
        <input value={name} onChange={(e) => setName(e.target.value)} className={input} />
      </label>
      <label className={field}>
        Barcode
        <input value={barcode} onChange={(e) => setBarcode(e.target.value)} className={input} />
      </label>
      <label className={field}>
        หมวดหมู่
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={input}>
          <option value="">(ไม่ระบุ)</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div className={field}>
        <input
          aria-label="ชื่อหมวดใหม่"
          placeholder="สร้างหมวดใหม่"
          value={newCategory}
          onChange={(e) => setNewCategory(e.target.value)}
          className={input}
        />
        <button type="button" onClick={addCategory} className="rounded border px-2 py-1">
          เพิ่มหมวด
        </button>
      </div>
      <label className={field}>
        หน่วย
        <input value={unit} onChange={(e) => setUnit(e.target.value)} className={input} />
      </label>
      <label className={field}>
        ต้นทุน (บาท)
        <input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} className={input} />
      </label>
      <label className={field}>
        ราคาขาย (บาท)
        <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className={input} />
      </label>
      <label className={field}>
        จุดสั่งซื้อ (reorder point)
        <input inputMode="numeric" value={reorder} onChange={(e) => setReorder(e.target.value)} className={input} />
      </label>
      {mode === "create" && (
        <p className="text-sm opacity-70">สต๊อกเริ่มต้นเป็น 0 ใช้ปุ่ม “รับของ” หลังบันทึกเพื่อเพิ่มจำนวน</p>
      )}
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="rounded border px-3 py-1 font-semibold disabled:opacity-40">
          {busy ? "กำลังบันทึก..." : "บันทึก"}
        </button>
        <button type="button" onClick={onCancel} className="rounded border px-3 py-1">
          ยกเลิก
        </button>
      </div>
    </form>
  );
}
